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

test('procesa un extracto de folleto oficial con EAN y código interno publicados juntos', () => {
  const result = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl: 'https://www.maxiconsumo.com/media/pdf_files/r/e/revista_n_977_15-12-2025_final_6.pdf',
    publishedAt: '2025-12-15',
    text: `
### 1. SENSODYNE BLANQUEADOR EXTRA FRESH x 90g
- EAN: 7896015520045
- Cod. Interno: 20065
`,
  });
  assert.equal(result.mappings.length, 1);
  assert.equal(result.mappings[0].internalCode, '20065');
  assert.equal(result.mappings[0].ean, '7896015520045');
  assert.equal(result.mappings[0].calculatorEligible, false);
  assert.match(result.mappings[0].evidence[0].productHeading, /SENSODYNE BLANQUEADOR EXTRA FRESH/i);
});

test('no asigna el EAN histórico de otro SKU al producto vivo de leche SKU 25366', () => {
  const parsed = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl,
    text: `
### LECHE PRIMERA MARCA UAT
- Cod. Interno: 26390-25368-27138-27139
`,
  });
  assert.equal(parsed.mappings.length, 0);
});


test('lee texto plano pdftotext sin encabezados Markdown y asocia EAN con código cercano', () => {
  const result = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl,
    publishedAt: '2025-12-15',
    text: [
      'SENSODYNE BLANQUEADOR EXTRA FRESH 90G',
      'EAN: 7896015520045',
      'Cod. Interno: 20065',
      'SENSODYNE MULTIPROTECCION 90G',
      'EAN 7896009419294',
      'Cod. Interno 14468',
    ].join('\n'),
  });
  assert.equal(result.mappings.length, 2);
  assert.deepEqual(result.mappings.map((item) => [item.internalCode, item.ean]), [
    ['20065', '7896015520045'],
    ['14468', '7896009419294'],
  ]);
});

test('no fuerza una asociación si dos códigos están a igual distancia del EAN', () => {
  const result = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl,
    text: [
      'PRODUCTO SENSODYNE 90G',
      'Cod. Interno 20065',
      'EAN 7896015520045',
      'Cod. Interno 14468',
    ].join('\n'),
  });
  assert.equal(result.mappings.length, 2);
  assert.ok(result.mappings.every((item) => item.ean === null));
});

test('no relaciona el EAN de un producto con el código del siguiente producto', () => {
  const result = parseMaxiconsumoOfficialPdfEanEvidence({
    sourceUrl,
    text: [
      'SENSODYNE BLANQUEADOR EXTRA FRESH 90G',
      'EAN 7896015520045',
      'LECHE ARMONIA UAT 1L',
      'Cod. Interno 27139',
    ].join('\n'),
  });
  assert.equal(result.mappings.length, 0);
});
