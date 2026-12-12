import test from 'node:test';
import assert from 'node:assert/strict';
import { matchPromotionEvidence } from '../src/promotion-evidence-matcher.js';

const promotion = {
  id: 'promo-1', retailer: 'Carrefour', mechanic: 'percentage_discount', value: 15,
  weekdays: [4], paymentKeywords: ['mercado pago'], validFrom: '2026-12-01',
  validThrough: '2026-12-31', minimumPurchaseArs: null, minimumPurchaseStatus: 'none',
  capStatus: 'unlimited', capArs: null, benefitType: 'instant_discount',
  channel: 'in_store', stackingPolicy: 'accumulative',
  sourceUrl: 'https://www.carrefour.com.ar/ofertas/jueves',
  evidencePart: 'image_ocr:flyer-01.jpg',
};

const legalCandidate = {
  retailer: 'Carrefour', mechanic: 'percentage_discount', value: 15,
  weekdays: [4], paymentKeywords: ['Mercado Pago'], validFrom: '2026-12-01',
  validThrough: '2026-12-31', minimumPurchaseArs: null, minimumPurchaseStatus: 'none',
  capStatus: 'unlimited', capArs: null, benefitType: 'instant_discount',
  channel: 'in_store', stackingPolicy: 'accumulative',
};

const legalDocument = {
  linkLabel: 'Bases y condiciones - promoción jueves',
  requestedUrl: 'https://www.carrefour.com.ar/legales/jueves.pdf',
  finalUrl: 'https://www.carrefour.com.ar/legales/jueves.pdf',
  sha256: 'a'.repeat(64), snapshotPath: 'carrefour-legal.pdf',
  documentType: 'pdf', retailer: 'Carrefour',
};

test('links a unique exact structured legal match but keeps it pending review', () => {
  const result = matchPromotionEvidence({
    promotion,
    sourceDocument: { finalUrl: promotion.sourceUrl, sha256: 'b'.repeat(64) },
    legalCandidatesByDocument: [{ document: legalDocument, candidate: legalCandidate }],
  });
  assert.equal(result.legalLinkStatus, 'unique_structured_match_pending_legal_review');
  assert.equal(result.legalDocument.finalUrl, legalDocument.finalUrl);
  assert.equal(result.calculatorEligible, false);
  assert.equal(result.missingFields.length, 0);
});

test('same retailer or same source alone never links an unrelated legal document', () => {
  const result = matchPromotionEvidence({
    promotion,
    sourceDocument: { finalUrl: promotion.sourceUrl, owner: 'Carrefour' },
    legalCandidatesByDocument: [{ document: legalDocument, candidate: {
      ...legalCandidate, value: 20, paymentKeywords: ['Visa'],
    } }],
  });
  assert.equal(result.legalLinkStatus, 'legal_evidence_conflict');
  assert.equal(result.legalDocument, null);
  assert.equal(result.calculatorEligible, false);
});

test('an explicit legal URL is linked but contradictions remain blocking', () => {
  const result = matchPromotionEvidence({
    promotion: { ...promotion, legalDocumentUrl: legalDocument.finalUrl },
    legalCandidatesByDocument: [{ document: legalDocument, candidate: {
      ...legalCandidate, value: 10,
    } }],
  });
  assert.equal(result.legalLinkStatus, 'directly_referenced_but_conflicting');
  assert.deepEqual(result.conflictingFields, ['discount_value']);
  assert.equal(result.calculatorEligible, false);
});

test('ambiguous duplicate legal matches are not selected', () => {
  const secondDoc = { ...legalDocument, finalUrl: 'https://www.carrefour.com.ar/legales/jueves-v2.pdf' };
  const result = matchPromotionEvidence({
    promotion,
    legalCandidatesByDocument: [
      { document: legalDocument, candidate: legalCandidate },
      { document: secondDoc, candidate: legalCandidate },
    ],
  });
  assert.equal(result.legalLinkStatus, 'ambiguous_multiple_legal_matches');
  assert.equal(result.legalDocument, null);
});

test('a per-customer cap is retained separately from an offer-wide cap', () => {
  const result = matchPromotionEvidence({
    promotion,
    legalCandidatesByDocument: [{
      document: legalDocument,
      candidate: { ...legalCandidate, capStatus: 'amount', capArs: 20000, capScope: 'per_customer' },
    }],
  });
  assert.equal(result.legalLinkStatus, 'unique_structured_match_pending_legal_review');
  assert.deepEqual(result.customerScopedCap, { status: 'amount', amount: 20000, scope: 'per_customer' });
  assert.equal(result.missingFields.includes('promotion_cap'), false);
});

test('image OCR links the captured source asset but never marks it for app display', () => {
  const result = matchPromotionEvidence({
    promotion,
    sourceDocument: {
      finalUrl: promotion.sourceUrl,
      imageEvidence: [{ snapshotPath: 'flyer-01.jpg', sha256: 'c'.repeat(64) }],
    },
  });
  assert.equal(result.flyerImageEvidence.snapshotPath, 'flyer-01.jpg');
  assert.equal(result.flyerImageEvidence.usage, 'source_evidence_only_not_for_app_display');
  assert.equal(result.samePageImagesArePromotionSpecific, true);
});

test('a PDF flyer without legal terms is not treated as a legal document', () => {
  const result = matchPromotionEvidence({
    promotion,
    legalCandidatesByDocument: [{
      document: {
        finalUrl: 'https://www.carrefour.com.ar/folleto-semanal.pdf',
        documentType: 'pdf',
        linkLabel: 'Folleto semanal',
        title: 'Ofertas de la semana',
        retailer: 'Carrefour',
      },
      candidate: legalCandidate,
    }],
  });
  assert.equal(result.legalLinkStatus, 'missing_legal_evidence');
  assert.equal(result.legalDocument, null);
});
