import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMaxiconsumoOfficialPdfEanEvidence,
  matchMaxiconsumoEanEvidenceToLiveProduct,
} from '../src/maxiconsumo-ean-evidence.js';

const sourceUrl = 'https://www.maxiconsumo.com/media/pdf_files/r/e/revista-oficial.pdf';

test('extrae EAN válido y código interno solo del mismo bloque oficial', () => {
  const result = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl,
    publishedAt: '2025-12-15',
    text: `
# Producto Sensodyne
- EAN: 7896015520045
- Cod. Interno: 20065
- Presentación: 90 g
`,
  });
  assert.equal(result.summary.uniqueEanCandidates, 1);
  assert.equal(result.mappings[0].internalCode, '20065');
  assert.equal(result.mappings[0].ean, '7896015520045');
  assert.equal(result.mappings[0].calculatorEligible, false);
  assert.equal(result.calculatorEligible, false);
});

test('no confunde códigos internos con EAN y rechaza dígito verificador inválido', () => {
  const result = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl,
    text: `
# Producto A
- EAN: 7896015520046
- Cod. Interno: 20065
`,
  });
  assert.equal(result.mappings.length, 0);
});

test('no asocia un EAN de un bloque a un código de otro bloque', () => {
  const result = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl,
    text: `
# Producto A
- EAN: 7896015520045
# Producto B
- Cod. Interno: 20065
`,
  });
  assert.equal(result.mappings.length, 0);
});

test('marca como ambiguo un código interno repetido con EAN distintos', () => {
  const result = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl,
    text: `
# Producto A
- EAN: 7896015520045
- Cod. Interno: 20065
# Producto B
- EAN: 7896009499128
- Cod. Interno: 20065
`,
  });
  assert.equal(result.mappings.length, 1);
  assert.equal(result.mappings[0].ean, null);
  assert.equal(result.mappings[0].evidenceStatus, 'ambiguous_code_mapping');
});

test('solo permite PDFs del dominio oficial Maxiconsumo', () => {
  assert.throws(() => parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl: 'https://example.com/catalog.pdf',
    text: '# Producto\nEAN: 7896015520045\nCod. Interno: 20065',
  }));
});

test('la coincidencia viva exige mismo código y nombre exacto, y sigue sin habilitar cálculo', () => {
  const parsed = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl,
    text: `
# SENSODYNE BLANQUEADOR EXTRA FRESH X 90G
- EAN: 7896015520045
- Cod. Interno: 20065
`,
  });
  const mapping = parsed.mappings[0];
  const matched = matchMaxiconsumoEanEvidenceToLiveProduct({
    liveSku: '20065',
    liveName: 'SENSODYNE BLANQUEADOR EXTRA FRESH X 90G',
    evidenceMapping: mapping,
  });
  assert.equal(matched.matched, true);
  assert.equal(matched.ean, '7896015520045');
  assert.equal(matched.calculatorEligible, false);
  const mismatch = matchMaxiconsumoEanEvidenceToLiveProduct({
    liveSku: '20065',
    liveName: 'SENSODYNE ORIGINAL X 90G',
    evidenceMapping: mapping,
  });
  assert.equal(mismatch.matched, false);
});
