import test from 'node:test';
import assert from 'node:assert/strict';
import { OFFICIAL_PROMOTION_SOURCES, weeklyRefreshPlan } from '../src/source-registry.js';

test('registers Coto daily promotion calendar as an official retailer source', () => {
  const source = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-retailer-promotions');
  assert.ok(source);
  assert.equal(source.url, 'https://www.coto.com.ar/sitios/c2');
  assert.equal(source.authority, 'retailer');
  assert.equal(source.cadenceDays, 1);
  assert.ok(weeklyRefreshPlan().some(item => item.id === source.id));
});


test('registers official Naranja X supermarket and plan-tier promotion sources', () => {
  const ids = OFFICIAL_PROMOTION_SOURCES.map(item => item.id);
  assert.ok(ids.includes('naranja-x-promotions-amba'));
  assert.ok(ids.includes('naranja-x-plan-turbo'));
  assert.ok(ids.includes('naranja-x-plan-epico'));
  assert.ok(weeklyRefreshPlan().some(item => item.owner === 'Naranja X'));
});
