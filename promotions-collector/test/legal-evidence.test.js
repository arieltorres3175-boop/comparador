import test from 'node:test';
import assert from 'node:assert/strict';
import { associateCarrefourLegalEvidence } from '../src/legal-evidence.js';

const banner = (legalUrl = 'https://www.carrefour.com.ar/legales/promo?id=7') => ({ id: 'banner-1', legalUrl });
const legal = (href = 'https://www.carrefour.com.ar/legales/promo?id=7', legalText = 'Bases y condiciones. '.repeat(5)) => ({
  href, trigger: 'Ver legales', legalText,
});

test('links only an exact official legal URL captured from the banner', () => {
  const [result] = associateCarrefourLegalEvidence([banner()], [legal()]);
  assert.equal(result.legalAssociation.status, 'linked_not_verified');
  assert.equal(result.legalAssociation.verificationRequired, true);
});

test('normalizes tracking query and fragment without changing the legal path', () => {
  const [result] = associateCarrefourLegalEvidence(
    [banner('https://www.carrefour.com.ar/legales/promo?id=7&utm_source=home#condiciones')],
    [legal()],
  );
  assert.equal(result.legalAssociation.status, 'linked_not_verified');
});

test('does not link a declared URL when no matching legal block was captured', () => {
  const [result] = associateCarrefourLegalEvidence([banner()], [legal('https://www.carrefour.com.ar/legales/otra')]);
  assert.equal(result.legalAssociation.status, 'declared_link_not_captured');
});

test('keeps separate evidence blocks with the same URL ambiguous', () => {
  const [result] = associateCarrefourLegalEvidence([banner()], [legal(), legal()]);
  assert.equal(result.legalAssociation.status, 'ambiguous_multiple_evidence_blocks');
});

test('keeps a located legal with no extracted text and requests full capture', () => {
  const [result] = associateCarrefourLegalEvidence([banner()], [legal(undefined, '')]);
  assert.equal(result.legalAssociation.status, 'legal_document_located_full_capture_required');
  assert.equal(result.legalAssociation.nextStep, 'fetch_all_pages_and_extract_complete_document');
  assert.equal(result.legalAssociation.verificationRequired, true);
});

test('rejects non-Carrefour, HTTP and credential-bearing legal links', () => {
  for (const url of [
    'http://www.carrefour.com.ar/legal',
    'https://carrefour.com.ar.evil.example/legal',
    'https://evil.carrefour.com.ar/legal',
    'https://user:pass@www.carrefour.com.ar/legal',
  ]) {
    const [result] = associateCarrefourLegalEvidence([banner(url)], [legal(url)]);
    assert.equal(result.legalAssociation.status, 'missing_or_untrusted_link');
  }
});

test('missing link remains unassociated and cannot become a discount', () => {
  const [result] = associateCarrefourLegalEvidence([{ id: 'banner-2' }], [legal()]);
  assert.equal(result.legalAssociation.status, 'missing_or_untrusted_link');
  assert.equal(result.verificationStatus, undefined);
  assert.equal(result.discount, undefined);
});
