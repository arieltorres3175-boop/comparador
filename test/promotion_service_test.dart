import 'package:flutter_test/flutter_test.dart';
import 'package:comparador_inteligente/services/promotion_service.dart';
import 'package:comparador_inteligente/services/pricing_models.dart';

Map<String, dynamic> baseShelf({
  String mechanic = 'three_for_two',
  String status = 'verified',
  String source = 'https://www.carrefour.com.ar/promociones',
}) => {
  'id': 'promo-1',
  'retailer': 'Carrefour',
  'zone': 'gba_oeste',
  'kind': 'shelf',
  'mechanic': mechanic,
  'value': 0,
  'valid_from': '2026-11-01',
  'valid_through': '2026-12-31',
  'weekdays': [1, 2, 3, 4, 5, 6, 7],
  'store_ids': ['Carrefour', 'Jumbo'],
  'payment_method_ids': [],
  'eans': ['7790000000001'],
  'excluded_eans': [],
  'minimum_purchase_cents': null,
  'cap_cents': null,
  'cap_period_key': null,
  'benefit_type': null,
  'channel': 'either',
  'branch_ids': [],
  'membership_id': null,
  'source_url': source,
  'legal_url': 'https://www.carrefour.com.ar/legales',
  'verified_at': '2026-11-29T10:00:00.000Z',
  'status': status,
};

