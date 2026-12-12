const normalize = (value) => String(value ?? '').trim().toLowerCase().replace(/\\s+/g, ' ');

const OPEN_FOOD_FACTS_LICENSES = new Set([
  'cc-by-sa',
  'cc-by-sa-3.0',
  'cc-by-sa-4.0',
  'creativecommons-attribution-sharealike',
  'creative commons attribution-sharealike',
]);

const OPEN_LICENSES = new Set([
  'cc0',
  'cc0-1.0',
  'public domain',
  'public-domain',
]);

/**
 * Decide whether a product image may be displayed by Comparador.
 *
 * GTIN/EAN is an identifier only. It is never treated as evidence of image
 * ownership, permission, or a reuse licence.
 */
export function evaluateProductImageRights(image = {}) {
  const provider = normalize(image.provider);
  const license = normalize(image.license ?? image.licenseName ?? image.licenseId);
  const hasAttribution = Boolean(String(image.attribution ?? '').trim());
  const hasLicenseUrl = Boolean(String(image.licenseUrl ?? '').trim());
  const writtenPermission = image.writtenPermission === true;
  const commercialUseAllowed = image.commercialUseAllowed === true;
  const redistributionAllowed = image.redistributionAllowed === true;
  const thirdPartyRightsCleared = image.thirdPartyRightsCleared === true;
  const isCommercialApp = image.commercialUse !== false;

  const base = {
    allowed: false,
    status: 'blocked_unverified_rights',
    provider: provider || null,
    license: license || null,
    attributionRequired: false,
    shareAlikeRequired: false,
    thirdPartyRightsReviewRequired: true,
    reasons: [],
  };

  if (!image.url || !/^https:\\/\\//i.test(String(image.url))) {
    base.reasons.push('missing_or_non_https_image_url');
    return base;
  }

  if (image.ean && !/^\\d{8,14}$/.test(String(image.ean))) {
    base.reasons.push('invalid_gtin_ean_format');
    return base;
  }

  if (provider === 'open_food_facts') {
    if (OPEN_LICENSES.has(license)) {
      base.allowed = true;
      base.status = 'allowed_with_attribution_if_required';
      base.attributionRequired = license !== 'cc0' && license !== 'cc0-1.0' && license !== 'public domain' && license !== 'public-domain';
      base.thirdPartyRightsReviewRequired = !thirdPartyRightsCleared;
      if (base.thirdPartyRightsReviewRequired) {
        base.allowed = false;
        base.status = 'pending_third_party_rights_review';
        base.reasons.push('product_packaging_or_embedded_graphics_rights_not_confirmed');
      }
      return base;
    }
    if (OPEN_FOOD_FACTS_LICENSES.has(license)) {
      base.attributionRequired = true;
      base.shareAlikeRequired = true;
      base.thirdPartyRightsReviewRequired = !thirdPartyRightsCleared;
      if (!hasAttribution) base.reasons.push('open_food_facts_attribution_missing');
      if (!hasLicenseUrl) base.reasons.push('image_license_url_missing');
      if (!thirdPartyRightsCleared) base.reasons.push('product_packaging_or_embedded_graphics_rights_not_confirmed');
      if (isCommercialApp && image.commercialUseAllowed !== true) base.reasons.push('commercial_reuse_not_confirmed_for_asset');
      if (hasAttribution && hasLicenseUrl && thirdPartyRightsCleared && (!isCommercialApp || commercialUseAllowed)) {
        base.allowed = true;
        base.status = 'allowed_cc_by_sa_with_attribution_and_sharealike';
      } else {
        base.status = 'pending_license_compliance_or_rights_review';
      }
      return base;
    }
    base.reasons.push('open_food_facts_image_license_not_explicitly_identified');
    return base;
  }

  if (provider === 'gs1' || provider === 'gs1_argentina') {
    if (writtenPermission && redistributionAllowed && (!isCommercialApp || commercialUseAllowed) && thirdPartyRightsCleared) {
      return {
        ...base,
        allowed: true,
        status: 'allowed_under_documented_gs1_permission',
        thirdPartyRightsReviewRequired: false,
        reasons: [],
      };
    }
    base.reasons.push('ean_gtin_does_not_grant_image_reuse_rights');
    if (!writtenPermission) base.reasons.push('written_gs1_or_rightsholder_permission_missing');
    if (!redistributionAllowed) base.reasons.push('image_redistribution_not_confirmed');
    if (isCommercialApp && !commercialUseAllowed) base.reasons.push('commercial_use_not_confirmed');
    if (!thirdPartyRightsCleared) base.reasons.push('third_party_rights_not_cleared');
    return base;
  }

  if (provider === 'manufacturer' || provider === 'brand_owner' || provider === 'user_contributed') {
    if (writtenPermission && redistributionAllowed && (!isCommercialApp || commercialUseAllowed) && thirdPartyRightsCleared) {
      return {
        ...base,
        allowed: true,
        status: 'allowed_under_documented_permission',
        thirdPartyRightsReviewRequired: false,
        reasons: [],
      };
    }
    base.reasons.push('documented_image_permission_and_reuse_scope_required');
    return base;
  }

  if (provider === 'retailer' || provider === 'supermarket') {
    base.reasons.push('retailer_image_not_reusable_without_explicit_permission');
    if (!writtenPermission) base.reasons.push('written_permission_missing');
    return base;
  }

  base.reasons.push('unknown_image_provider_or_license');
  return base;
}

export function buildProductImageRecord({ ean, image, productId } = {}) {
  const rights = evaluateProductImageRights({ ...image, ean });
  return {
    productId: productId ?? null,
    ean: ean ?? null,
    imageUrl: image?.url ?? null,
    imageProvider: image?.provider ?? null,
    imageLicense: image?.license ?? image?.licenseName ?? null,
    imageAttribution: image?.attribution ?? null,
    imageLicenseUrl: image?.licenseUrl ?? null,
    imageRightsStatus: rights.status,
    imageDisplayAllowed: rights.allowed,
    imageRightsReasons: rights.reasons,
    imageRightsCheckedAt: new Date().toISOString(),
  };
}
