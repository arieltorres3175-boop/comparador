import 'package:flutter_test/flutter_test.dart';

import '../lib/services/pricing_models.dart';
import '../lib/services/weekly_optimizer.dart';

void main() {
  test('no mezcla un precio SEPA de sucursal en el total general de la cadena', () {
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: const [
        CatalogPrice(
          ean: '7790000000001',
          storeId: 'Carrefour',
          price: 1200,
          branchId: 'branch-castelar-1',
          source: 'SEPA',
          channel: PromotionChannel.inStore,
        ,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        ),
      ],
      shelfPromotions: const [],
      financialPromotions: const [],
      storeIds: const ['Carrefour'],
      paymentMethodIds: const ['sin_beneficio_configurado'],
      startDate: DateTime(2026, 12, 2),
    );

    expect(result.completeScenarios, isEmpty);
    expect(result.bestScenario, isNull);
    expect(result.incompleteScenarios.first.result.missingEans,
        contains('7790000000001'));
  });

  test('modo Todos evalúa todos los medios verificados y conserva una alternativa base', () {
    final start = DateTime(2026, 11, 29, 12);
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [CatalogPrice(ean: '7790000000001', storeId: 'Jumbo',
        price: 1000, observedAt: start,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        )],
      shelfPromotions: const [],
      financialPromotions: [
        FinancialPromotion(
          id: 'mp', name: 'Mercado Pago 15%', storeIds: {'Jumbo'},
          paymentMethodIds: {'mercado_pago_qr'}, percentage: 15,
          capAmount: 500, validFrom: DateTime(2026, 11, 29),
          validThrough: DateTime(2026, 12, 5),
          verified: true, sourceUrl: 'https://example.test/mp',
          verifiedAt: DateTime(2026, 11, 29),
          benefitType: FinancialBenefitType.instantDiscount,
        ),
        FinancialPromotion(
          id: 'bank', name: 'Banco 20%', storeIds: {'Jumbo'},
          paymentMethodIds: {'banco_x_visa'}, percentage: 20,
          capAmount: 500, validFrom: DateTime(2026, 11, 29),
          validThrough: DateTime(2026, 12, 5),
          verified: true, sourceUrl: 'https://example.test/bank',
          verifiedAt: DateTime(2026, 11, 29),
          benefitType: FinancialBenefitType.instantDiscount,
        ),
        FinancialPromotion(
          id: 'unverified', name: 'Oferta sin verificar', storeIds: {'Jumbo'},
          paymentMethodIds: {'medio_no_verificado'}, percentage: 90,
          capAmount: 500, validFrom: DateTime(2026, 11, 29),
          validThrough: DateTime(2026, 12, 5),
          verified: false, sourceUrl: 'https://example.test/unverified',
          verifiedAt: DateTime(2026, 11, 29),
          benefitType: FinancialBenefitType.instantDiscount,
        ),
      ],
      storeIds: const ['Jumbo'],
      paymentMethodIds: const [],
      startDate: start,
    );

    final paymentIds = result.completeScenarios
        .map((scenario) => scenario.paymentMethodId).toSet();
    expect(paymentIds, containsAll([
      'sin_beneficio_configurado', 'mercado_pago_qr', 'banco_x_visa',
    ]));
    expect(paymentIds, isNot(contains('medio_no_verificado')));
    expect(result.bestScenario!.paymentMethodId, 'banco_x_visa');
    expect(result.bestScenario!.result.effectiveTotal, 800);
  });

  test('compara siete días y elige el día con mayor beneficio verificado', () {
    final start = DateTime(2026, 11, 29, 12);
    final price = CatalogPrice(
      ean: '7790000000001',
      storeId: 'Jumbo',
      price: 1000,
      observedAt: start,
    ,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        );
    final promotion = FinancialPromotion(
      id: 'wednesday',
      name: 'Miércoles 30%',
      storeIds: {'Jumbo'},
      paymentMethodIds: {'debit'},
      percentage: 30,
      capAmount: 500,
      validFrom: DateTime(2026, 11, 29),
      validThrough: DateTime(2026, 12, 5),
      verified: true,
      sourceUrl: 'https://example.test/promotion',
      verifiedAt: DateTime(2026, 11, 29),
      validWeekdays: {3},
      benefitType: FinancialBenefitType.instantDiscount,
    );

    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [price],
      shelfPromotions: const [],
      financialPromotions: [promotion],
      storeIds: const ['Jumbo'],
      paymentMethodIds: const ['debit'],
      includeAllPaymentMethods: false,
      startDate: start,
    );

    expect(result.completeScenarios, hasLength(7));
    expect(result.bestScenario!.shoppingDate.weekday, DateTime.wednesday);
    expect(result.bestScenario!.result.effectiveTotal, 700);
    expect(result.projectionNote, contains('No predice precios futuros'));
  });

  test('reconoce promociones recurrentes de jueves y fines de semana durante los próximos siete días', () {
    final start = DateTime(2026, 12, 14, 12); // lunes
    final mpThursday = FinancialPromotion(
      id: 'carrefour-mp-jueves-diciembre',
      name: 'Carrefour · Mercado Pago · 15% todos los jueves de diciembre',
      storeIds: {'Carrefour'},
      paymentMethodIds: {'mercado_pago_dinero_en_cuenta'},
      percentage: 15,
      capAmount: 500,
      validFrom: DateTime(2026, 12, 1),
      validThrough: DateTime(2026, 12, 31),
      validWeekdays: {DateTime.thursday},
      verified: true,
      sourceUrl: 'https://example.test/carrefour-mp-jueves',
      verifiedAt: DateTime(2026, 12, 14),
      benefitType: FinancialBenefitType.instantDiscount,
    );
    final bankWeekend = FinancialPromotion(
      id: 'banco-fin-de-semana-diciembre',
      name: 'Banco · 20% sábados y domingos de diciembre',
      storeIds: {'Carrefour'},
      paymentMethodIds: {'banco_x_visa'},
      percentage: 20,
      capAmount: 500,
      validFrom: DateTime(2026, 12, 1),
      validThrough: DateTime(2026, 12, 31),
      validWeekdays: {DateTime.saturday, DateTime.sunday},
      verified: true,
      sourceUrl: 'https://example.test/banco-fin-de-semana',
      verifiedAt: DateTime(2026, 12, 14),
      benefitType: FinancialBenefitType.instantDiscount,
    );

    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000001',
          storeId: 'Carrefour',
          price: 1000,
          observedAt: start,
        ,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        ),
      ],
      shelfPromotions: const [],
      financialPromotions: [mpThursday, bankWeekend],
      storeIds: const ['Carrefour'],
      paymentMethodIds: const [
        'mercado_pago_dinero_en_cuenta',
        'banco_x_visa',
      ],
      includeAllPaymentMethods: false,
      startDate: start,
    );

    final mpScenarios = result.completeScenarios.where(
      (scenario) => scenario.paymentMethodIds.contains('mercado_pago_dinero_en_cuenta'),
    ).toList();
    final bankScenarios = result.completeScenarios.where(
      (scenario) => scenario.paymentMethodIds.contains('banco_x_visa'),
    ).toList();

    expect(mpScenarios, hasLength(7));
    expect(bankScenarios, hasLength(7));
    for (final scenario in mpScenarios) {
      expect(
        scenario.result.financialBenefit,
        scenario.shoppingDate.weekday == DateTime.thursday ? 150 : 0,
      );
    }
    for (final scenario in bankScenarios) {
      expect(
        scenario.result.financialBenefit,
        {DateTime.saturday, DateTime.sunday}.contains(scenario.shoppingDate.weekday)
            ? 200
            : 0,
      );
    }
    expect(result.bestScenario!.paymentMethodIds, {'banco_x_visa'});
    expect(result.bestScenario!.shoppingDate, DateTime(2026, 12, 19, 12));
    expect(result.bestScenario!.result.effectiveTotal, 800);
  });

  test('si el costo empata durante la vigencia, recomienda la fecha más próxima', () {
    final start = DateTime(2026, 11, 30, 12);
    final shelf = ShelfPromotion(
      id: 'folleto-hasta-miercoles',
      storeId: 'Jumbo',
      eans: {'7790000000001'},
      type: ShelfPromotionType.directPercentage,
      value: 20,
      validFrom: DateTime(2026, 11, 30),
      validThrough: DateTime(2026, 12, 2),
      verified: true,
      sourceUrl: 'https://example.test/catalogo',
      verifiedAt: DateTime(2026, 11, 30),
    );
    final nextDayBank = FinancialPromotion(
      id: 'banco-jueves-10',
      name: 'Banco jueves 10%',
      storeIds: {'Jumbo'},
      paymentMethodIds: {'debit'},
      percentage: 10,
      capAmount: 500,
      validFrom: DateTime(2026, 12, 3),
      validThrough: DateTime(2026, 12, 3),
      validWeekdays: {DateTime.thursday},
      verified: true,
      sourceUrl: 'https://example.test/banco',
      verifiedAt: DateTime(2026, 11, 30),
      benefitType: FinancialBenefitType.instantDiscount,
    );
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [CatalogPrice(ean: '7790000000001', storeId: 'Jumbo',
        price: 1000, observedAt: start,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        )],
      shelfPromotions: [shelf],
      financialPromotions: [nextDayBank],
      storeIds: const ['Jumbo'],
      paymentMethodIds: const ['debit'],
      startDate: start,
    );

    expect(result.bestScenario!.shoppingDate, DateTime(2026, 11, 30, 12));
    expect(result.bestScenario!.result.effectiveTotal, 800);
  });

  test('elige el día posterior cuando un beneficio bancario deja un total realmente menor', () {
    final start = DateTime(2026, 11, 30, 12);
    final shelf = ShelfPromotion(
      id: 'folleto-hasta-miercoles',
      storeId: 'Jumbo',
      eans: {'7790000000001'},
      type: ShelfPromotionType.directPercentage,
      value: 20,
      validFrom: DateTime(2026, 11, 30),
      validThrough: DateTime(2026, 12, 2),
      verified: true,
      sourceUrl: 'https://example.test/catalogo',
      verifiedAt: DateTime(2026, 11, 30),
    );
    final nextDayBank = FinancialPromotion(
      id: 'banco-jueves-30',
      name: 'Banco jueves 30%',
      storeIds: {'Jumbo'},
      paymentMethodIds: {'debit'},
      percentage: 30,
      capAmount: 500,
      validFrom: DateTime(2026, 12, 3),
      validThrough: DateTime(2026, 12, 3),
      validWeekdays: {DateTime.thursday},
      verified: true,
      sourceUrl: 'https://example.test/banco',
      verifiedAt: DateTime(2026, 11, 30),
      benefitType: FinancialBenefitType.instantDiscount,
    );
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [CatalogPrice(ean: '7790000000001', storeId: 'Jumbo',
        price: 1000, observedAt: start,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        )],
      shelfPromotions: [shelf],
      financialPromotions: [nextDayBank],
      storeIds: const ['Jumbo'],
      paymentMethodIds: const ['debit'],
      startDate: start,
    );

    expect(result.bestScenario!.shoppingDate, DateTime(2026, 12, 3, 12));
    expect(result.bestScenario!.result.effectiveTotal, 700);
  });

  test('si dos fechas tienen el mismo costo recomienda la fecha más próxima', () {
    final start = DateTime(2026, 11, 30, 12);
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [CatalogPrice(ean: '7790000000001', storeId: 'Jumbo',
        price: 1000, observedAt: start,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        )],
      shelfPromotions: const [],
      financialPromotions: const [],
      storeIds: const ['Jumbo'],
      paymentMethodIds: const ['debit'],
      startDate: start,
    );

    expect(result.bestScenario!.shoppingDate, start);
  });

  test('prioriza cobertura y luego menor subtotal parcial', () {
    final start = DateTime(2026, 11, 29, 12);
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [
        ShoppingLine(ean: '7790000000001', quantity: 1),
        ShoppingLine(ean: '7790000000002', quantity: 1),
        ShoppingLine(ean: '7790000000003', quantity: 1),
      ],
      prices: [
        CatalogPrice(ean: '7790000000001', storeId: 'Jumbo',
          price: 500, observedAt: start, channel: PromotionChannel.online,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        ),
        CatalogPrice(ean: '7790000000002', storeId: 'Jumbo',
          price: 700, observedAt: start, channel: PromotionChannel.online,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        ),
        CatalogPrice(ean: '7790000000001', storeId: 'Carrefour',
          price: 100, observedAt: start, channel: PromotionChannel.online,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        ),
      ],
      shelfPromotions: const [],
      financialPromotions: const [],
      storeIds: const ['Jumbo', 'Carrefour'],
      paymentMethodIds: const ['debit'],
      startDate: start,
      channel: PromotionChannel.online,
    );
    expect(result.completeScenarios, isEmpty);
    expect(result.bestScenario, isNotNull);
    expect(result.bestScenario!.storeId, 'Jumbo');
    expect(result.bestScenario!.result.lines.length, 2);
    expect(result.bestScenario!.result.partialSubtotalAfterShelfPromotions, 1200);
    expect(result.bestScenario!.result.effectiveTotal, isNull);
  });

  test('seleccionar solo el banco encuentra su promoción asociada a MODO', () {
    final start = DateTime(2026, 12, 14, 12);
    final promotion = FinancialPromotion(
      id: 'supervielle-modo',
      name: 'Banco + MODO',
      storeIds: {'Jumbo'},
      paymentMethodIds: const {},
      requiredPaymentMethodIds: {'supervielle', 'modo'},
      percentage: 20,
      capAmount: 1000,
      validFrom: DateTime(2026, 12, 14),
      validThrough: DateTime(2026, 12, 20),
      verified: true,
      sourceUrl: 'https://example.test/legal-bank-modo',
      verifiedAt: DateTime(2026, 12, 14),
      benefitType: FinancialBenefitType.reimbursement,
    );
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [CatalogPrice(ean: '7790000000001', storeId: 'Jumbo',
        price: 1000, observedAt: start,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        )],
      shelfPromotions: const [],
      financialPromotions: [promotion],
      storeIds: const ['Jumbo'],
      paymentMethodIds: const ['supervielle'],
      includeAllPaymentMethods: false,
      startDate: start,
    );

    final matching = result.completeScenarios.where(
      (scenario) => scenario.paymentMethodIds.containsAll({'supervielle', 'modo'}),
    ).toList();
    expect(matching, isNotEmpty);
    expect(matching.first.result.financialBenefit, 200);
    expect(matching.first.result.isReimbursement, isTrue);
  });

  test('Santander + MODO se evalúan juntos y no como medios separados', () {
    final start = DateTime(2026, 12, 14, 12);
    final promotion = FinancialPromotion(
      id: 'santander-modo',
      name: 'Santander + MODO 25%',
      storeIds: {'Jumbo'},
      paymentMethodIds: const {},
      requiredPaymentMethodIds: {'santander', 'modo'},
      percentage: 25,
      capAmount: 1000,
      validFrom: DateTime(2026, 12, 14),
      validThrough: DateTime(2026, 12, 20),
      verified: true,
      sourceUrl: 'https://example.test/legal-santander-modo',
      verifiedAt: DateTime(2026, 12, 14),
      benefitType: FinancialBenefitType.instantDiscount,
    );

    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(ean: '7790000000001', storeId: 'Jumbo',
          price: 1000, observedAt: start,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        ),
      ],
      shelfPromotions: const [],
      financialPromotions: [promotion],
      storeIds: const ['Jumbo'],
      paymentMethodIds: const [],
      startDate: start,
    );

    final byPayment = {
      for (final scenario in result.completeScenarios)
        scenario.paymentMethodId: scenario,
    };
    expect(byPayment.keys, contains('modo + santander'));
    expect(byPayment.keys, isNot(contains('modo')));
    expect(byPayment.keys, isNot(contains('santander')));
    expect(byPayment['modo + santander']!.paymentMethodIds,
        {'modo', 'santander'});
    expect(byPayment['modo + santander']!.result.effectiveTotal, 750);

    final selectedResult = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(ean: '7790000000001', storeId: 'Jumbo',
          price: 1000, observedAt: start,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        ),
      ],
      shelfPromotions: const [],
      financialPromotions: [promotion],
      storeIds: const ['Jumbo'],
      paymentMethodIds: const ['santander', 'modo'],
      startDate: start,
    );
    expect(
      selectedResult.completeScenarios
          .map((scenario) => scenario.paymentMethodId),
      contains('modo + santander'),
    );
  });


  test('modo Todos muestra por separado el precio que requiere una membresía', () {
    final start = DateTime(2026, 12, 14, 12);
    final memberPrice = ShelfPromotion(
      id: 'carrefour-mi-carrefour',
      storeId: 'Carrefour',
      eans: {'7790000000001'},
      type: ShelfPromotionType.directPercentage,
      value: 20,
      validFrom: DateTime(2026, 12, 14),
      validThrough: DateTime(2026, 12, 20),
      requiredMembershipId: 'mi_carrefour',
      verified: true,
      sourceUrl: 'https://example.test/mi-carrefour',
      verifiedAt: start,
    );
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(ean: '7790000000001', storeId: 'Carrefour',
          price: 1000, observedAt: start,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        ),
      ],
      shelfPromotions: [memberPrice],
      financialPromotions: const [],
      storeIds: const ['Carrefour'],
      paymentMethodIds: const [],
      startDate: start,
    );

    final base = result.completeScenarios.firstWhere(
      (scenario) => scenario.membershipIds.isEmpty);
    final membership = result.completeScenarios.firstWhere(
      (scenario) => scenario.membershipIds.contains('mi_carrefour'));
    expect(base.result.effectiveTotal, 1000);
    expect(membership.result.effectiveTotal, 800);
    expect(result.bestScenario!.membershipIds, {'mi_carrefour'});
  });


  test('Elegir los míos vacío no inventa medios ni membresías', () {
    final start = DateTime(2026, 12, 14, 12);
    final membershipPromotion = ShelfPromotion(
      id: 'mi-carrefour',
      storeId: 'Carrefour',
      eans: {'7790000000001'},
      type: ShelfPromotionType.directPercentage,
      value: 20,
      validFrom: DateTime(2026, 12, 14),
      validThrough: DateTime(2026, 12, 20),
      requiredMembershipId: 'mi_carrefour',
      verified: true,
      sourceUrl: 'https://example.test/mi-carrefour',
      verifiedAt: start,
    );
    final paymentPromotion = FinancialPromotion(
      id: 'bank',
      name: 'Banco 20%',
      storeIds: {'Carrefour'},
      paymentMethodIds: {'visa_banco_x'},
      percentage: 20,
      capAmount: 500,
      validFrom: DateTime(2026, 12, 14),
      validThrough: DateTime(2026, 12, 20),
      verified: true,
      sourceUrl: 'https://example.test/bank',
      verifiedAt: start,
      benefitType: FinancialBenefitType.instantDiscount,
    );
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(ean: '7790000000001', storeId: 'Carrefour',
          price: 1000, observedAt: start,\n          promotionTreatment: PricePromotionTreatment.confirmedNoEmbeddedPromotions,\n        ),
      ],
      shelfPromotions: [membershipPromotion],
      financialPromotions: [paymentPromotion],
      storeIds: const ['Carrefour'],
      paymentMethodIds: const [],
      memberships: const {},
      includeAllPaymentMethods: false,
      includeAllMemberships: false,
      startDate: start,
    );

    expect(result.completeScenarios, hasLength(7));
    expect(result.completeScenarios.every((scenario) =>
      scenario.paymentMethodIds.isEmpty && scenario.membershipIds.isEmpty), isTrue);
    expect(result.bestScenario!.result.effectiveTotal, 1000);
  });

  test('no elige ganador si faltan precios para la lista completa', () {
    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: const [],
      shelfPromotions: const [],
      financialPromotions: const [],
      storeIds: const ['Jumbo'],
      paymentMethodIds: const ['debit'],
      startDate: DateTime(2026, 11, 29),
    );

    expect(result.bestScenario, isNull);
    expect(result.completeScenarios, isEmpty);
    expect(result.incompleteScenarios, hasLength(7));
  });
}
