import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { interpretPromotionText } from '../src/promotion-interpreter.js';

test('recognizes equivalent two-for-one wording and spacing variants', () => {
  const variants = ['2x1', '2 x 1', '2 por 1', 'dos por uno', 'Llevá 2 y pagá 1'];
  for (const phrase of variants) {
    const candidates = interpretPromotionText(phrase);
    assert.ok(candidates.some((item) => item.mechanic === 'two_for_one'), phrase);
  }
});

test('recognizes equivalent three-for-two wording and spacing variants', () => {
  const variants = ['3x2', '3 x 2', '3 por 2', 'tres por dos', 'Llevá 3 y pagá 2'];
  for (const phrase of variants) {
    const candidates = interpretPromotionText(phrase);
    assert.ok(candidates.some((item) => item.mechanic === 'three_for_two'), phrase);
  }
});

test('retains exact extracted source excerpt and a verifiable source-text hash', () => {
  const original = '  2  por  1; válido los jueves.\nNo acumulable. ';
  const candidate = interpretPromotionText(original).find((item) => item.mechanic === 'two_for_one');
  assert.ok(candidate);
  assert.equal(candidate.sourceTextOriginalExcerpt, original.slice(0, 700));
  assert.equal(candidate.sourceTextSha256, createHash('sha256').update(original, 'utf8').digest('hex'));
  assert.equal(candidate.calculatorEligible, false);
});
