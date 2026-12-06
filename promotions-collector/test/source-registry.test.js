import test from 'node:test';
import assert from 'node:assert/strict';
import { OFFICIAL_PROMOTION_SOURCES, weeklyRefreshPlan } from '../src/source-registry.js';

test('registers Coto daily promotion calendar as an official retailer source', () => {
  const source = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-retailer-promotions');
  assert.ok(source);
  assert.equal(source.url, 'https://www.coto.com.ar/');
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

test('registers retailer-specific promotion and financing navigation journeys', () => {
  const byId = new Map(OFFICIAL_PROMOTION_SOURCES.map(source => [source.id, source]));
  for (const id of [
    'jumbo-payment-promotion-hub',
    'disco-payment-promotion-hub',
    'vea-payment-promotion-hub',
    'cooperativa-obrera-bank-and-installment-promotions',
  ]) {
    assert.ok(byId.has(id), id);
    assert.equal(byId.get(id).authority, 'retailer');
  }
  for (const id of ['jumbo-payment-promotion-hub', 'disco-payment-promotion-hub', 'vea-payment-promotion-hub']) {
    assert.deepEqual(byId.get(id).navigationProfile.tabLabels,
      ['Por día', 'Por banco', 'Cenco Pay', 'Planes de Financiación']);
    assert.equal(byId.get(id).cadenceDays, 1);
  }
  assert.ok(byId.get('changomas-online-promotions').navigationProfile.legalActionLabels.includes('Detalles de la promoción'));
  assert.ok(byId.get('la-anonima-promotions').navigationProfile.tabLabels.includes('Con tu Banco'));
  assert.ok(weeklyRefreshPlan().some(source => source.id === 'makro-banking-benefits'));
});

test('registers Carrefour banking promotions by store format and weekday plus MaxiConsumo official offers', () => {
  const byId = new Map(OFFICIAL_PROMOTION_SOURCES.map(source => [source.id, source]));
  for (const format of ['hyper', 'market', 'express', 'maxi']) {
    const source = byId.get(format === 'hyper'
      ? 'carrefour-banking-discounts-directory'
      : 'carrefour-banking-discounts-' + format);
    assert.ok(source, 'Carrefour format ' + format);
    assert.ok(source.url.includes('formato=' + format));
    assert.deepEqual(source.navigationProfile.weekdayLabels,
      ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']);
    assert.ok(source.navigationProfile.legalActionLabels.includes('Ver legales'));
    assert.equal(source.cadenceDays, 1);
  }
  const maxi = byId.get('maxiconsumo-official-offers');
  assert.ok(maxi);
  assert.equal(maxi.url, 'https://www.maxiconsumo.com/ofertas');
  assert.equal(maxi.authority, 'retailer');
  assert.ok(weeklyRefreshPlan().some(source => source.id === maxi.id));
});

test('registers Coto full legal catalogue with iframe wait and TCI as a separate official source', () => {
  const source = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-retailer-legal');
  const tci = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-tci-legal');
  assert.ok(source);
  assert.equal(source.url, 'https://www.coto.com.ar/legales/');
  assert.equal(source.navigationProfile.allLegalButtonPattern, '^Todos(?:\\s*\\(\\d+\\))?$');
  assert.equal(source.navigationProfile.waitForSelector, '#dynamic-content .legal-card');
  assert.equal(source.navigationProfile.legalCardSelector, '#dynamic-content .legal-card');
  assert.equal(source.navigationProfile.selectAllLegalOptions, true);
  assert.ok(source.navigationProfile.legalListScrollSteps >= 1);
  assert.ok(tci);
  assert.equal(tci.url, 'https://www.tarjetatci.com.ar/legales.html');
});
