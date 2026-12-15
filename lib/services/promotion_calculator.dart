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
    Set<String>? paymentMethodIds,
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
      // Shelf promotions are applied after all basket lines are known. This
      // lets assortment mechanics (for example, a mixed-wine 3x2) count
      // eligible units across different exact EANs instead of per SKU only.
      lines.add(BasketLineResult(
        ean: item.ean, quantity: item.quantity, unitPrice: price.price,
        subtotal: subtotal, shelfDiscount: 0,
        shelfPromotion: null,
        priceIsStale: priceIsStale,
        priceObservationUnknown: priceObservationUnknown,
      ));
    }

    // Apply verified shelf offers across the whole basket. Bundle promotions
    // consume the participating units and discount the cheapest unit in each
    // bundle, matching common mixed-assortment 2x1 / 3x2 / second-unit offers.
    if (lines.isNotEmpty) {
      final remaining = List<int>.generate(lines.length, (index) => lines[index].quantity);
      final discounts = List<double>.filled(lines.length, 0);
      final applied = List<AppliedShelfPromotion?>.filled(lines.length, null);
      final candidates = shelfPromotions.where((promo) =>
        promo.storeId == storeId &&
        promo.verified && _hasEvidence(promo.sourceUrl, promo.verifiedAt) &&
        _dateValid(at, promo.validFrom, promo.validThrough, promo.validWeekdays) &&
        _channelMatches(promo.channel, channel) &&
        (promo.branchIds.isEmpty || (branchId != null && promo.branchIds.contains(branchId))) &&
        (promo.requiredMembershipId == null || memberships.contains(promo.requiredMembershipId)) &&
        promo.eans.isNotEmpty).toList()
        ..sort((a, b) => _shelfPriority(b).compareTo(_shelfPriority(a)));

      for (final promo in candidates) {
        final eligible = <int>[
          for (var i = 0; i < lines.length; i++)
            if (remaining[i] > 0 &&
                !lines[i].priceIsStale &&
                !lines[i].priceObservationUnknown &&
                promo.eans.contains(lines[i].ean)) i,
        ];
        final eligibleQuantity = eligible.fold<int>(0, (sum, i) => sum + remaining[i]);
        final eligibleSubtotal = eligible.fold<double>(
          0, (sum, i) => sum + lines[i].unitPrice * remaining[i],
        );
        if (eligibleQuantity < promo.requiredQuantity ||
            eligibleSubtotal < promo.minimumPurchaseAmount) continue;

        if (promo.type == ShelfPromotionType.twoForOne ||
            promo.type == ShelfPromotionType.threeForTwo ||
            promo.type == ShelfPromotionType.secondUnitPercentage) {
          final bundleSize = promo.type == ShelfPromotionType.twoForOne ? 2 : 3;
          final actualBundleSize = promo.type == ShelfPromotionType.secondUnitPercentage ? 2 : bundleSize;
          var bundleCount = eligibleQuantity ~/ actualBundleSize;
          if (promo.maxDiscountedUnits != null) {
            bundleCount = bundleCount.clamp(0, promo.maxDiscountedUnits!);
          }
          if (bundleCount == 0) continue;

          final units = <({int lineIndex, double price})>[];
          for (final index in eligible) {
            for (var unit = 0; unit < remaining[index]; unit++) {
              units.add((lineIndex: index, price: lines[index].unitPrice));
            }
          }
          units.sort((a, b) => b.price.compareTo(a.price));
          final participatingCount = bundleCount * actualBundleSize;
          final participating = units.take(participatingCount).toList();
          for (var group = 0; group < bundleCount; group++) {
            final discountedUnit = participating[(group + 1) * actualBundleSize - 1];
            final rate = promo.type == ShelfPromotionType.secondUnitPercentage
                ? promo.value / 100
                : 1.0;
            final amount = discountedUnit.price * rate;
            discounts[discountedUnit.lineIndex] += amount;
            applied[discountedUnit.lineIndex] = AppliedShelfPromotion(
              promotionId: promo.id,
              discount: (applied[discountedUnit.lineIndex]?.discount ?? 0) + amount,
              description: _description(promo),
            );
          }
          for (final unit in participating) {
            remaining[unit.lineIndex]--;
          }
        } else {
          final ordered = <({int lineIndex, double price})>[];
          for (final index in eligible) {
            for (var unit = 0; unit < remaining[index]; unit++) {
              ordered.add((lineIndex: index, price: lines[index].unitPrice));
            }
          }
          ordered.sort((a, b) => b.price.compareTo(a.price));
          final count = promo.maxDiscountedUnits == null
              ? ordered.length
              : ordered.length.clamp(0, promo.maxDiscountedUnits!);
          for (final unit in ordered.take(count)) {
            final amount = promo.type == ShelfPromotionType.directPercentage
                ? unit.price * promo.value / 100
                : promo.value.clamp(0, unit.price).toDouble();
            discounts[unit.lineIndex] += amount;
            applied[unit.lineIndex] = AppliedShelfPromotion(
              promotionId: promo.id,
              discount: (applied[unit.lineIndex]?.discount ?? 0) + amount,
              description: _description(promo),
            );
            remaining[unit.lineIndex]--;
          }
        }
      }

      final updatedLines = <BasketLineResult>[];
      for (var i = 0; i < lines.length; i++) {
        updatedLines.add(BasketLineResult(
          ean: lines[i].ean,
          quantity: lines[i].quantity,
          unitPrice: lines[i].unitPrice,
          subtotal: lines[i].subtotal,
          shelfDiscount: discounts[i].clamp(0, lines[i].subtotal).toDouble(),
          shelfPromotion: applied[i],
          priceIsStale: lines[i].priceIsStale,
          priceObservationUnknown: lines[i].priceObservationUnknown,
        ));
      }
      lines
        ..clear()
        ..addAll(updatedLines);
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
    var bestEligibleAmount = 0.0;
    var bestEffective = afterShelf;

    // A stale published price remains part of the observed-price subtotal,
    // but financial discounts are not projected onto a basket with stale inputs.
    for (final promo in stalePriceEans.isEmpty && unknownObservationEans.isEmpty
        ? financialPromotions
        : const <FinancialPromotion>[]) {
      if (!promo.verified || !_hasEvidence(promo.sourceUrl, promo.verifiedAt) ||
          !promo.storeIds.contains(storeId) ||
          // A financial offer may stack with shelf discounts only when its
          // verified terms explicitly allow eligibility after shelf promos.
          (shelfSavings > 0 && !promo.eligibleAfterShelfPromotions) ||
          !_paymentRequirementsMatch(
            promo,
            paymentMethodIds ?? <String>{paymentMethodId},
          ) ||
          !_channelMatches(promo.channel, channel) ||
          (promo.branchIds.isNotEmpty && (branchId == null || !promo.branchIds.contains(branchId))) ||
          !_dateValid(at, promo.validFrom, promo.validThrough, promo.validWeekdays) ||
          (promo.requiresMembershipId != null && !memberships.contains(promo.requiresMembershipId))) {
        continue;
      }
      final eligible = lines.where((line) =>
        (promo.eligibleEans.isEmpty || promo.eligibleEans.contains(line.ean)) &&
        !promo.excludedEans.contains(line.ean)).fold<double>(0, (sum, line) =>
          sum + line.totalAfterShelfPromotions);
      if (eligible < promo.minimumEligibleSpend || eligible <= 0) continue;
      final capKey = promo.capPeriodKey ?? promo.id;
      final benefitBeforeCap = eligible * promo.percentage / 100;
      final benefit = (promo.hasUnlimitedCap
          ? benefitBeforeCap
          : benefitBeforeCap.clamp(
              0,
              (promo.capAmount - (consumedCaps[capKey] ?? 0))
                  .clamp(0, promo.capAmount),
            ))
          .clamp(0, afterShelf)
          .toDouble();
      final effective = afterShelf - benefit;
      if (benefit > 0 && effective < bestEffective) {
        bestFinancial = promo;
        bestBenefit = benefit;
        bestEligibleAmount = eligible;
        bestEffective = effective;
      }
    }

    final reimbursement = bestFinancial?.benefitType == FinancialBenefitType.reimbursement;
    final conditionalBenefits = <ConditionalFinancialBenefit>[];
    if (bestFinancial != null) {
      for (final tier in bestFinancial.benefitTiers) {
        final beforeCap = bestEligibleAmount * tier.additionalPercentage / 100;
        final amount = (tier.additionalHasUnlimitedCap
            ? beforeCap
            : beforeCap.clamp(0, tier.additionalCapAmount))
            .clamp(0, (afterShelf - bestBenefit).clamp(0, afterShelf))
            .toDouble();
        conditionalBenefits.add(ConditionalFinancialBenefit(
          label: tier.label,
          amount: amount,
          hasUnlimitedCap: tier.additionalHasUnlimitedCap,
          capAmount: tier.additionalCapAmount,
          isReimbursement: (tier.benefitType ?? bestFinancial.benefitType) == FinancialBenefitType.reimbursement,
          eligibilityDescription: tier.eligibilityDescription,
        ));
      }
    }
    return BasketPriceResult(
      storeId: storeId, date: at, complete: true, missingEans: const [],
      lines: lines, stalePriceEans: List.unmodifiable(stalePriceEans),
      unknownObservationEans: List.unmodifiable(unknownObservationEans),
      baseSubtotal: base, shelfDiscountTotal: shelfSavings,
      subtotalAfterShelfPromotions: afterShelf, financialBenefit: bestBenefit,
      payableAtCheckout: afterShelf - (reimbursement ? 0 : bestBenefit),
      effectiveTotal: bestEffective,
      appliedFinancialPromotion: bestFinancial?.name,
      isReimbursement: reimbursement,
      conditionalFinancialBenefits: List.unmodifiable(conditionalBenefits),
      appliedFinancialPercentage: bestFinancial?.percentage,
      appliedFinancialCapAmount: bestFinancial?.capAmount,
      appliedFinancialHasUnlimitedCap: bestFinancial?.hasUnlimitedCap ?? false,
    );
  }

  static bool _paymentRequirementsMatch(
    FinancialPromotion promotion,
    Set<String> selectedPaymentMethodIds,
  ) {
    if (promotion.requiredPaymentMethodIds.isNotEmpty) {
      return promotion.requiredPaymentMethodIds
          .every(selectedPaymentMethodIds.contains);
    }
    return promotion.paymentMethodIds
        .any(selectedPaymentMethodIds.contains);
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

  static int _shelfPriority(ShelfPromotion promo) {
    switch (promo.type) {
      case ShelfPromotionType.twoForOne: return 500;
      case ShelfPromotionType.threeForTwo: return 333;
      case ShelfPromotionType.secondUnitPercentage: return (promo.value * 5).round();
      case ShelfPromotionType.directPercentage: return promo.value.round();
      case ShelfPromotionType.directFixedAmount: return promo.value.round();
    }
  }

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
