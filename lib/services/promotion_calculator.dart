import 'pricing_models.dart';

/// Deterministic calculator. Missing prices invalidate the total rather than
/// being treated as free or assigned an invented penalty. Financial offers
/// are evaluated individually; stacking is never assumed.
class PromotionCalculator {
  const PromotionCalculator();

  BasketPriceResult calculate({
    required List<ShoppingLine> basket,
    required List<CatalogPrice> prices,
    required List<ShelfPromotion> shelfPromotions,
    required List<FinancialPromotion> financialPromotions,
    required String storeId,
    required DateTime at,
    required String paymentMethodId,
    Set<String> memberships = const {},
    Map<String, double> consumedCaps = const {},
    PromotionChannel channel = PromotionChannel.either,
    String? branchId,
    Duration maximumPriceAge = const Duration(days: 7),
  }) {
    final missing = <String>[];
    final stalePriceEans = <String>[];
    final unknownObservationEans = <String>[];
    final lines = <BasketLineResult>[];
    if (basket.isEmpty) {
      return BasketPriceResult(
        storeId: storeId, date: at, complete: false,
        missingEans: const [], lines: const [], baseSubtotal: null,
        shelfDiscountTotal: null, subtotalAfterShelfPromotions: null,
        financialBenefit: null, payableAtCheckout: null, effectiveTotal: null,
        appliedFinancialPromotion: null, isReimbursement: false,
      );
    }

    final quantities = <String, int>{};
    for (final item in basket) {
      quantities.update(item.ean, (value) => value + item.quantity,
          ifAbsent: () => item.quantity);
    }

    for (final entry in quantities.entries) {
      final item = ShoppingLine(ean: entry.key, quantity: entry.value);
      final candidates = prices.where((price) =>
        // Inventory/availability flags must never hide a published price.
        price.ean.trim() == item.ean.trim() && price.storeId == storeId &&
        _priceChannelMatches(price.channel, channel) &&
        (price.observedAt == null || !price.observedAt!.isAfter(at)) &&
        (branchId == null ? price.branchId == null : (price.branchId == null || price.branchId == branchId)))
        .toList()..sort((a, b) {
          final aDate = a.observedAt;
          final bDate = b.observedAt;
          if (aDate == null && bDate == null) return 0;
          if (aDate == null) return 1;
          if (bDate == null) return -1;
          return bDate.compareTo(aDate);
        });
      if (candidates.isEmpty) {
        missing.add(item.ean);
        continue;
      }

      final price = candidates.first;
      final priceObservationUnknown = price.observedAt == null;
      final priceIsStale = !priceObservationUnknown &&
          at.difference(price.observedAt!) > maximumPriceAge;
      if (priceIsStale) stalePriceEans.add(item.ean);
      if (priceObservationUnknown) unknownObservationEans.add(item.ean);
      final cannotProjectPromotions = priceIsStale || priceObservationUnknown;
      final subtotal = price.price * item.quantity;
      final applicable = cannotProjectPromotions ? const <ShelfPromotion>[] : shelfPromotions.where((promo) =>
        promo.storeId == storeId && promo.eans.contains(item.ean) &&
        promo.verified && _hasEvidence(promo.sourceUrl, promo.verifiedAt) &&
        subtotal >= promo.minimumPurchaseAmount &&
        item.quantity >= promo.requiredQuantity &&
        _dateValid(at, promo.validFrom, promo.validThrough, promo.validWeekdays) &&
        _channelMatches(promo.channel, channel) &&
        (promo.branchIds.isEmpty || (branchId != null && promo.branchIds.contains(branchId))) &&
        (promo.requiredMembershipId == null || memberships.contains(promo.requiredMembershipId))).toList();

      AppliedShelfPromotion? best;
      for (final promo in applicable) {
        final discount = _shelfDiscount(promo, price.price, item.quantity);
        if (discount > 0 && (best == null || discount > best.discount)) {
          best = AppliedShelfPromotion(
            promotionId: promo.id,
            discount: discount.clamp(0, subtotal).toDouble(),
            description: _description(promo),
          );
        }
      }
      lines.add(BasketLineResult(
        ean: item.ean, quantity: item.quantity, unitPrice: price.price,
        subtotal: subtotal, shelfDiscount: best?.discount ?? 0,
        shelfPromotion: best,
        priceIsStale: priceIsStale,
        priceObservationUnknown: priceObservationUnknown,
      ));
    }

    final complete = missing.isEmpty && lines.length == quantities.length;
    if (!complete) {
      final partialBase = lines.fold<double>(0, (sum, line) => sum + line.subtotal);
      final partialShelfSavings = lines.fold<double>(
          0, (sum, line) => sum + line.shelfDiscount);
      return BasketPriceResult(
        storeId: storeId, date: at, complete: false,
        missingEans: missing.toSet().toList(), lines: lines,
        baseSubtotal: null, shelfDiscountTotal: null,
        subtotalAfterShelfPromotions: null, financialBenefit: null,
        payableAtCheckout: null, effectiveTotal: null,
        appliedFinancialPromotion: null, isReimbursement: false,
        stalePriceEans: List.unmodifiable(stalePriceEans),
        unknownObservationEans: List.unmodifiable(unknownObservationEans),
        partialBaseSubtotal: partialBase,
        partialShelfDiscountTotal: partialShelfSavings,
        partialSubtotalAfterShelfPromotions: partialBase - partialShelfSavings,
      );
    }

    final base = lines.fold<double>(0, (sum, line) => sum + line.subtotal);
    final shelfSavings = lines.fold<double>(0, (sum, line) => sum + line.shelfDiscount);
    final afterShelf = base - shelfSavings;
    FinancialPromotion? bestFinancial;
    var bestBenefit = 0.0;
    var bestEffective = afterShelf;
    var bestShelfSavings = shelfSavings;

    // A stale published price remains part of the observed-price subtotal,
    // but financial discounts are not projected onto a basket with stale inputs.
    for (final promo in stalePriceEans.isEmpty && unknownObservationEans.isEmpty
        ? financialPromotions
        : const <FinancialPromotion>[]) {
      if (!promo.verified || !_hasEvidence(promo.sourceUrl, promo.verifiedAt) ||
          !promo.storeIds.contains(storeId) ||
          !promo.paymentMethodIds.contains(paymentMethodId) ||
          !_channelMatches(promo.channel, channel) ||
          (promo.branchIds.isNotEmpty && (branchId == null || !promo.branchIds.contains(branchId))) ||
          !_dateValid(at, promo.validFrom, promo.validThrough, promo.validWeekdays) ||
          (promo.requiresMembershipId != null && !memberships.contains(promo.requiresMembershipId))) {
        continue;
      }
      if (promo.stackingPolicy == FinancialStackingPolicy.unknown) continue;
      final eligibleLines = lines.where((line) =>
        (promo.eligibleEans.isEmpty || promo.eligibleEans.contains(line.ean)) &&
        !promo.excludedEans.contains(line.ean)).toList();
      final conflictingShelfSavings = eligibleLines.fold<double>(
          0, (sum, line) => sum + line.shelfDiscount);
      // A non-stackable financial offer is an alternative to shelf discounts
      // on the same eligible products, not a reason to discard the offer.
      final eligible = eligibleLines.fold<double>(0, (sum, line) =>
          sum + (promo.stackingPolicy == FinancialStackingPolicy.prohibited
              ? line.subtotal
              : (promo.eligibleAfterShelfPromotions
                  ? line.totalAfterShelfPromotions : line.subtotal)));
      final candidateShelfSavings =
          promo.stackingPolicy == FinancialStackingPolicy.prohibited
              ? shelfSavings - conflictingShelfSavings
              : shelfSavings;
      final candidateAfterShelf = base - candidateShelfSavings;
      if (eligible < promo.minimumEligibleSpend || eligible <= 0) continue;
      // Unknown caps must never be treated as unlimited. A no-cap offer is
      // explicit in the legal data and does not consume a cap bucket.
      if (promo.capType == FinancialCapType.unknown) continue;
      final double remaining;
      if (promo.capType == FinancialCapType.none) {
        remaining = double.infinity;
      } else {
        final cap = promo.capAmount;
        if (cap == null) continue;
        final capKey = promo.capPeriodKey ?? promo.id;
        final consumed = (consumedCaps[capKey] ?? 0).clamp(0, cap);
        remaining = (cap - consumed).clamp(0, cap).toDouble();
      }
      final benefit = (eligible * promo.percentage / 100)
          .clamp(0, remaining)
          .clamp(0, candidateAfterShelf)
          .toDouble();
      final effective = candidateAfterShelf - benefit;
      if (benefit > 0 && effective < bestEffective) {
        bestFinancial = promo;
        bestBenefit = benefit;
        bestEffective = effective;
        bestShelfSavings = candidateShelfSavings;
      }
    }

    final selectedLines = bestFinancial?.stackingPolicy ==
            FinancialStackingPolicy.prohibited
        ? lines.map((line) {
            final eligible = (bestFinancial!.eligibleEans.isEmpty ||
                    bestFinancial.eligibleEans.contains(line.ean)) &&
                !bestFinancial.excludedEans.contains(line.ean);
            if (!eligible || line.shelfDiscount <= 0) return line;
            return BasketLineResult(
              ean: line.ean, quantity: line.quantity,
              unitPrice: line.unitPrice, subtotal: line.subtotal,
              shelfDiscount: 0, shelfPromotion: null,
              priceIsStale: line.priceIsStale,
              priceObservationUnknown: line.priceObservationUnknown,
            );
          }).toList()
        : lines;
    final selectedAfterShelf = base - bestShelfSavings;
    final reimbursement = bestFinancial?.benefitType == FinancialBenefitType.reimbursement;
    return BasketPriceResult(
      storeId: storeId, date: at, complete: true, missingEans: const [],
      lines: selectedLines, stalePriceEans: List.unmodifiable(stalePriceEans),
      unknownObservationEans: List.unmodifiable(unknownObservationEans),
      baseSubtotal: base, shelfDiscountTotal: bestShelfSavings,
      subtotalAfterShelfPromotions: selectedAfterShelf, financialBenefit: bestBenefit,
      payableAtCheckout: selectedAfterShelf - (reimbursement ? 0 : bestBenefit),
      effectiveTotal: bestEffective,
      appliedFinancialPromotion: bestFinancial?.name,
      isReimbursement: reimbursement,
    );
  }

