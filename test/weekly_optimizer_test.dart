import 'package:flutter_test/flutter_test.dart';

import '../lib/services/pricing_models.dart';
import '../lib/services/weekly_optimizer.dart';

void main() {
  test('compara la fecha actual y los días de vigencia con mayor beneficio verificado', () {
    final start = DateTime(2026, 11, 29, 12);
    final price = CatalogPrice(
      ean: '7790000000001',
      storeId: 'Jumbo',
      price: 1000,
      observedAt: start,
    );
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
      startDate: start,
    );

    expect(result.completeScenarios, hasLength(2));
    expect(result.bestScenario!.shoppingDate.weekday, DateTime.wednesday);
    expect(result.bestScenario!.result.effectiveTotal, 700);
    expect(result.projectionNote, contains('No predice precios futuros'));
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
          price: 500, observedAt: start, channel: PromotionChannel.online),
        CatalogPrice(ean: '7790000000002', storeId: 'Jumbo',
          price: 700, observedAt: start, channel: PromotionChannel.online),
        CatalogPrice(ean: '7790000000001', storeId: 'Carrefour',
          price: 100, observedAt: start, channel: PromotionChannel.online),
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
    expect(result.incompleteScenarios, hasLength(1));
  });

  test('limita los escenarios al vencimiento real de la promocion', () {
    final start = DateTime(2026, 12, 12, 12);
    final promotion = ShelfPromotion(
      id: 'carrefour-weekend',
      storeId: 'Carrefour',
      eans: const {'7790000000001'},
      type: ShelfPromotionType.directPercentage,
      value: 15,
      validFrom: DateTime(2026, 12, 5),
      validThrough: DateTime(2026, 12, 13),
      verified: true,
      sourceUrl: 'https://carrefour.example.test/promo',
      verifiedAt: DateTime(2026, 12, 5),
    );

    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: [
        CatalogPrice(
          ean: '7790000000001',
          storeId: 'Carrefour',
          price: 1000,
          observedAt: start,
        ),
      ],
      shelfPromotions: [promotion],
      financialPromotions: const [],
      storeIds: const ['Carrefour'],
      paymentMethodIds: const ['debit'],
      startDate: start,
    );

    final dates = result.completeScenarios
        .map((scenario) => scenario.shoppingDate.day)
        .toSet();
    expect(dates, {12, 13});
    expect(result.completeScenarios, hasLength(2));
  });

  test('combina ventanas de promociones de cadenas con calendarios distintos', () {
    final start = DateTime(2026, 12, 12, 12);
    FinancialPromotion promotion({
      required String id,
      required String store,
      required int through,
    }) => FinancialPromotion(
      id: id,
      name: id,
      storeIds: {store},
      paymentMethodIds: const {'debit'},
      percentage: 10,
      capAmount: 500,
      validFrom: DateTime(2026, 12, 5),
      validThrough: DateTime(2026, 12, through),
      verified: true,
      sourceUrl: 'https://example.test/$id',
      verifiedAt: DateTime(2026, 12, 5),
      benefitType: FinancialBenefitType.instantDiscount,
    );

    final result = const WeeklyPromotionOptimizer().optimize(
      basket: const [ShoppingLine(ean: '7790000000001', quantity: 1)],
      prices: const [],
      shelfPromotions: const [],
      financialPromotions: [
        promotion(id: 'chain-a', store: 'Carrefour', through: 13),
        promotion(id: 'chain-b', store: 'Jumbo', through: 17),
      ],
      storeIds: const ['Carrefour', 'Jumbo'],
      paymentMethodIds: const ['debit'],
      startDate: start,
    );

    final dates = result.incompleteScenarios
        .map((scenario) => scenario.shoppingDate.day)
        .toSet();
    expect(dates, {12, 13, 14, 15, 16, 17});
  });

}
