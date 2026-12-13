enum ShelfPromotionType { twoForOne, threeForTwo, secondUnitPercentage, directPercentage, directFixedAmount }
enum FinancialBenefitType { instantDiscount, reimbursement }
enum PromotionChannel { online, inStore, either }

class ShoppingLine {
  const ShoppingLine({required this.ean, required this.quantity})
      : assert(ean != ''), assert(quantity > 0);
  final String ean;
  final int quantity;
}

class CatalogPrice {
  const CatalogPrice({required this.ean, required this.storeId, required this.price,
    this.observedAt, this.available = true, this.branchId, this.source,
    this.channel = PromotionChannel.either, this.membershipId, this.membershipProgramName})
      : assert(ean != ''), assert(storeId != ''), assert(price > 0);
  final String ean;
  final String storeId;
  final double price;
  final DateTime? observedAt;
  /// Legacy catalogue-validity flag. It is not inventory stock and must not
  /// be used to hide a retailer's published price from comparisons.
  final bool available;
  final String? branchId;
  final String? source;
  /// Channel in which this exact published price is valid. Unknown is never
  /// treated as an in-store or online price when the user selects a channel.
  final PromotionChannel channel;
  /// Null for the public/list price; otherwise this price is exclusive to this membership.
  final String? membershipId;
  /// Human-readable loyalty programme label for the comparison UI.
  final String? membershipProgramName;
}

/// value is a percentage except for directFixedAmount, where it is ARS per unit.
class ShelfPromotion {
  const ShelfPromotion({required this.id, required this.storeId, required this.eans,
    required this.type, required this.value, required this.validFrom,
    required this.validThrough, this.requiredQuantity = 1,
    this.maxDiscountedUnits, this.validWeekdays = const {},
    this.channel = PromotionChannel.either, this.branchIds = const {},
    this.requiredMembershipId,
    this.minimumPurchaseAmount = 0,
    this.allowsMemberPriceStacking = false,
    this.verified = false,
    this.sourceUrl,
    this.verifiedAt})
      : assert(id != ''), assert(storeId != ''), assert(value >= 0),
        assert(requiredQuantity > 0), assert(minimumPurchaseAmount >= 0);
  final String id;
  final String storeId;
  final Set<String> eans;
  final ShelfPromotionType type;
  final double value;
  final int requiredQuantity;
  final int? maxDiscountedUnits;
  /// DateTime.weekday: Monday=1 ... Sunday=7. Empty means every day.
  final Set<int> validWeekdays;
  final DateTime validFrom;
  /// Inclusive calendar date in the timezone used by the caller.
  final DateTime validThrough;
  final PromotionChannel channel;
  final Set<String> branchIds;
  final String? requiredMembershipId;
  final double minimumPurchaseAmount;
  /// Must be true only when official terms explicitly allow this offer over a member price.
  final bool allowsMemberPriceStacking;
  final bool verified;
  final String? sourceUrl;
  final DateTime? verifiedAt;
}

class FinancialPromotion {
  const FinancialPromotion({required this.id, required this.name,
    required this.storeIds, required this.paymentMethodIds,
    required this.percentage, required this.capAmount, required this.validFrom,
    required this.validThrough, this.minimumEligibleSpend = 0,
    this.validWeekdays = const {}, this.eligibleEans = const {},
    this.excludedEans = const {},
    this.benefitType = FinancialBenefitType.reimbursement,
    this.capPeriodKey, this.requiresMembershipId,
    this.eligibleAfterShelfPromotions = true,
    this.allowsMemberPriceStacking = false,
    this.channel = PromotionChannel.either, this.branchIds = const {},
    this.verified = false,
    this.sourceUrl,
    this.verifiedAt})
      : assert(id != ''), assert(percentage >= 0 && percentage <= 100),
        assert(capAmount >= 0), assert(minimumEligibleSpend >= 0);
  final String id;
  final String name;
  final Set<String> storeIds;
  final Set<String> paymentMethodIds;
  final double percentage;
  final double capAmount;
  final double minimumEligibleSpend;
  final DateTime validFrom;
  final DateTime validThrough;
  final Set<int> validWeekdays;
  final Set<String> eligibleEans;
  final Set<String> excludedEans;
  final FinancialBenefitType benefitType;
  /// Stable identifier for the cap window, e.g. bank-card-2026-11.
  final String? capPeriodKey;
  final String? requiresMembershipId;
  final bool eligibleAfterShelfPromotions;
  /// Must be true only when official terms explicitly allow this financial offer over a member price.
  final bool allowsMemberPriceStacking;
  final PromotionChannel channel;
  final Set<String> branchIds;
  final bool verified;
  final String? sourceUrl;
  final DateTime? verifiedAt;
}