  static bool _hasEvidence(String? sourceUrl, DateTime? verifiedAt) {
    final uri = sourceUrl == null ? null : Uri.tryParse(sourceUrl);
    return uri != null && uri.scheme == 'https' && uri.host.isNotEmpty && verifiedAt != null;
  }

  static bool _dateValid(DateTime at, DateTime from, DateTime through, Set<int> weekdays) {
    final day = DateTime(at.year, at.month, at.day);
    final first = DateTime(from.year, from.month, from.day);
    final last = DateTime(through.year, through.month, through.day);
    return !day.isBefore(first) && !day.isAfter(last) &&
        (weekdays.isEmpty || weekdays.contains(at.weekday));
  }

  static bool _channelMatches(PromotionChannel promo, PromotionChannel requested) =>
      promo == PromotionChannel.either || (requested != PromotionChannel.either && promo == requested);

  static bool _priceChannelMatches(PromotionChannel price, PromotionChannel requested) =>
      requested == PromotionChannel.either || price == requested;

  static double _shelfDiscount(ShelfPromotion promo, double unitPrice, int quantity) {
    final maxUnits = promo.maxDiscountedUnits ?? quantity;
    switch (promo.type) {
      case ShelfPromotionType.twoForOne:
        return ((quantity ~/ 2).clamp(0, maxUnits) * unitPrice).toDouble();
      case ShelfPromotionType.threeForTwo:
        return ((quantity ~/ 3).clamp(0, maxUnits) * unitPrice).toDouble();
      case ShelfPromotionType.secondUnitPercentage:
        if (promo.value > 100) return 0;
        return ((quantity ~/ 2).clamp(0, maxUnits) * unitPrice * promo.value / 100).toDouble();
      case ShelfPromotionType.directPercentage:
        if (promo.value > 100) return 0;
        return (quantity.clamp(0, maxUnits) * unitPrice * promo.value / 100).toDouble();
      case ShelfPromotionType.directFixedAmount:
        return (quantity.clamp(0, maxUnits) * promo.value.clamp(0, unitPrice)).toDouble();
    }
  }

  static String _description(ShelfPromotion promo) {
    switch (promo.type) {
      case ShelfPromotionType.twoForOne: return '2x1';
      case ShelfPromotionType.threeForTwo: return '3x2';
      case ShelfPromotionType.secondUnitPercentage: return '${promo.value}% en la segunda unidad';
      case ShelfPromotionType.directPercentage: return '${promo.value}% de descuento';
      case ShelfPromotionType.directFixedAmount: return 'Descuento de \$${promo.value} por unidad';
    }
  }
}