void main() {
  test('parsea tiers condicionales con tope adicional independiente', () {
    final financial = {
      ...baseShelf(),
      'id': 'bank-tiered',
      'kind': 'financial',
      'mechanic': 'percentage',
      'value': 20,
      'store_ids': ['Jumbo'],
      'payment_method_ids': ['banco_x'],
      'cap_cents': 1000000,
      'cap_period_key': 'bank-base-2026-11',
      'benefit_type': 'reimbursement',
      'eligible_after_shelf_promotions': false,
      'benefit_tiers': [
        {
          'label': 'Platinum / Signature / Black',
          'additional_percentage': 5,
          'additional_cap_cents': 500000,
          'additional_cap_is_unlimited': false,
          'additional_cap_period_key': 'bank-extra-2026-11',
          'additional_benefit_type': 'instant_discount',
          'eligibility_description': 'Solo para paquetes indicados en el legal',
        },
      ],
    };
    final catalog = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-11-29T12:00:00.000Z',
      'promotions': [financial],
    }, asOf: DateTime(2026, 11, 29));
    final tier = catalog.financialPromotions.single.benefitTiers.single;
    expect(tier.label, 'Platinum / Signature / Black');
    expect(tier.additionalPercentage, 5);
    expect(tier.additionalCapAmount, 5000);
    expect(tier.additionalCapPeriodKey, 'bank-extra-2026-11');
    expect(tier.benefitType, FinancialBenefitType.instantDiscount);
  });

  test('Mercado Pago aparece como medio independiente del banco y MODO', () {
    expect(supportedPaymentMethods.map((item) => item.id), containsAll([
      'mercado_pago_dinero_en_cuenta',
      'mercado_pago_tarjeta_credito',
    ]));
    expect(supportedPaymentMethods.any((item) => item.id == 'modo'), isTrue);
  });

  test('solo convierte promociones verificadas con evidencia HTTPS y EAN exacto', () {
    final catalog = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-11-29T12:00:00.000Z',
      'promotions': [
        baseShelf(),
        baseShelf(status: 'pending_review'),
        baseShelf(source: 'http://www.carrefour.com.ar/promo'),
        baseShelf(mechanic: 'mechanic_desconocida'),
        {...baseShelf(), 'eans': []},
      ],
    });

    expect(catalog.shelfPromotions, hasLength(2));
    expect(catalog.rejectedRecords, 4);
    expect(catalog.shelfPromotions.first.type, ShelfPromotionType.threeForTwo);
    expect(catalog.shelfPromotions.map((promo) => promo.storeId).toSet(), {'Carrefour', 'Jumbo'});
    expect(catalog.shelfPromotions.first.eans, {'7790000000001'});
    expect(catalog.shelfPromotions.first.verified, isTrue);
  });

  test('rechaza promociones verificadas sin enlace legal HTTPS', () {
    final missing = Map<String, dynamic>.from(baseShelf())..remove('legal_url');
    final insecure = {...baseShelf(), 'legal_url': 'http://www.carrefour.com.ar/legales'};
    final catalog = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-11-29T12:00:00.000Z',
      'promotions': [missing, insecure],
    });
    expect(catalog.shelfPromotions, isEmpty);
    expect(catalog.rejectedRecords, 2);
  });

  test('rechaza beneficios financieros si faltan tope, período o regla de acumulación', () {
    final financial = {
      ...baseShelf(),
      'id': 'bank-1',
      'kind': 'financial',
      'mechanic': 'percentage',
      'value': 20,
      'store_ids': ['Carrefour'],
      'payment_method_ids': ['banco_x_visa'],
      'cap_cents': 500000,
      'cap_period_key': 'bank-x-2026-11',
      'benefit_type': 'reimbursement',
      'eligible_after_shelf_promotions': true,
    };
    final valid = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-11-29T12:00:00.000Z',
      'promotions': [financial],
    });
    expect(valid.financialPromotions, hasLength(1));
    expect(valid.financialPromotions.single.capAmount, 5000);
    expect(valid.financialPromotions.single.benefitType,
        FinancialBenefitType.reimbursement);

    final incomplete = Map<String, dynamic>.from(financial)
      ..remove('eligible_after_shelf_promotions');
    final rejected = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-11-29T12:00:00.000Z',
      'promotions': [incomplete],
    });
    expect(rejected.financialPromotions, isEmpty);
    expect(rejected.rejectedRecords, 1);
  });



  test('conserva la combinación banco + MODO recibida desde el legal', () {
    final bankAndWallet = {
      ...baseShelf(),
      'id': 'supervielle-modo',
      'kind': 'financial',
      'mechanic': 'percentage',
      'value': 20,
      'store_ids': ['Jumbo'],
      'payment_method_ids': [],
      'required_payment_method_ids': ['supervielle', 'modo'],
      'cap_cents': 1000000,
      'cap_period_key': 'supervielle-2026-12',
      'benefit_type': 'reimbursement',
      'eligible_after_shelf_promotions': false,
    };
    final catalog = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-12-14T12:00:00.000Z',
      'promotions': [bankAndWallet],
    }, asOf: DateTime(2026, 12, 14));

    expect(catalog.financialPromotions, hasLength(1));
    expect(catalog.financialPromotions.single.paymentMethodIds, isEmpty);
    expect(catalog.financialPromotions.single.requiredPaymentMethodIds,
        {'supervielle', 'modo'});
  });

  test('acepta un beneficio financiero sin tope solo si está declarado explícitamente', () {
    final unlimited = {
      ...baseShelf(),
      'id': 'carrefour-mp-jueves',
      'kind': 'financial',
      'mechanic': 'percentage',
      'value': 15,
      'store_ids': ['Carrefour'],
      'payment_method_ids': ['mercado_pago_dinero_en_cuenta'],
      'cap_cents': null,
      'cap_period_key': null,
      'cap_is_unlimited': true,
      'benefit_type': 'instant_discount',
      'eligible_after_shelf_promotions': true,
      'weekdays': [4],
      'minimum_purchase_cents': 2000000,
      'channel': 'in_store',
    };
    final catalog = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-12-03T12:00:00.000Z',
      'promotions': [unlimited],
    }, asOf: DateTime(2026, 12, 3));

    expect(catalog.financialPromotions, hasLength(1));
    expect(catalog.financialPromotions.single.hasUnlimitedCap, isTrue);
    expect(catalog.financialPromotions.single.capAmount, 0);
    expect(catalog.financialPromotions.single.validWeekdays, {4});
    expect(catalog.financialPromotions.single.minimumEligibleSpend, 20000);
    expect(catalog.financialPromotions.single.channel, PromotionChannel.inStore);
  });


  test('interpreta únicamente opciones identificadas para zona y medio de pago', () {
    final options = PromotionOptions.fromApi({
      'generated_at': '2026-11-29T12:00:00.000Z',
      'zones': [
        {'id': 'gba_oeste', 'label': 'GBA Oeste'},
      ],
      'payment_methods': [
        {'id': 'banco_x_visa', 'label': 'Banco X Visa'},
      ],
    });
    expect(options.zones.single.id, 'gba_oeste');
    expect(options.zones.single.label, 'GBA Oeste');
    expect(options.paymentMethods.single.id, 'banco_x_visa');
    expect(
      () => PromotionOptions.fromApi({
        'generated_at': '2026-11-29T12:00:00.000Z',
        'zones': [{'id': '', 'label': 'Sin ID'}],
        'payment_methods': [],
      }),
      throwsFormatException,
    );
  });

  test('omite en silencio promociones cuya fecha final ya pasó y conserva las futuras', () {
    final expired = {
      ...baseShelf(),
      'id': 'promo-expirada',
      'valid_from': '2026-11-01',
      'valid_through': '2026-12-01',
    };
    final future = {
      ...baseShelf(),
      'id': 'promo-futura',
      'valid_from': '2026-12-04',
      'valid_through': '2026-12-06',
    };
    final catalog = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-12-02T12:00:00.000Z',
      'promotions': [expired, future],
    }, asOf: DateTime(2026, 12, 2));

    expect(catalog.shelfPromotions, hasLength(2));
    expect(catalog.shelfPromotions.map((promo) => promo.id).toSet(), {'promo-futura'});
    expect(catalog.rejectedRecords, 0);
  });

  test('el último día indicado en el folleto se mantiene dentro de la vigencia', () {
    final catalog = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-12-02T12:00:00.000Z',
      'promotions': [{
        ...baseShelf(),
        'valid_from': '2026-11-30',
        'valid_through': '2026-12-02',
      }],
    }, asOf: DateTime(2026, 12, 2));

    expect(catalog.shelfPromotions, hasLength(2));
    expect(catalog.shelfPromotions.first.validThrough, DateTime(2026, 12, 2));
  });

  test('interpreta fechas impresas en formato argentino día/mes/año', () {
    final catalog = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-12-02T12:00:00.000Z',
      'promotions': [{
        ...baseShelf(),
        'valid_from': '30/11/2026',
        'valid_through': '06/12/2026',
      }],
    }, asOf: DateTime(2026, 12, 6));

    expect(catalog.shelfPromotions, hasLength(2));
    expect(catalog.shelfPromotions.first.validFrom, DateTime(2026, 11, 30));
    expect(catalog.shelfPromotions.first.validThrough, DateTime(2026, 12, 6));
  });

  test('rechaza una respuesta de API sin zona, fecha o lista de promociones', () {
    expect(
      () => PromotionCatalog.fromApi({'zone': 'gba_oeste'}),
      throwsFormatException,
    );
  });
}
