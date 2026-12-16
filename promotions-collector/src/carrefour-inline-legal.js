import { interpretCarrefourLegalDocument } from './legal-terms.js';

const clean = (value) => String(value ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

export function buildInlineLegalDocument({
  id, promotionId, legalText, cardTitle = null, sourceUrl, artifact = null, capturedAt = new Date().toISOString(),
} = {}) {
  const fullText = clean(legalText).replace(/^ver\s+legal\s*/i, '').trim();
  if (!promotionId || fullText.length < 80 ||
      !/promoci[oó]n\s+v[aá]lid[ao]|bases\s+y\s+condiciones|t[eé]rminos\s+y\s+condiciones/i.test(fullText)) return null;
  const record = {
    id: id || `${promotionId}-inline-legal`, promotionId,
    sourceType: 'carrefour_vtex_expanded_card', sourceUrl: sourceUrl ?? null,
    cardTitle: clean(cardTitle) || null, requestedUrl: null, finalUrl: null,
    capturedAt, status: 'captured_inline_text',
    pages: [{ index: 1, url: sourceUrl ?? null, text: fullText, artifact, extractionStatus: 'inline_dom_text_extracted' }],
    fullText, artifact, warnings: [],
  };
  record.interpretation = interpretCarrefourLegalDocument(record);
  record.interpretationStatus = record.interpretation.interpretationStatus;
  return record;
}


// Keep the inline legal payload attached to the card-derived promotion record.
export function preserveInlineLegalCardEvidence(promotion, card = {}) {
  return {
    ...promotion,
    inlineLegalText: clean(card.inlineLegalText) || null,
    inlineLegalTitle: clean(card.inlineLegalTitle) || null,
    inlineLegalCardKey: clean(card.inlineLegalCardKey) || null,
  };
}
