import test from 'node:test';
import assert from 'node:assert/strict';
import { splitCotoLegalEntries, interpretCotoLegalDocument } from '../src/interpret-coto-legal.js';

const footer = 'COTO C.I.C.S.A. - CUIT 30-54808315-6 - PAYSANDÚ 1842 - C1416CDP - CAPITAL FEDERAL.';

test('splits Coto legal entries using the retailer legal footer, not arbitrary percentage matches', () => {
  const text = 'PRODUCTOS EXCLUIDOS: condiciones generales. '
    + 'BANCO A LUNES 15% de descuento. ' + footer
    + ' BANCO B JUEVES 20% de descuento. ' + footer;
  const entries = splitCotoLegalEntries(text);
  assert.equal(entries.length, 2);
  assert.match(entries[0], /BANCO A/);
  assert.match(entries[1], /BANCO B/);
});

test('extracts Coto candidates with source evidence and keeps them blocked from the calculator', () => {
  const first = 'BANCO CIUDAD LUNES PRESENCIAL. DESCUENTO VÁLIDO LOS DÍAS LUNES DESDE EL 01/12/2026 HASTA EL 31/12/2026. '
    + '25% DE DESCUENTO PAGANDO CON QR DE MERCADO PAGO. SIN TOPE DE REINTEGRO. '
    + 'VÁLIDO PARA SUCURSALES COTO DE BUENOS AIRES. NO ACUMULABLE CON OTRAS PROMOCIONES.';
  const second = 'BANCO X JUEVES ONLINE. DESCUENTO VÁLIDO LOS JUEVES DESDE EL 01/12/2026 HASTA EL 31/12/2026. '
    + '15% DE DESCUENTO PAGANDO CON VISA. NO ACUMULABLE CON OTRAS PROMOCIONES.';
  const document = {
    url: 'https://www.coto.com.ar/legales/',
    capturedAt: '2026-12-12T23:57:23.000Z',
    text: 'PRODUCTOS EXCLUIDOS: texto general. ' + first + ' ' + footer + ' ' + second + ' ' + footer,
    quality: { status: 'captured' },
  };
  const result = interpretCotoLegalDocument(document, { sourceId: 'coto-discounts-terms' });
  assert.equal(result.retailer, 'Coto');
  assert.equal(result.legalEntryCount, 2);
  assert.equal(result.candidateCount, 2);
  assert.equal(result.mercadoPagoCandidateCount, 1);
  assert.equal(result.calculatorEligibleCount, 0);
  const mp = result.candidates.find(item => item.paymentKeywords.includes('mercado pago'));
  assert.ok(mp);
  assert.equal(mp.value, 25);
  assert.deepEqual(mp.weekdays, [1]);
  assert.equal(mp.capStatus, 'unlimited');
  assert.equal(mp.stackingPolicy, 'not_accumulative');
  assert.equal(mp.calculatorEligible, false);
  assert.equal(mp.reviewStatus, 'pending_legal_verification');
  assert.match(mp.legalClauseHash, /^[a-f0-9]{64}$/);
  assert.match(mp.legalClauseExcerpt, /QR DE MERCADO PAGO/);
});

test('does not fabricate candidates when the captured legal page has no discount mechanics', () => {
  const result = interpretCotoLegalDocument({
    url: 'https://www.coto.com.ar/legales/',
    text: 'PRODUCTOS EXCLUIDOS: consultar condiciones generales. ' + footer,
    quality: { status: 'captured' },
  });
  assert.equal(result.candidateCount, 0);
  assert.equal(result.calculatorEligibleCount, 0);
});

test('rejects empty legal documents', () => {
  assert.throws(() => interpretCotoLegalDocument({ text: ' ' }), /no contiene texto/);
});
