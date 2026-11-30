import 'package:flutter_test/flutter_test.dart';

import '../lib/services/pricing_models.dart';
import '../lib/services/weekly_optimizer.dart';

void main() {
  test('compara siete días y elige el día con mayor beneficio verificado', () {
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

    expect(result.completeScenarios, hasLength(7));
    expect(result.bestScenario!.shoppingDate.weekday, DateTime.wednesday);
    expect(result.bestScenario!.result.effectiveTotal, 700);
    expect(result.projectionNote, contains('No predice precios futuros'));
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
