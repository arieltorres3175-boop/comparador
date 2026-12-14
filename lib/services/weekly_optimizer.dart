import 'pricing_models.dart';
import 'promotion_calculator.dart';

class WeeklyScenario {
  const WeeklyScenario({
    required this.storeId,
    required this.paymentMethodId,
    this.paymentMethodIds = const {},
    required this.shoppingDate,
    required this.result,
  });

  final String storeId;
  final String paymentMethodId;
  final Set<String> paymentMethodIds;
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

/// Compares one complete basket across seven consecutive calendar days,
/// stores and payment methods. Each scenario is an alternative purchase,
/// not seven cumulative purchases.
class WeeklyPromotionOptimizer {
  const WeeklyPromotionOptimizer({
    this.calculator = const PromotionCalculator(),
  });

  final PromotionCalculator calculator;

  static bool _hasVerifiedEvidence(FinancialPromotion promotion) {
    final uri = promotion.sourceUrl == null
        ? null
        : Uri.tryParse(promotion.sourceUrl!);
    return promotion.verified &&
        uri != null &&
        uri.scheme == 'https' &&
        uri.host.isNotEmpty &&
        promotion.verifiedAt != null;
  }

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

    // An empty selection means the explicit default mode «Todos los medios»:
    // evaluate each exact payment instrument present in verified promotion
    // records, plus a no-benefit baseline. Never replace this with a fake
    // payment ID that silently prevents every financial offer from matching.
    final paymentScenarios = <String, Set<String>>{};
    if (paymentMethodIds.isEmpty) {
      paymentScenarios['sin_beneficio_configurado'] = const {};
      for (final promotion in financialPromotions.where(_hasVerifiedEvidence)) {
        for (final id in promotion.paymentMethodIds) {
          paymentScenarios[id] = {id};
        }
        if (promotion.requiredPaymentMethodIds.isNotEmpty) {
          final ids = promotion.requiredPaymentMethodIds.toList()..sort();
          paymentScenarios[ids.join(' + ')] = ids.toSet();
        }
      }
    } else {
      for (final id in paymentMethodIds) {
        paymentScenarios[id] = {id};
      }
      final selected = paymentMethodIds.toSet();
      for (final promotion in financialPromotions.where(_hasVerifiedEvidence)) {
        final required = promotion.requiredPaymentMethodIds;
        if (required.isNotEmpty && required.every(selected.contains)) {
          final ids = required.toList()..sort();
          paymentScenarios[ids.join(' + ')] = ids.toSet();
        }
      }
    }
    final orderedPaymentScenarios = paymentScenarios.entries.toList()
      ..sort((a, b) => a.key.compareTo(b.key));

    for (var dayOffset = 0; dayOffset < 7; dayOffset++) {
      final date = DateTime(
        startDate.year,
        startDate.month,
        startDate.day + dayOffset,
        startDate.hour,
        startDate.minute,
        startDate.second,
      );
      for (final store in storeIds) {
        for (final paymentScenario in orderedPaymentScenarios) {
          final paymentMethod = paymentScenario.key;
          final result = calculator.calculate(
            basket: basket,
            prices: prices,
            shelfPromotions: shelfPromotions,
            financialPromotions: financialPromotions,
            storeId: store,
            at: date,
            paymentMethodId: paymentMethod,
            paymentMethodIds: paymentScenario.value,
            memberships: memberships,
            consumedCaps: consumedCaps,
            channel: channel,
            branchId: branchId,
            maximumPriceAge: maximumPriceAge,
          );
          final scenario = WeeklyScenario(
            storeId: store,
            paymentMethodId: paymentMethod,
            paymentMethodIds: paymentScenario.value,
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

    complete.sort((a, b) {
      final total = a.result.effectiveTotal!.compareTo(b.result.effectiveTotal!);
      if (total != 0) return total;
      // When costs tie, recommend the earliest possible purchase date so a
      // still-valid catalogue promotion is not needlessly missed.
      return a.shoppingDate.compareTo(b.shoppingDate);
    });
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
