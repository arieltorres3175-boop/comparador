import 'pricing_models.dart';
import 'promotion_calculator.dart';

class WeeklyScenario {
  const WeeklyScenario({
    required this.storeId,
    required this.paymentMethodId,
    required this.shoppingDate,
    required this.result,
  });

  final String storeId;
  final String paymentMethodId;
  final DateTime shoppingDate;
  final BasketPriceResult result;
}

class WeeklyOptimizationResult {
  const WeeklyOptimizationResult({
    required this.startDate,
    required this.completeScenarios,
    required this.incompleteScenarios,
  });

  final DateTime startDate;
  /// Complete alternatives sorted by effective total, lowest first.
  final List<WeeklyScenario> completeScenarios;
  /// Incomplete alternatives are retained for transparency, never ranked as
  /// if their missing products were free.
  final List<WeeklyScenario> incompleteScenarios;

  /// Complete baskets always win. If none exists, maximize product coverage
  /// first and minimize the explicitly partial subtotal second.
  WeeklyScenario? get bestScenario {
    if (completeScenarios.isNotEmpty) return completeScenarios.first;
    for (final scenario in incompleteScenarios) {
      if (scenario.result.lines.isNotEmpty) return scenario;
    }
    return null;
  }

  String get projectionNote =>
      'Simulación de una compra alternativa en cada día; mantiene los precios '
      'observados y evalúa la vigencia de las promociones. No predice precios '
      'futuros ni consume topes entre escenarios alternativos.';
}

/// Compares one complete basket on the dates covered by verified promotions,
/// across stores and payment methods. Each scenario is an alternative purchase,
/// not a cumulative purchase. Different retailers may publish different windows.
class WeeklyPromotionOptimizer {
  const WeeklyPromotionOptimizer({
    this.calculator = const PromotionCalculator(),
  });

  final PromotionCalculator calculator;

  WeeklyOptimizationResult optimize({
    required List<ShoppingLine> basket,
    required List<CatalogPrice> prices,
    required List<ShelfPromotion> shelfPromotions,
    required List<FinancialPromotion> financialPromotions,
    required List<String> storeIds,
    required List<String> paymentMethodIds,
    required DateTime startDate,
    Set<String> memberships = const {},
    Map<String, double> consumedCaps = const {},
    PromotionChannel channel = PromotionChannel.either,
    String? branchId,
    Duration maximumPriceAge = const Duration(days: 7),
  }) {
    final complete = <WeeklyScenario>[];
    final incomplete = <WeeklyScenario>[];

    // Always retain today's baseline. Add only calendar dates that fall inside
    // the actual validity window of a verified, evidenced promotion relevant
    // to this basket/store/payment selection. There is deliberately no fixed
    // seven-day horizon: retailer promotion calendars are not synchronized.
    final firstDay = DateTime(startDate.year, startDate.month, startDate.day);
    final scenarioDates = <DateTime>{startDate};
    final basketEans = basket.map((line) => line.ean.trim()).toSet();

    void addPromotionDates({
      required DateTime validFrom,
      required DateTime validThrough,
      required Set<int> validWeekdays,
    }) {
      final from = DateTime(validFrom.year, validFrom.month, validFrom.day);
      final through = DateTime(validThrough.year, validThrough.month, validThrough.day);
      var day = from.isBefore(firstDay) ? firstDay : from;
      while (!day.isAfter(through)) {
        if (validWeekdays.isEmpty || validWeekdays.contains(day.weekday)) {
          scenarioDates.add(DateTime(
            day.year, day.month, day.day,
            startDate.hour, startDate.minute, startDate.second,
          ));
        }
        day = day.add(const Duration(days: 1));
      }
    }

    bool hasEvidence(String? sourceUrl, DateTime? verifiedAt) {
      final uri = sourceUrl == null ? null : Uri.tryParse(sourceUrl);
      return uri != null && uri.scheme == 'https' && uri.host.isNotEmpty && verifiedAt != null;
    }

    for (final promotion in shelfPromotions) {
      if (promotion.verified &&
          hasEvidence(promotion.sourceUrl, promotion.verifiedAt) &&
          storeIds.contains(promotion.storeId) &&
          promotion.eans.any(basketEans.contains)) {
        addPromotionDates(
          validFrom: promotion.validFrom,
          validThrough: promotion.validThrough,
          validWeekdays: promotion.validWeekdays,
        );
      }
    }
    for (final promotion in financialPromotions) {
      if (promotion.verified &&
          hasEvidence(promotion.sourceUrl, promotion.verifiedAt) &&
          promotion.storeIds.any(storeIds.contains) &&
          promotion.paymentMethodIds.any(paymentMethodIds.contains)) {
        addPromotionDates(
          validFrom: promotion.validFrom,
          validThrough: promotion.validThrough,
          validWeekdays: promotion.validWeekdays,
        );
      }
    }

    final dates = scenarioDates.toList()..sort();
    for (final date in dates) {
      for (final store in storeIds) {
        for (final paymentMethod in paymentMethodIds) {
          final result = calculator.calculate(
            basket: basket,
            prices: prices,
            shelfPromotions: shelfPromotions,
            financialPromotions: financialPromotions,
            storeId: store,
            at: date,
            paymentMethodId: paymentMethod,
            memberships: memberships,
            consumedCaps: consumedCaps,
            channel: channel,
            branchId: branchId,
            maximumPriceAge: maximumPriceAge,
          );
          final scenario = WeeklyScenario(
            storeId: store,
            paymentMethodId: paymentMethod,
            shoppingDate: date,
            result: result,
          );
          if (result.complete) {
            complete.add(scenario);
          } else {
            incomplete.add(scenario);
          }
        }
      }
    }

    complete.sort((a, b) =>
        a.result.effectiveTotal!.compareTo(b.result.effectiveTotal!));
    incomplete.sort((a, b) {
      final coverage = b.result.lines.length.compareTo(a.result.lines.length);
      if (coverage != 0) return coverage;
      final subtotal = a.result.partialSubtotalAfterShelfPromotions
          .compareTo(b.result.partialSubtotalAfterShelfPromotions);
      if (subtotal != 0) return subtotal;
      return a.shoppingDate.compareTo(b.shoppingDate);
    });
    return WeeklyOptimizationResult(
      startDate: DateTime(startDate.year, startDate.month, startDate.day),
      completeScenarios: complete,
      incompleteScenarios: incomplete,
    );
  }
}
