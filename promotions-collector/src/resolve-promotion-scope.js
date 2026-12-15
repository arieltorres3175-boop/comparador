const normalize = (value) => String(value ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('es-AR').replace(/[^a-z0-9]+/g, ' ').trim();

const values = (...items) => [...new Set(items.flatMap((item) =>
  Array.isArray(item) ? item : item == null ? [] : [item]
).map(normalize).filter(Boolean))];

const includesPhrase = (haystack, phrase) =>
  (' ' + normalize(haystack) + ' ').includes(' ' + normalize(phrase) + ' ');

/**
 * Infer a scope only from names/aliases present in the retailer's own catalogue.
 * Product-family matches outrank a coincident brand match unless the source
 * explicitly says "marca"; this prevents a named SKU from becoming a brand-wide offer.
 */
export function inferPromotionScope(text, catalogProducts = []) {
  const sourceText = normalize(text);
  if (!sourceText || !Array.isArray(catalogProducts) || catalogProducts.length === 0) {
    return { type: 'unknown', value: null, explicit: false, reason: 'catalog_or_source_text_missing' };
  }

  const afterExplicitBrand = sourceText.split(/\bmarca\b/)[1] ?? '';
  if (afterExplicitBrand) {
    const explicitBrandMatches = new Set();
    for (const item of catalogProducts) {
      for (const brand of values(item.brand_id, item.brand_name, item.brand_aliases)) {
        if (brand.length >= 3 && includesPhrase(afterExplicitBrand, brand)) explicitBrandMatches.add(brand);
      }
    }
    if (explicitBrandMatches.size === 1) {
      return { type: 'brand', value: [...explicitBrandMatches][0], explicit: true };
    }
    if (explicitBrandMatches.size > 1) {
      return { type: 'unknown', value: null, explicit: false, reason: 'multiple_explicit_brand_targets_match' };
    }
  }

  const productCandidates = [];
  for (const item of catalogProducts) {
    const names = values(item.product_name, item.product_family_name, item.product_aliases);
    for (const name of names) {
      if (name.length >= 5 && includesPhrase(sourceText, name)) {
        productCandidates.push({ value: item.product_family_id ?? item.product_id ?? name, length: name.length });
      }
    }
  }
  const uniqueProducts = [...new Map(productCandidates.map((item) => [normalize(item.value), item])).values()];
  if (uniqueProducts.length === 1) {
    return { type: 'product', value: uniqueProducts[0].value, explicit: true };
  }
  if (uniqueProducts.length > 1) {
    return { type: 'unknown', value: null, explicit: false, reason: 'multiple_product_targets_match' };
  }

  const brandMatches = new Map();
  for (const item of catalogProducts) {
    for (const brand of values(item.brand_id, item.brand_name, item.brand_aliases)) {
      if (brand.length >= 3 && includesPhrase(sourceText, brand)) brandMatches.set(brand, brand);
    }
  }
  if (brandMatches.size === 1) {
    return { type: 'brand', value: [...brandMatches.values()][0], explicit: true };
  }
  if (brandMatches.size > 1) {
    return { type: 'unknown', value: null, explicit: false, reason: 'multiple_brand_targets_match' };
  }

  const categoryMatches = new Map();
  for (const item of catalogProducts) {
    for (const category of values(item.category_id, item.category_name, item.category_aliases)) {
      if (category.length >= 4 && includesPhrase(sourceText, category)) categoryMatches.set(category, category);
    }
  }
  if (categoryMatches.size === 1) {
    return { type: 'category', value: [...categoryMatches.values()][0], explicit: true };
  }
  return {
    type: 'unknown', value: null, explicit: false,
    reason: categoryMatches.size > 1 ? 'multiple_category_targets_match' : 'no_catalog_scope_match',
  };
}

/**
 * Resolve an inferred scope to exact EANs from one retailer's catalogue.
 * A match alone is not legal authorization: legalScopeConfirmed must be true
 * before the returned EAN set can be used by the calculator.
 */
export function resolvePromotionScope({ retailerId, scope, catalogProducts, legalScopeConfirmed = false }) {
  const pending = (reason, matches = []) => ({
    status: 'pending_scope_review', eligibleEans: [], matchedProductCount: matches.length,
    reason, calculatorEligible: false,
  });
  if (!retailerId || !scope || !['brand', 'product', 'category'].includes(scope.type) ||
      !String(scope.value ?? '').trim()) return pending('scope_type_or_target_missing');
  if (!Array.isArray(catalogProducts)) return pending('retailer_catalog_missing');

  const target = normalize(scope.value);
  const matches = catalogProducts.filter((item) => {
    if (String(item.store_id ?? '') !== String(retailerId)) return false;
    if (scope.type === 'brand') {
      return values(item.brand_id, item.brand_name, item.brand_aliases).includes(target);
    }
    if (scope.type === 'product') {
      return values(item.product_id, item.product_family_id, item.product_name,
        item.product_family_name, item.product_aliases).includes(target);
    }
    return values(item.category_id, item.category_name, item.category_aliases).includes(target);
  });
  if (!matches.length) return pending('scope_has_no_matches_in_retailer_catalog');
  const eans = [...new Set(matches.map((item) => String(item.ean ?? '').trim()))];
  if (eans.some((ean) => !/^\d{8,14}$/.test(ean))) return pending('one_or_more_catalog_matches_lack_valid_ean', matches);
  const matchedEans = eans.sort();
  if (!legalScopeConfirmed) return {
    ...pending('official_legal_scope_not_confirmed', matches),
    matchedEans,
  };
  return {
    status: 'resolved_exact_eans',
    eligibleEans: eans.sort(),
    matchedProductCount: matches.length,
    reason: null,
    calculatorEligible: true,
  };
}
