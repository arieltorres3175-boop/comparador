import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { OFFICIAL_PROMOTION_SOURCES, weeklyRefreshPlan } from '../src/source-registry.js';

const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

test('legacy collect:legal entrypoint invokes the real multi-source collector', () => {
  assert.equal(packageJson.scripts['collect:legal'], 'node src/collect-official-sources.js');
  assert.equal(packageJson.scripts['collect:official-sources'], 'node src/collect-official-sources.js');
  assert.equal(packageJson.scripts['collect:all'], 'node src/collect-official-sources.js');
});

test('multi-source collector registry has unique IDs and only HTTPS official source URLs', () => {
  const ids = OFFICIAL_PROMOTION_SOURCES.map((source) => source.id);
  assert.ok(ids.length > 0);
  assert.equal(new Set(ids).size, ids.length, 'source IDs must be unique');
  for (const source of OFFICIAL_PROMOTION_SOURCES) {
    assert.ok(source.id && source.owner && source.authority, JSON.stringify(source));
    assert.equal(new URL(source.url).protocol, 'https:');
    assert.ok(['retailer', 'payment_provider', 'bank'].includes(source.authority));
  }
  assert.deepEqual(
    weeklyRefreshPlan().map((source) => source.id).sort(),
    [...ids].sort(),
    'the refresh plan must not silently omit registered official sources',
  );
});

test('every selected source can be reported independently; no source is implicitly calculator eligible', () => {
  for (const source of weeklyRefreshPlan()) {
    assert.equal(source.activationPolicy, 'blocked_until_complete_legal_verified', source.id);
  }
});
