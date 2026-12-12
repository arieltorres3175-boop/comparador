const normalize = (value) => String(value ?? '').normalize('NFD')
  .replace(/[\\u0300-\\u036f]/g, '').toLocaleLowerCase('es-AR').replace(/\\s+/g, ' ').trim();

const sortedUnique = (values) => [...new Set((Array.isArray(values) ? values : [])
  .map((value) => normalize(value)).filter(Boolean))].sort();

function sameKnownNumber(left, right) {
  return Number.isFinite(left) && Number.isFinite(right) && Number(left) === Number(right);
}

function compareKnownField(name, promotionValue, legalValue, conflicts, missing) {
  const hasPromotion = promotionValue !== null && promotionValue !== undefined && promotionValue !== '';
  const hasLegal = legalValue !== null && legalValue !== undefined && legalValue !== '';
  if (!hasPromotion || !hasLegal) {
    missing.push(name);
    return;
  }
  const equal = typeof promotionValue === 'number' || typeof legalValue === 'number'
    ? sameKnownNumber(promotionValue, legalValue)
    : normalize(promotionValue) === normalize(legalValue);
  if (!equal) conflicts.push(name);
}

function comparePromotionToLegal(promotion, legal) {
  const conflicts = [];
  const missing = [];
  compareKnownField('retailer', promotion.retailer, legal.retailer, conflicts, missing);
  compareKnownField('mechanic', promotion.mechanic, legal.mechanic, conflicts, missing);
  compareKnownField('discount_value', promotion.value, legal.value, conflicts, missing);

  const promotionDays = sortedUnique(promotion.weekdays);
  const legalDays = sortedUnique(legal.weekdays);
  if (!promotionDays.length || !legalDays.length) missing.push('weekdays');
  else if (promotionDays.join('|') !== legalDays.join('|')) conflicts.push('weekdays');

  const promotionPayments = sortedUnique(promotion.paymentKeywords);
  const legalPayments = sortedUnique(legal.paymentKeywords);
  if (!promotionPayments.length || !legalPayments.length) missing.push('payment_instrument');
  else if (!promotionPayments.some((item) => legalPayments.includes(item))) conflicts.push('payment_instrument');

  if (!promotion.validFrom || !promotion.validThrough || !legal.validFrom || !legal.validThrough) {
    missing.push('validity_dates');
  } else if (promotion.validFrom !== legal.validFrom || promotion.validThrough !== legal.validThrough) {
    conflicts.push('validity_dates');
  }

  const promotionMinimum = promotion.minimumPurchaseArs;
  const legalMinimum = legal.minimumPurchaseArs;
  if (promotionMinimum === null || promotionMinimum === undefined || legalMinimum === null || legalMinimum === undefined) {
    if (promotion.minimumPurchaseStatus !== 'none' || legal.minimumPurchaseStatus !== 'none') missing.push('minimum_purchase');
  } else if (!sameKnownNumber(promotionMinimum, legalMinimum)) conflicts.push('minimum_purchase');

  // A per-customer/account limit is not the same thing as an offer-wide cap.
  const legalCapIsCustomerScoped = ['per_customer', 'customer_account', 'account'].includes(normalize(legal.capScope));
  if (legalCapIsCustomerScoped) {
    // Preserve the customer-specific limit as a separate fact; do not compare it as an offer-wide cap.
  } else if (!promotion.capStatus || !legal.capStatus || promotion.capStatus === 'unknown' || legal.capStatus === 'unknown') {
    missing.push('promotion_cap');
  } else if (promotion.capStatus !== legal.capStatus ||
    (promotion.capStatus === 'amount' && !sameKnownNumber(promotion.capArs, legal.capArs))) {
    conflicts.push('promotion_cap');
  }

  compareKnownField('benefit_type', promotion.benefitType, legal.benefitType, conflicts, missing);
  compareKnownField('channel', promotion.channel, legal.channel, conflicts, missing);
  compareKnownField('stacking_policy', promotion.stackingPolicy, legal.stackingPolicy, conflicts, missing);

  return {
    conflicts: [...new Set(conflicts)],
    missing: [...new Set(missing)],
    customerScopedCap: legalCapIsCustomerScoped ? {
      status: legal.capStatus ?? 'unknown',
      amount: legal.capArs ?? null,
      scope: legal.capScope,
    } : null,
  };
}

