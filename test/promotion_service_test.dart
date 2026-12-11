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
  'legal_url': 'https://www.carrefour.com.ar/legales-promociones',
  'verified_at': '2026-11-29T10:00:00.000Z',
  'status': status,
};

void main() {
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
        {...baseShelf()..remove('legal_url')},
      ],
    });

    expect(catalog.shelfPromotions, hasLength(2));
    expect(catalog.rejectedRecords, 5);
    expect(catalog.shelfPromotions.first.type, ShelfPromotionType.threeForTwo);
    expect(catalog.shelfPromotions.map((promo) => promo.storeId).toSet(), {'Carrefour', 'Jumbo'});
    expect(catalog.shelfPromotions.first.eans, {'7790000000001'});
    expect(catalog.shelfPromotions.first.verified, isTrue);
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

    final uncapped = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-11-29T12:00:00.000Z',
      'promotions': [{
        ...financial,
        'cap_cents': null,
        'cap_period_key': null,
        'cap_unlimited': true,
      }],
    });
    expect(uncapped.financialPromotions, hasLength(1));
    expect(uncapped.financialPromotions.single.capAmount, isNull);
    expect(uncapped.financialPromotions.single.capPeriodKey, isNull);
    final unknownCap = PromotionCatalog.fromApi({
      'zone': 'gba_oeste',
      'generated_at': '2026-11-29T12:00:00.000Z',
      'promotions': [{
        ...financial,
        'cap_cents': null,
        'cap_period_key': null,
      }],
    });
    expect(unknownCap.financialPromotions, isEmpty);
    expect(unknownCap.rejectedRecords, 1);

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

  test('rechaza una respuesta de API sin zona, fecha o lista de promociones', () {
    expect(
      () => PromotionCatalog.fromApi({'zone': 'gba_oeste'}),
      throwsFormatException,
    );
  });
}