class AppliedShelfPromotion {
  const AppliedShelfPromotion({required this.promotionId,
    required this.discount, required this.description});
  final String promotionId;
  final double discount;
  final String description;
}

class BasketLineResult {
  const BasketLineResult({required this.ean, required this.quantity,
    required this.unitPrice, required this.subtotal, required this.shelfDiscount,
    required this.shelfPromotion, this.priceIsStale = false,
    this.priceObservationUnknown = false, this.regularUnitPrice,
    this.membershipId, this.membershipProgramName, this.loyaltySavings = 0});
  final String ean;
  final int quantity;
  final double unitPrice;
  final double subtotal;
  final double shelfDiscount;
  final AppliedShelfPromotion? shelfPromotion;
  /// True when the published price is older than the calculator's freshness threshold.
  /// The price remains included, but promotions are not projected onto stale data.
  final bool priceIsStale;
  /// True when the published price has no trustworthy observation timestamp.
  final bool priceObservationUnknown;
  /// Public/list unit price when available, before a member-only price is applied.
  final double? regularUnitPrice;
  final String? membershipId;
  final String? membershipProgramName;
  final double loyaltySavings;
  double get totalAfterShelfPromotions => subtotal - shelfDiscount;
}

class BasketPriceResult {
  const BasketPriceResult({required this.storeId, required this.date,
    required this.complete, required this.missingEans, required this.lines,
    required this.baseSubtotal, required this.shelfDiscountTotal,
    required this.subtotalAfterShelfPromotions, required this.financialBenefit,
    required this.payableAtCheckout, required this.effectiveTotal,
    required this.appliedFinancialPromotion, required this.isReimbursement,
    this.partialBaseSubtotal = 0,
    this.partialShelfDiscountTotal = 0,
    this.partialSubtotalAfterShelfPromotions = 0,
    this.stalePriceEans = const [],
    this.unknownObservationEans = const [],
    this.regularBaseSubtotal = 0,
    this.loyaltyDiscountTotal = 0});
  final String storeId;
  final DateTime date;
  final bool complete;
  final List<String> missingEans;
  /// EANs whose published prices are included but older than the freshness threshold.
  final List<String> stalePriceEans;
  /// EANs whose published prices have no observation timestamp.
  final List<String> unknownObservationEans;
  final List<BasketLineResult> lines;
  /// Complete-basket totals stay null when any EAN is missing.
  final double? baseSubtotal;
  /// Explicit subtotal for priced lines only; never represents the full basket.
  final double partialBaseSubtotal;
  final double partialShelfDiscountTotal;
  final double partialSubtotalAfterShelfPromotions;
  /// Basket value at public/list prices, when those prices are available.
  final double regularBaseSubtotal;
  /// Savings attributable only to verified member-only catalogue prices.
  final double loyaltyDiscountTotal;
  final double? shelfDiscountTotal;
  final double? subtotalAfterShelfPromotions;
  final double? financialBenefit;
  /// Reimbursements are not subtracted from the amount paid at checkout.
  final double? payableAtCheckout;
  final double? effectiveTotal;
  final String? appliedFinancialPromotion;
  final bool isReimbursement;
}