function isLegalDocument(doc = {}) {
  const text = normalize([
    doc.linkLabel, doc.requestedUrl, doc.finalUrl, doc.documentType,
    doc.title, doc.textContent, doc.extractedText,
  ].join(' '));
  return /legal|legales|bases y condiciones|terminos|condiciones|reglamento/.test(text)
    || doc.documentType === 'pdf';
}

function explicitDocumentReference(promotion, doc) {
  const urls = [
    promotion.legalDocumentUrl, promotion.legalUrl, promotion.legalReferenceUrl,
  ].filter(Boolean).map((value) => {
    try { return new URL(value).href.replace(/#.*$/, '').replace(/\\/$/, ''); } catch { return String(value); }
  });
  let finalUrl = '';
  try { finalUrl = new URL(doc.finalUrl ?? doc.url).href.replace(/#.*$/, '').replace(/\\/$/, ''); } catch {}
  return Boolean(finalUrl && urls.includes(finalUrl));
}

function sameRetailer(left, right) {
  return normalize(left) !== '' && normalize(left) === normalize(right);
}

/**
 * Link one brochure/page candidate to a captured official legal document.
 *
 * A same-retailer or same-domain relationship is never sufficient. An exact
 * URL reference establishes document linkage, but never legal approval.
 */
export function matchPromotionEvidence({
  promotion = {},
  sourceDocument = null,
  legalDocuments = [],
  legalCandidatesByDocument = [],
} = {}) {
  const sourceUrl = promotion.sourceUrl ?? promotion.evidence?.finalUrl ?? sourceDocument?.finalUrl ?? null;
  const sourceHash = promotion.evidence?.sha256 ?? sourceDocument?.sha256 ?? null;
  const sourceEvidence = sourceDocument ? {
    requestedUrl: sourceDocument.requestedUrl ?? null,
    finalUrl: sourceDocument.finalUrl ?? sourceUrl,
    sha256: sourceDocument.sha256 ?? sourceHash,
    snapshotPath: sourceDocument.snapshotPath ?? null,
    documentType: sourceDocument.documentType ?? null,
    captureQuality: sourceDocument.captureQuality ?? 'unknown',
  } : {
    requestedUrl: promotion.evidence?.requestedUrl ?? null,
    finalUrl: sourceUrl,
    sha256: sourceHash,
    snapshotPath: promotion.evidence?.snapshotPath ?? null,
    documentType: null,
    captureQuality: 'unknown',
  };

  const imageEvidence = Array.isArray(sourceDocument?.imageEvidence) ? sourceDocument.imageEvidence : [];
  const evidencePart = String(promotion.evidencePart ?? promotion.evidence?.evidencePart ?? '');
  const imageSource = evidencePart.startsWith('image_ocr:')
    ? imageEvidence.find((image) => image.snapshotPath === evidencePart.slice('image_ocr:'.length)) ?? null
    : null;

  const evaluated = [];
  for (const entry of legalCandidatesByDocument) {
    const doc = entry.document ?? {};
    const legalCandidate = entry.candidate ?? entry;
    if (!isLegalDocument(doc)) continue;
    if (!sameRetailer(promotion.retailer, legalCandidate.retailer ?? doc.retailer ?? doc.owner)) continue;
    const comparison = comparePromotionToLegal(promotion, legalCandidate);
    const directReference = explicitDocumentReference(promotion, doc);
    const coreFieldsPresent = !comparison.missing.includes('retailer')
      && !comparison.missing.includes('mechanic')
      && !comparison.missing.includes('discount_value')
      && !comparison.missing.includes('payment_instrument')
      && !comparison.missing.includes('validity_dates');
    evaluated.push({
      document: {
        requestedUrl: doc.requestedUrl ?? null,
        finalUrl: doc.finalUrl ?? doc.url ?? null,
        sha256: doc.sha256 ?? null,
        snapshotPath: doc.snapshotPath ?? null,
        documentType: doc.documentType ?? null,
      },
      directReference,
      comparison,
      coreFieldsPresent,
      exactStructuredMatch: comparison.conflicts.length === 0 && comparison.missing.length === 0,
    });
  }

  const conflictMatches = evaluated.filter((item) => item.comparison.conflicts.length > 0);
  const cleanMatches = evaluated.filter((item) => item.comparison.conflicts.length === 0 && item.coreFieldsPresent);
  const exactMatches = cleanMatches.filter((item) => item.exactStructuredMatch);
  const directMatches = evaluated.filter((item) => item.directReference);
  let legalLinkStatus = 'missing_legal_evidence';
  let selectedLegalDocument = null;
  let blockingReasons = [];

  if (directMatches.length === 1) {
    selectedLegalDocument = directMatches[0];
    legalLinkStatus = selectedLegalDocument.comparison.conflicts.length
      ? 'directly_referenced_but_conflicting'
      : 'directly_referenced_pending_legal_review';
  } else if (directMatches.length > 1) {
    legalLinkStatus = 'ambiguous_multiple_direct_references';
    blockingReasons.push('multiple_legal_documents_explicitly_referenced');
  } else if (exactMatches.length === 1) {
    selectedLegalDocument = exactMatches[0];
    legalLinkStatus = 'unique_structured_match_pending_legal_review';
  } else if (exactMatches.length > 1 || cleanMatches.length > 1) {
    legalLinkStatus = 'ambiguous_multiple_legal_matches';
    blockingReasons.push('more_than_one_legal_document_matches_candidate');
  } else if (conflictMatches.length) {
    legalLinkStatus = 'legal_evidence_conflict';
    blockingReasons.push('captured_legal_text_conflicts_with_promotion_candidate');
  } else {
    blockingReasons.push('no_unique_official_legal_document_could_be_linked');
  }

  if (selectedLegalDocument?.comparison.conflicts.length) {
    blockingReasons.push(...selectedLegalDocument.comparison.conflicts.map((field) => 'legal_conflict:' + field));
  }
  if (selectedLegalDocument?.comparison.missing.length) {
    blockingReasons.push(...selectedLegalDocument.comparison.missing.map((field) => 'legal_field_not_captured:' + field));
  }

  return {
    promotionId: promotion.id ?? null,
    retailer: promotion.retailer ?? null,
    sourceEvidence,
    legalLinkStatus,
    legalDocument: selectedLegalDocument?.document ?? null,
    matchedFields: selectedLegalDocument
      ? ['retailer', 'mechanic', 'discount_value', 'weekdays', 'payment_instrument', 'validity_dates']
        .filter((field) => !selectedLegalDocument.comparison.missing.includes(field)
          && !selectedLegalDocument.comparison.conflicts.includes(field))
      : [],
    conflictingFields: selectedLegalDocument?.comparison.conflicts ?? [],
    missingFields: selectedLegalDocument?.comparison.missing ?? [],
    customerScopedCap: selectedLegalDocument?.comparison.customerScopedCap ?? null,
    flyerImageEvidence: imageSource ? {
      snapshotPath: imageSource.snapshotPath ?? null,
      sha256: imageSource.sha256 ?? null,
      usage: 'source_evidence_only_not_for_app_display',
    } : null,
    samePageImageCount: imageEvidence.length,
    samePageImagesArePromotionSpecific: Boolean(imageSource),
    calculatorEligible: false,
    blockingReasons: [...new Set(blockingReasons)],
  };
}
