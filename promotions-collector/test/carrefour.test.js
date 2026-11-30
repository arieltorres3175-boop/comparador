import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVisiblePromotionText, validateCarrefourPromotionsUrl } from '../src/carrefour.js';

test('extracts 3x2 mechanic and cleans pack exclusion punctuation', () => {
  const result = parseVisiblePromotionText('LLEVANDO 3 PRODUCTOS 3x2 PAGÁS 2 Ropa interior y Medias (No incluye Packs)');
  assert.equal(result.mechanic, '3x2');
  assert.deepEqual(result.exclusions, ['Packs']);
  assert.deepEqual(result.explicitPercentages, []);
  assert.equal(result.visibleDateText, null);
});

test('extracts explicit percentage and visible date range', () => {
  const result = parseVisiblePromotionText('Del 25 de noviembre al 1 de diciembre del 2026 35% en la unidad');
  assert.deepEqual(result.explicitPercentages, [0.35]);
  assert.match(result.visibleDateText, /25 de noviembre al 1 de diciembre/i);
});

test('recognizes second-unit language but does not assume the discount value', () => {
  const result = parseVisiblePromotionText('70% de descuento en la segunda unidad');
  assert.equal(result.secondUnitDiscount, true);
  assert.deepEqual(result.explicitPercentages, [0.7]);
  assert.equal(result.mechanic, null);
});

test('keeps multiple exclusions as separate visible phrases', () => {
  const result = parseVisiblePromotionText('2x1 en productos seleccionados. No incluye Packs. No incluye leches infantiles');
  assert.deepEqual(result.exclusions, ['Packs', 'leches infantiles']);
});

test('normalizes empty text safely', () => {
  const result = parseVisiblePromotionText('');
  assert.equal(result.mechanic, null);
  assert.deepEqual(result.explicitPercentages, []);
  assert.deepEqual(result.exclusions, []);
});


test('allows only HTTPS Carrefour Argentina promotion URLs', () => {
  assert.equal(
    validateCarrefourPromotionsUrl('https://www.carrefour.com.ar/promociones'),
    'https://www.carrefour.com.ar/promociones',
  );
  assert.equal(
    validateCarrefourPromotionsUrl('https://carrefour.com.ar/promociones'),
    'https://carrefour.com.ar/promociones',
  );
  for (const url of [
    'http://www.carrefour.com.ar/promociones',
    'https://carrefour.com.ar.evil.example/promociones',
    'https://evil.example/?next=carrefour.com.ar',
    'http://127.0.0.1:8787/admin',
    'file:///etc/passwd',
    'https://user:pass@www.carrefour.com.ar/promociones',
  ]) {
    assert.throws(() => validateCarrefourPromotionsUrl(url));
  }
});
