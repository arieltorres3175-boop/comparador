import 'package:flutter_test/flutter_test.dart';
import '../lib/services/pricing_models.dart';
import '../lib/services/promotion_calculator.dart';

void main() {
  const calculator = PromotionCalculator();
  final today = DateTime(2026, 11, 29, 12);
  final prices = [
    CatalogPrice(ean: '7790000000001', storeId: 'Jumbo', price: 1000, observedAt: today, channel: PromotionChannel.online,
          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,
        ),
    CatalogPrice(ean: '7790000000002', storeId: 'Jumbo', price: 500, observedAt: today, channel: PromotionChannel.online,
          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,
        ),
  ];

  test('separa el reintegro del importe pagado y muestra tiers sin sumarlos al total garantizado', () {
    final promo = FinancialPromotion(
      id: 'tiered', name: 'Banco · reintegro',
      storeIds: {'Jumbo'}, paymentMethodIds: {'banco_x'},
      percentage: 20, capAmount: 10000,
      validFrom: DateTime(2026, 11, 1), validThrough: DateTime(2026, 11, 30),
      benefitType: FinancialBenefitType.reimbursement,
      verified: true, sourceUrl: 'https://example.test/legal',
      verifiedAt: DateTime(2026, 11, 29),
      benefitTiers: const [
        FinancialBenefitTier(
          label: 'Platinum / Signature / Black',
          additionalPercentage: 5,
          additionalCapAmount: 5000,
          additionalHasUnlimitedCap: false,
          additionalCapPeriodKey: 'tier-extra-2026-11',
          eligibilityDescription: 'Solo para paquetes indicados en el legal',
        ),
      ],
    );
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices, shelfPromotions: const [], financialPromotions: [promo],
      storeId: 'Jumbo', at: today, paymentMethodId: 'banco_x',
    );
    expect(result.financialBenefit, 200);
    expect(result.appliedFinancialPercentage, 20);
    expect(result.appliedFinancialCapAmount, 10000);
    expect(result.payableAtCheckout, 1000);
    expect(result.effectiveTotal, 800);
    expect(result.isReimbursement, isTrue);
    expect(result.conditionalFinancialBenefits, hasLength(1));
    expect(result.conditionalFinancialBenefits.single.amount, 50);
    // The additional 5% is displayed conditionally, not silently subtracted.
    expect(result.effectiveTotal, 800);
  });

  test('el descuento inmediato reduce lo que se paga en caja', () {
    final promo = FinancialPromotion(
      id: 'instant', name: 'Mercado Pago · descuento',
      storeIds: {'Jumbo'},
      paymentMethodIds: {'mercado_pago_dinero_en_cuenta'},
      percentage: 15, capAmount: 5000,
      validFrom: DateTime(2026, 11, 1), validThrough: DateTime(2026, 11, 30),
      benefitType: FinancialBenefitType.instantDiscount,
      verified: true, sourceUrl: 'https://example.test/legal',
      verifiedAt: DateTime(2026, 11, 29),
    );
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices, shelfPromotions: const [], financialPromotions: [promo],
      storeId: 'Jumbo', at: today,
      paymentMethodId: 'mercado_pago_dinero_en_cuenta',
    );
    expect(result.isReimbursement, isFalse);
    expect(result.financialBenefit, 150);
    expect(result.payableAtCheckout, 850);
    expect(result.effectiveTotal, 850);
  });

  test('calcula 2x1 y 3x2 con cantidades completas', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 3)],
      prices: prices,
      shelfPromotions: [ShelfPromotion(id: '2x1', storeId: 'Jumbo',
        eans: {'7790000000001'}, type: ShelfPromotionType.twoForOne, value: 0,
        validFrom: DateTime(2026, 11, 1), validThrough: DateTime(2026, 11, 30),
        verified: true, sourceUrl: 'https://example.test/promotion',
        verifiedAt: DateTime(2026, 11, 29))],
      financialPromotions: const [], storeId: 'Jumbo', at: today, paymentMethodId: 'debit');
    expect(result.baseSubtotal, 3000);
    expect(result.shelfDiscountTotal, 1000);
    expect(result.effectiveTotal, 2000);
  });

  test('incluye ambos extremos de vigencia y el día configurado', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices,
      shelfPromotions: [ShelfPromotion(id: 'domingo', storeId: 'Jumbo',
        eans: {'7790000000001'}, type: ShelfPromotionType.directPercentage, value: 10,
        validFrom: DateTime(2026, 11, 29, 23, 59),
        validThrough: DateTime(2026, 11, 29, 0, 1), validWeekdays: {7},
        verified: true, sourceUrl: 'https://example.test/promotion',
        verifiedAt: DateTime(2026, 11, 29))],
      financialPromotions: const [], storeId: 'Jumbo', at: today, paymentMethodId: 'debit');
    expect(result.shelfDiscountTotal, 100);
  });

  test('marca la canasta incompleta y no publica un total parcial', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1),
        const ShoppingLine(ean: '7799999999999', quantity: 1)],
      prices: prices, shelfPromotions: const [], financialPromotions: const [],
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit');
    expect(result.complete, isFalse);
    expect(result.missingEans, contains('7799999999999'));
    expect(result.effectiveTotal, isNull);
    expect(result.payableAtCheckout, isNull);
    expect(result.partialBaseSubtotal, 1000);
    expect(result.partialSubtotalAfterShelfPromotions, 1000);
  });

  test('respeta topes consumidos y separa reintegro de pago en caja', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices, shelfPromotions: const [],
      financialPromotions: [FinancialPromotion(id: 'bank', name: 'Banco 30%',
        storeIds: {'Jumbo'}, paymentMethodIds: {'debit'}, percentage: 30,
        capAmount: 1000, validFrom: DateTime(2026, 11, 1),
        validThrough: DateTime(2026, 11, 30),
        verified: true,
        sourceUrl: 'https://example.test/promotion',
        verifiedAt: DateTime(2026, 11, 29), capPeriodKey: 'bank-2026-11')],
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit',
      consumedCaps: {'bank-2026-11': 900});
    expect(result.financialBenefit, 100);
    expect(result.payableAtCheckout, 1000);
    expect(result.effectiveTotal, 900);
    expect(result.isReimbursement, isTrue);
  });

  test('un descuento inmediato reduce el importe pagado en caja', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices, shelfPromotions: const [],
      financialPromotions: [FinancialPromotion(id: 'instant', name: '20% inmediato',
        storeIds: {'Jumbo'}, paymentMethodIds: {'debit'}, percentage: 20,
        capAmount: 500, validFrom: DateTime(2026, 11, 1),
        validThrough: DateTime(2026, 11, 30),
        verified: true,
        sourceUrl: 'https://example.test/promotion',
        verifiedAt: DateTime(2026, 11, 29),
        benefitType: FinancialBenefitType.instantDiscount)],
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit');
    expect(result.payableAtCheckout, 800);
    expect(result.effectiveTotal, 800);
  });


  test('aplica el porcentaje completo cuando el legal confirma que no hay tope', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices,
      shelfPromotions: const [],
      financialPromotions: [
        FinancialPromotion(
          id: 'carrefour-mp-jueves',
          name: 'Carrefour · Mercado Pago jueves 15%',
          storeIds: {'Jumbo'},
          paymentMethodIds: {'mercado_pago_dinero_en_cuenta'},
          percentage: 15,
          capAmount: 0,
          hasUnlimitedCap: true,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          validWeekdays: {7},
          channel: PromotionChannel.online,
          benefitType: FinancialBenefitType.instantDiscount,
          verified: true,
          sourceUrl: 'https://example.test/terms',
          verifiedAt: DateTime(2026, 11, 29),
        ),
      ],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'mercado_pago_dinero_en_cuenta',
      channel: PromotionChannel.online,
    );

    expect(result.financialBenefit, 150);
    expect(result.payableAtCheckout, 850);
    expect(result.effectiveTotal, 850);
  });


  test('combina líneas repetidas del mismo EAN antes de aplicar 2x1', () {
    final result = calculator.calculate(
      basket: [
        const ShoppingLine(ean: '7790000000001', quantity: 1),
        const ShoppingLine(ean: '7790000000001', quantity: 1),
      ],
      prices: prices,
      shelfPromotions: [
        ShelfPromotion(id: '2x1', storeId: 'Jumbo',
          eans: {'7790000000001'}, type: ShelfPromotionType.twoForOne,
          value: 0, validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true, sourceUrl: 'https://example.test/promotion',
          verifiedAt: DateTime(2026, 11, 29)),
      ],
      financialPromotions: const [],
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit',
    );
    expect(result.complete, isTrue);
    expect(result.lines, hasLength(1));
    expect(result.lines.single.quantity, 2);
    expect(result.shelfDiscountTotal, 1000);
  });


  test('no acumula descuento financiero con góndola si el legal no lo permite', () {
    final shelf = ShelfPromotion(
      id: 'gondola-20',
      storeId: 'Jumbo',
      eans: {'7790000000001'},
      type: ShelfPromotionType.directPercentage,
      value: 20,
      validFrom: DateTime(2026, 11, 1),
      validThrough: DateTime(2026, 11, 30),
      verified: true,
      sourceUrl: 'https://example.test/gondola',
      verifiedAt: DateTime(2026, 11, 29),
    );
    final nonStacking = FinancialPromotion(
      id: 'bank-20-no-stack',
      name: 'Banco 20% no acumulable',
      storeIds: {'Jumbo'},
      paymentMethodIds: {'debit'},
      percentage: 20,
      capAmount: 500,
      validFrom: DateTime(2026, 11, 1),
      validThrough: DateTime(2026, 11, 30),
      eligibleAfterShelfPromotions: false,
      verified: true,
      sourceUrl: 'https://example.test/bank-no-stack',
      verifiedAt: DateTime(2026, 11, 29),
      benefitType: FinancialBenefitType.instantDiscount,
    );
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices,
      shelfPromotions: [shelf],
      financialPromotions: [nonStacking],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
    );
    expect(result.shelfDiscountTotal, 200);
    expect(result.financialBenefit, 0);
    expect(result.effectiveTotal, 800);
  });

  test('no aplica una promo exclusiva online si el canal es desconocido', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices,
      shelfPromotions: [
        ShelfPromotion(id: 'online', storeId: 'Jumbo',
          eans: {'7790000000001'}, type: ShelfPromotionType.directPercentage,
          value: 20, validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
        verified: true,
        sourceUrl: 'https://example.test/promotion',
        verifiedAt: DateTime(2026, 11, 29),
          channel: PromotionChannel.online),
      ],
      financialPromotions: const [],
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit',
    );
    expect(result.shelfDiscountTotal, 0);
  });

  test('no aplica promociones fuera de día, tienda o medio de pago', () {
    final promo = FinancialPromotion(id: 'sunday', name: 'Banco domingo',
      storeIds: {'Jumbo'}, paymentMethodIds: {'debit'}, percentage: 20,
      capAmount: 500, validFrom: DateTime(2026, 11, 1),
      validThrough: DateTime(2026, 11, 30),
        verified: true,
        sourceUrl: 'https://example.test/promotion',
        verifiedAt: DateTime(2026, 11, 29), validWeekdays: {7});
    final sunday = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices, shelfPromotions: const [], financialPromotions: [promo],
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit');
    final monday = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices, shelfPromotions: const [], financialPromotions: [promo],
      storeId: 'Jumbo', at: DateTime(2026, 11, 30, 12), paymentMethodId: 'debit');
    expect(sunday.financialBenefit, 200);
    expect(monday.financialBenefit, 0);
  });

  test('calcula 3x2 y segunda unidad al 50 por ciento', () {
    final threeForTwo = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 6)],
      prices: prices,
      shelfPromotions: [ShelfPromotion(
        id: '3x2', storeId: 'Jumbo', eans: {'7790000000001'},
        type: ShelfPromotionType.threeForTwo, value: 0,
        validFrom: DateTime(2026, 11, 1), validThrough: DateTime(2026, 11, 30),
        verified: true, sourceUrl: 'https://example.test/3x2',
        verifiedAt: DateTime(2026, 11, 29),
      )],
      financialPromotions: const [],
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit',
    );
    expect(threeForTwo.shelfDiscountTotal, 2000);

    final secondUnit = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 3)],
      prices: prices,
      shelfPromotions: [ShelfPromotion(
        id: 'second-50', storeId: 'Jumbo', eans: {'7790000000001'},
        type: ShelfPromotionType.secondUnitPercentage, value: 50,
        validFrom: DateTime(2026, 11, 1), validThrough: DateTime(2026, 11, 30),
        verified: true, sourceUrl: 'https://example.test/second',
        verifiedAt: DateTime(2026, 11, 29),
      )],
      financialPromotions: const [],
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit',
    );
    expect(secondUnit.shelfDiscountTotal, 500);
  });


  test('no aplica promociones de salón sobre precios exclusivamente online', () {
    final onlinePrice = CatalogPrice(
      ean: '7790000000001',
      storeId: 'Jumbo',
      price: 1000,
      observedAt: today,
      channel: PromotionChannel.online,
          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,
        );
    final inStorePromotion = ShelfPromotion(
      id: 'salon-20',
      storeId: 'Jumbo',
      eans: {'7790000000001'},
      type: ShelfPromotionType.directPercentage,
      value: 20,
      validFrom: DateTime(2026, 11, 1),
      validThrough: DateTime(2026, 11, 30),
      channel: PromotionChannel.inStore,
      verified: true,
      sourceUrl: 'https://example.test/salon',
      verifiedAt: DateTime(2026, 11, 29),
    );

    final inStoreResult = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [onlinePrice],
      shelfPromotions: [inStorePromotion],
      financialPromotions: const [],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
      channel: PromotionChannel.inStore,
    );
    final onlineResult = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [onlinePrice],
      shelfPromotions: [inStorePromotion],
      financialPromotions: const [],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
      channel: PromotionChannel.online,
    );

    expect(inStoreResult.complete, isFalse);
    expect(onlineResult.complete, isTrue);
    expect(onlineResult.shelfDiscountTotal, 0);
    expect(onlineResult.effectiveTotal, 1000);
  });

  test('ignora promociones sin evidencia de verificación', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: prices,
      shelfPromotions: [ShelfPromotion(
        id: 'unverified', storeId: 'Jumbo', eans: {'7790000000001'},
        type: ShelfPromotionType.directPercentage, value: 90,
        validFrom: DateTime(2026, 11, 1), validThrough: DateTime(2026, 11, 30),
      )],
      financialPromotions: const [],
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit',
    );
    expect(result.shelfDiscountTotal, 0);
  });

  test('respeta canal y sucursal también en beneficios financieros', () {
    final scoped = FinancialPromotion(
      id: 'scoped', name: '20% solo online sucursal 1',
      storeIds: {'Jumbo'}, paymentMethodIds: {'debit'}, percentage: 20,
      capAmount: 500, validFrom: DateTime(2026, 11, 1),
      validThrough: DateTime(2026, 11, 30),
      verified: true, sourceUrl: 'https://example.test/scoped',
      verifiedAt: DateTime(2026, 11, 29),
      channel: PromotionChannel.online, branchIds: {'sucursal-1'},
    );
    final base = {
      'basket': [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      'prices': prices,
      'shelfPromotions': const <ShelfPromotion>[],
      'financialPromotions': [scoped],
      'storeId': 'Jumbo',
      'at': today,
      'paymentMethodId': 'debit',
    };
    final noBranch = calculator.calculate(
      basket: base['basket'] as List<ShoppingLine>,
      prices: base['prices'] as List<CatalogPrice>,
      shelfPromotions: base['shelfPromotions'] as List<ShelfPromotion>,
      financialPromotions: base['financialPromotions'] as List<FinancialPromotion>,
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit',
      channel: PromotionChannel.online,
    );
    final wrongChannel = calculator.calculate(
      basket: base['basket'] as List<ShoppingLine>,
      prices: base['prices'] as List<CatalogPrice>,
      shelfPromotions: base['shelfPromotions'] as List<ShelfPromotion>,
      financialPromotions: base['financialPromotions'] as List<FinancialPromotion>,
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit',
      channel: PromotionChannel.inStore, branchId: 'sucursal-1',
    );
    final exactScope = calculator.calculate(
      basket: base['basket'] as List<ShoppingLine>,
      prices: base['prices'] as List<CatalogPrice>,
      shelfPromotions: base['shelfPromotions'] as List<ShelfPromotion>,
      financialPromotions: base['financialPromotions'] as List<FinancialPromotion>,
      storeId: 'Jumbo', at: today, paymentMethodId: 'debit',
      channel: PromotionChannel.online, branchId: 'sucursal-1',
    );
    expect(noBranch.financialBenefit, 0);
    // A salon comparison cannot reuse an online-only base price; the result
    // is incomplete rather than a zero-benefit financial comparison.
    expect(wrongChannel.complete, isFalse);
    expect(wrongChannel.financialBenefit, isNull);
    expect(exactScope.financialBenefit, 200);
  });


  test('un precio publicado no se descarta por el flag de disponibilidad', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000001',
          storeId: 'Jumbo',
          price: 5000,
          observedAt: today,
          available: false,
          channel: PromotionChannel.online,
          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,
        ),
      ],
      shelfPromotions: const [],
      financialPromotions: const [],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
      channel: PromotionChannel.online,
    );
    expect(result.complete, isTrue);
    expect(result.baseSubtotal, 5000);
    expect(result.effectiveTotal, 5000);
  });

  test('incluye precios sin fecha y los identifica sin aplicar promociones', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000001',
          storeId: 'Jumbo',
          price: 4800,
          observedAt: null,
          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,
        ),
      ],
      shelfPromotions: [
        ShelfPromotion(
          id: 'shelf-20-unknown-date',
          storeId: 'Jumbo',
          eans: {'7790000000001'},
          type: ShelfPromotionType.directPercentage,
          value: 20,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true,
          sourceUrl: 'https://example.test/shelf',
          verifiedAt: DateTime(2026, 11, 29),
        ),
      ],
      financialPromotions: const [],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
    );
    expect(result.complete, isTrue);
    expect(result.baseSubtotal, 4800);
    expect(result.unknownObservationEans, contains('7790000000001'));
    expect(result.lines.single.priceObservationUnknown, isTrue);
    expect(result.shelfDiscountTotal, 0);
    expect(result.effectiveTotal, 4800);
  });

  test('incluye precios antiguos y los marca sin proyectar promociones sobre ellos', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000001',
          storeId: 'Jumbo',
          price: 5000,
          observedAt: DateTime(2026, 11, 20, 12),
          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,
        ),
      ],
      shelfPromotions: [
        ShelfPromotion(
          id: 'shelf-20',
          storeId: 'Jumbo',
          eans: {'7790000000001'},
          type: ShelfPromotionType.directPercentage,
          value: 20,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true,
          sourceUrl: 'https://example.test/shelf',
          verifiedAt: DateTime(2026, 11, 29),
        ),
      ],
      financialPromotions: [
        FinancialPromotion(
          id: 'bank-10',
          name: 'Banco 10%',
          storeIds: {'Jumbo'},
          paymentMethodIds: {'debit'},
          percentage: 10,
          capAmount: 1000,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true,
          sourceUrl: 'https://example.test/bank',
          verifiedAt: DateTime(2026, 11, 29),
        ),
      ],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
    );
    expect(result.complete, isTrue);
    expect(result.missingEans, isEmpty);
    expect(result.stalePriceEans, contains('7790000000001'));
    expect(result.lines.single.priceIsStale, isTrue);
    expect(result.baseSubtotal, 5000);
    expect(result.shelfDiscountTotal, 0);
    expect(result.financialBenefit, 0);
    expect(result.payableAtCheckout, 5000);
    expect(result.effectiveTotal, 5000);
  });


  test('aplica segunda unidad al 70% a dos unidades del mismo producto', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 2)],
      prices: prices,
      shelfPromotions: [
        ShelfPromotion(
          id: 'jumbo-segunda-70',
          storeId: 'Jumbo',
          eans: {'7790000000001'},
          type: ShelfPromotionType.secondUnitPercentage,
          value: 70,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          validWeekdays: {DateTime.sunday},
          verified: true,
          sourceUrl: 'https://example.test/jumbo-segunda-70',
          verifiedAt: DateTime(2026, 11, 29),
        ),
      ],
      financialPromotions: const [],
      storeId: 'Jumbo',
      at: today, // domingo
      paymentMethodId: 'debit',
    );

    expect(result.complete, isTrue);
    expect(result.baseSubtotal, 2000);
    expect(result.shelfDiscountTotal, 700);
    expect(result.effectiveTotal, 1300);
  });

  test('agrupa EAN distintos para un 3x2 de surtido', () {
    final result = calculator.calculate(
      basket: const [
        ShoppingLine(ean: '7790000000001', quantity: 1),
        ShoppingLine(ean: '7790000000002', quantity: 1),
        ShoppingLine(ean: '7790000000003', quantity: 1),
      ],
      prices: [
        CatalogPrice(ean: '7790000000001', storeId: 'Jumbo', price: 1200, observedAt: today,
          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,
        ),
        CatalogPrice(ean: '7790000000002', storeId: 'Jumbo', price: 1000, observedAt: today,
          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,
        ),
        CatalogPrice(ean: '7790000000003', storeId: 'Jumbo', price: 800, observedAt: today,
          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,
        ),
      ],
      shelfPromotions: [
        ShelfPromotion(
          id: 'jumbo-vinos-3x2',
          storeId: 'Jumbo',
          eans: {'7790000000001', '7790000000002', '7790000000003'},
          type: ShelfPromotionType.threeForTwo,
          value: 0,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          validWeekdays: {DateTime.sunday},
          verified: true,
          sourceUrl: 'https://example.test/jumbo-vinos-3x2',
          verifiedAt: DateTime(2026, 11, 29),
        ),
      ],
      financialPromotions: const [],
      storeId: 'Jumbo',
      at: DateTime(2026, 11, 29, 12), // domingo
      paymentMethodId: 'debit',
    );

    expect(result.complete, isTrue);
    expect(result.baseSubtotal, 3000);
    expect(result.shelfDiscountTotal, 800);
    expect(result.effectiveTotal, 2200);
    expect(result.lines.firstWhere((line) => line.ean == '7790000000003').shelfDiscount, 800);
  });


  test('combina góndola y banco solo cuando el legal permite acumular', () {
    final result = calculator.calculate(
      basket: [const ShoppingLine(ean: '7790000000001', quantity: 2)],
      prices: prices,
      shelfPromotions: [
        ShelfPromotion(
          id: 'segunda-70',
          storeId: 'Jumbo',
          eans: {'7790000000001'},
          type: ShelfPromotionType.secondUnitPercentage,
          value: 70,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true,
          sourceUrl: 'https://example.test/segunda-70',
          verifiedAt: DateTime(2026, 11, 29),
        ),
      ],
      financialPromotions: [
        FinancialPromotion(
          id: 'bank-10',
          name: 'Banco 10% acumulable',
          storeIds: {'Jumbo'},
          paymentMethodIds: {'debit'},
          percentage: 10,
          capAmount: 500,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          eligibleAfterShelfPromotions: true,
          benefitType: FinancialBenefitType.instantDiscount,
          verified: true,
          sourceUrl: 'https://example.test/bank-stack',
          verifiedAt: DateTime(2026, 11, 29),
        ),
      ],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
    );

    expect(result.baseSubtotal, 2000);
    expect(result.shelfDiscountTotal, 700);
    expect(result.subtotalAfterShelfPromotions, 1300);
    expect(result.financialBenefit, 130);
    expect(result.payableAtCheckout, 1170);
    expect(result.effectiveTotal, 1170);
  });

  test('no vuelve a aplicar una promoción ya incluida en el precio publicado', () {
    final result = calculator.calculate(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000001',
          storeId: 'Jumbo',
          price: 750,
          observedAt: today,
          promotionTreatment: PricePromotionTreatment.identifiedEmbeddedPromotions,
          embeddedPromotionIds: const {'jumbo-25'},
        ),
      ],
      shelfPromotions: [
        ShelfPromotion(
          id: 'jumbo-25',
          storeId: 'Jumbo',
          eans: const {'7790000000001'},
          type: ShelfPromotionType.directPercentage,
          value: 25,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true,
          sourceUrl: 'https://example.test/jumbo-25',
          verifiedAt: today,
        ),
      ],
      financialPromotions: const [],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
    );

    expect(result.baseSubtotal, 750);
    expect(result.shelfDiscountTotal, 0);
    expect(result.effectiveTotal, 750);
  });

  test('si no se sabe si el precio ya incluye una promoción, no vuelve a descontarla', () {
    final result = calculator.calculate(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000001',
          storeId: 'Jumbo',
          price: 750,
          observedAt: today,
          promotionTreatment: PricePromotionTreatment.unknown,
        ),
      ],
      shelfPromotions: [
        ShelfPromotion(
          id: 'jumbo-25',
          storeId: 'Jumbo',
          eans: const {'7790000000001'},
          type: ShelfPromotionType.directPercentage,
          value: 25,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true,
          sourceUrl: 'https://example.test/jumbo-25',
          verifiedAt: today,
        ),
      ],
      financialPromotions: [
        FinancialPromotion(
          id: 'bank-10',
          name: 'Banco 10%',
          storeIds: const {'Jumbo'},
          paymentMethodIds: const {'debit'},
          percentage: 10,
          capAmount: 500,
          eligibleAfterShelfPromotions: true,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true,
          sourceUrl: 'https://example.test/bank-10',
          verifiedAt: today,
        ),
      ],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
    );

    expect(result.baseSubtotal, 750);
    expect(result.shelfDiscountTotal, 0);
    // Legalmente acumulable: el beneficio financiero se calcula sobre el
    // precio publicado, aunque el estado de la promoción de góndola sea incierto.
    expect(result.financialBenefit, 75);
    expect(result.effectiveTotal, 675);
  });


  test('aplica beneficio financiero sobre precio ya rebajado cuando el legal permite acumular', () {
    final result = calculator.calculate(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000001',
          storeId: 'Carrefour',
          price: 750,
          observedAt: today,
          promotionTreatment: PricePromotionTreatment.identifiedEmbeddedPromotions,
          embeddedPromotionIds: const {'carrefour-pampers-40'},
        ),
      ],
      shelfPromotions: [
        ShelfPromotion(
          id: 'carrefour-pampers-40',
          storeId: 'Carrefour',
          eans: const {'7790000000001'},
          type: ShelfPromotionType.directPercentage,
          value: 40,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true,
          sourceUrl: 'https://example.test/catalogo-pampers',
          verifiedAt: today,
        ),
      ],
      financialPromotions: [
        FinancialPromotion(
          id: 'carrefour-mp-15',
          name: 'Mercado Pago 15% acumulable',
          storeIds: const {'Carrefour'},
          paymentMethodIds: const {'mercado_pago_qr'},
          percentage: 15,
          capAmount: 0,
          hasUnlimitedCap: true,
          validFrom: DateTime(2026, 11, 1),
          validThrough: DateTime(2026, 11, 30),
          verified: true,
          sourceUrl: 'https://example.test/legal-mp',
          verifiedAt: today,
          eligibleAfterShelfPromotions: true,
          benefitType: FinancialBenefitType.instantDiscount,
        ),
      ],
      storeId: 'Carrefour',
      at: today,
      paymentMethodId: 'mercado_pago_qr',
    );

    // El 40% del folleto ya está reflejado en $750; solo se aplica MP 15%.
    expect(result.baseSubtotal, 750);
    expect(result.shelfDiscountTotal, 0);
    expect(result.financialBenefit, 112.5);
    expect(result.payableAtCheckout, 637.5);
    expect(result.effectiveTotal, 637.5);
  });


  test('conserva el precio con stock cero para planificar una compra futura', () {
    final result = calculator.calculate(
      basket: const [ShoppingLine(ean: '7790000000999', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000999', storeId: 'Jumbo', price: 2200,
          stock: 0, observedAt: today,
        ),
        CatalogPrice(
          ean: '7790000000999', storeId: 'Jumbo', price: 2500,
          stock: 5, observedAt: today.subtract(const Duration(hours: 1)),
        ),
      ],
      shelfPromotions: const [],
      financialPromotions: const [],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
    );

    expect(result.complete, isTrue);
    expect(result.baseSubtotal, 2200);
    expect(result.effectiveTotal, 2200);
  });

  test('un EAN con stock cero conserva su precio publicado en la estimación', () {
    final result = calculator.calculate(
      basket: const [ShoppingLine(ean: '7790000000998', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000998', storeId: 'Jumbo', price: 1200,
          stock: 0, observedAt: today,
        ),
      ],
      shelfPromotions: const [],
      financialPromotions: const [],
      storeId: 'Jumbo',
      at: today,
      paymentMethodId: 'debit',
    );

    expect(result.complete, isTrue);
    expect(result.missingEans, isEmpty);
    expect(result.baseSubtotal, 1200);
    expect(result.effectiveTotal, 1200);
  });

  test('no incluye precios de canal desconocido en ningún total', () {
    final unknownPrice = CatalogPrice(
      ean: '7790000000777',
      storeId: 'Carrefour',
      price: 1500,
      observedAt: today,
      channel: PromotionChannel.unknown,
    );

    for (final requestedChannel in [
      PromotionChannel.online,
      PromotionChannel.inStore,
      PromotionChannel.either,
    ]) {
      final result = calculator.calculate(
        basket: const [ShoppingLine(ean: '7790000000777', quantity: 1)],
        prices: [unknownPrice],
        shelfPromotions: const [],
        financialPromotions: const [],
        storeId: 'Carrefour',
        at: today,
        paymentMethodId: 'debit',
        channel: requestedChannel,
      );
      expect(result.complete, isFalse,
          reason: 'El canal $requestedChannel no debe usar un precio sin alcance verificado');
      expect(result.missingEans, contains('7790000000777'));
    }
  });

  test('la comparación sin preferencia de canal admite precios online y de salón conocidos', () {
    for (final knownChannel in [
      PromotionChannel.online,
      PromotionChannel.inStore,
    ]) {
      final result = calculator.calculate(
        basket: const [ShoppingLine(ean: '7790000000778', quantity: 1)],
        prices: [
          CatalogPrice(
            ean: '7790000000778',
            storeId: 'Carrefour',
            price: 1600,
            observedAt: today,
            channel: knownChannel,
          ),
        ],
        shelfPromotions: const [],
        financialPromotions: const [],
        storeId: 'Carrefour',
        at: today,
        paymentMethodId: 'debit',
        channel: PromotionChannel.either,
      );
      expect(result.complete, isTrue);
      expect(result.baseSubtotal, 1600);
    }
  });

}
