import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

test('registers Carrefour Hiper banking promotions by weekday and MaxiConsumo official offers', () => {
  const byId = new Map(OFFICIAL_PROMOTION_SOURCES.map(source => [source.id, source]));
  const carrefour = byId.get('carrefour-banking-discounts-directory');
  assert.ok(carrefour);
  assert.equal(carrefour.url, 'https://www.carrefour.com.ar/descuentos-bancarios?formato=hyper');
  assert.ok(carrefour.navigationProfile.legalActionLabels.includes('Ver legales'));
  assert.equal(carrefour.cadenceDays, 1);
  const carrefourEntity = byId.get('carrefour-banking-discounts-entity-directory');
  assert.ok(carrefourEntity);
  assert.equal(carrefourEntity.url, 'https://www.carrefour.com.ar/descuentos-bancarios?filtro=entidad');
  assert.equal(carrefourEntity.authority, 'retailer');
  assert.equal(carrefourEntity.cadenceDays, 1);
  assert.equal(carrefourEntity.navigationProfile.captureAllFilterValues, true);
  assert.ok(weeklyRefreshPlan().some(source => source.id === carrefourEntity.id));
  const maxi = byId.get('maxiconsumo-official-offers');
  assert.ok(maxi);
  assert.equal(maxi.url, 'https://www.maxiconsumo.com/promociones');
  assert.equal(maxi.authority, 'retailer');
  assert.ok(weeklyRefreshPlan().some(source => source.id === maxi.id));
});

test('registers Coto full legal catalogue with iframe wait and TCI as a separate official source', () => {
  const source = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-retailer-legal');
  const tci = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-tci-legal');
  const tciContracts = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-tci-contracts');
  assert.ok(source);
  assert.equal(source.url, 'https://www.coto.com.ar/legales/');
  assert.equal(source.navigationProfile.allLegalButtonPattern, '^Todos(?:\\s*\\(\\d+\\))?$');
  assert.equal(source.navigationProfile.waitForSelector, '#dynamic-content .legal-card');
  assert.equal(source.navigationProfile.legalCardSelector, '#dynamic-content .legal-card');
  assert.equal(source.navigationProfile.selectAllLegalOptions, true);
  assert.ok(source.navigationProfile.legalListScrollSteps >= 1);
  assert.ok(tci);
  assert.equal(tci.url, 'https://www.tarjetatci.com.ar/legales.html');
  assert.ok(tciContracts);
  assert.equal(tciContracts.url, 'https://www.tarjetatci.com.ar/contratos.html');
  assert.equal(tciContracts.authority, 'retailer');
  assert.equal(tciContracts.cadenceDays, 1);
  assert.ok(weeklyRefreshPlan().some(item => item.id === tciContracts.id));

  const discounts = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-discounts-terms');
  assert.ok(discounts);
  assert.equal(discounts.owner, 'Coto');
  assert.equal(discounts.url, 'https://www.coto.com.ar/terminos-descuentos');
  assert.equal(discounts.authority, 'retailer');
  assert.equal(discounts.cadenceDays, 1);
  assert.ok(discounts.navigationProfile.maxLegalActions >= 1);
  assert.ok(weeklyRefreshPlan().some(item => item.id === discounts.id));
});

test('registers Diarco official seven-day promotion and legal source', () => {
  const source = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'diarco-official-promotions');
  assert.ok(source);
  assert.equal(source.owner, 'Diarco');
  assert.equal(source.url, 'https://www.diarco.com.ar/promociones/');
  assert.deepEqual(source.navigationProfile.weekdayLabels,
    ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']);
  assert.ok(source.navigationProfile.legalActionLabels.includes('Legales'));
  assert.equal(source.cadenceDays, 1);
  assert.ok(weeklyRefreshPlan().some(item => item.id === source.id));
});

test('registers official Vital, Atomo and Nini offers and legal sources', () => {
  const byId = new Map(OFFICIAL_PROMOTION_SOURCES.map(item => [item.id, item]));
  for (const id of [
    'vital-official-offers', 'vital-mastercheck-legal',
    'atomo-online-offers', 'atomo-online-terms', 'nini-official-promotions',
  ]) {
    assert.ok(byId.has(id), id);
    assert.ok(weeklyRefreshPlan().some(item => item.id === id));
  }
  assert.equal(byId.get('vital-official-offers').url, 'https://www.vital.com.ar/ofertas/');
  assert.equal(byId.get('atomo-online-terms').url, 'https://atomoconviene.com/atomo-ecommerce/content/3-terminos-y-condiciones');
  assert.deepEqual(byId.get('nini-official-promotions').navigationProfile.weekdayLabels,
    ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']);
});

test('registers official Yaguar and El Nene promotion and legal sources', () => {
  const ids = new Set(OFFICIAL_PROMOTION_SOURCES.map(item => item.id));
  for (const id of [
    'yaguar-special-promotions', 'yaguar-promotion-legal-terms',
    'el-nene-official-catalogue', 'el-nene-official-terms',
  ]) {
    assert.ok(ids.has(id), id);
    assert.ok(weeklyRefreshPlan().some(item => item.id === id));
  }
});

test('registers official Toledo Digital promotions and legal disclosures', () => {
  const source = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'toledo-digital-official-promotions');
  assert.ok(source);
  assert.equal(source.owner, 'Toledo');
  assert.equal(source.url, 'https://www.toledodigital.com.ar/');
  assert.ok(source.navigationProfile.legalActionLabels.includes('Ver legales'));
  assert.ok(weeklyRefreshPlan().some(item => item.id === source.id));
});

test('registers official Hiper Libertad ecommerce promotions source', () => {
  const source = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'libertad-online-official-promotions');
  assert.ok(source);
  assert.equal(source.owner, 'Libertad');
  assert.equal(source.url, 'https://www.hiperlibertad.com.ar/');
  assert.ok(weeklyRefreshPlan().some(item => item.id === source.id));
});


test('official capture workflow batches cover every registered source exactly once', async () => {
  const workflowUrl = new URL('../../.github/workflows/collect-official-promotions.yml', import.meta.url);
  const workflow = await readFile(workflowUrl, 'utf8');
  const lines = workflow.split('\n');
  const batchLine = lines.find(line => line.trim().startsWith('batch:'));
  const sizeLine = lines.find(line => line.includes('SOURCE_BATCH_SIZE:'));
  assert.ok(batchLine, 'workflow must declare its batch matrix');
  assert.ok(sizeLine, 'workflow must declare SOURCE_BATCH_SIZE');

  const batchIndexes = batchLine.slice(batchLine.indexOf('[') + 1, batchLine.lastIndexOf(']'))
    .split(',').map(value => Number(value.trim()));
  const batchSize = Number(sizeLine.slice(sizeLine.indexOf(':') + 1).replaceAll('"', '').trim());
  const sourceCount = weeklyRefreshPlan().length;
  const coveredIndexes = batchIndexes.flatMap(batch =>
    Array.from({ length: batchSize }, (_, offset) => batch * batchSize + offset)
  );

  assert.equal(new Set(batchIndexes).size, batchIndexes.length, 'batch indexes must be unique');
  assert.equal(new Set(coveredIndexes).size, coveredIndexes.length, 'source slots must not overlap');
  assert.ok(coveredIndexes.length >= sourceCount, 'matrix must cover all registered sources');
  assert.deepEqual(
    coveredIndexes.filter(index => index < sourceCount).sort((a, b) => a - b),
    Array.from({ length: sourceCount }, (_, index) => index),
    'every registered source must be assigned to a batch',
  );
});


test('keeps Mercado Pago candidates blocked until an accessible official source and complete legal terms are verified', () => {
  const source = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'mercado-pago-promotions');
  assert.ok(source);
  assert.equal(source.owner, 'Mercado Pago');
  assert.equal(source.authority, 'payment_provider');
  assert.equal(source.url, 'https://promociones.mercadopago.com.ar/');
  assert.equal(source.cadenceDays, 1);
  assert.deepEqual(source.navigationProfile.tabLabels, ['Supermercado']);
  assert.ok(source.navigationProfile.legalActionLabels.includes('Ver legales'));
  assert.equal(source.navigationProfile.maxLegalActions, 200);
  const plan = weeklyRefreshPlan().find(item => item.id === source.id);
  assert.ok(plan);
  assert.equal(plan.activationPolicy, 'blocked_until_complete_legal_verified');
});


test('dedicated Mercado Pago workflow captures the provider portal and official retailer/bank fallback sources', async () => {
  const workflowUrl = new URL('../../.github/workflows/mercado-pago-coverage.yml', import.meta.url);
  const workflow = await readFile(workflowUrl, 'utf8');
  const sourceIds = [...workflow.matchAll(/source_ids:\s*"([^"]+)"/g)]
    .flatMap((match) => match[1].split(',').map((id) => id.trim()));
  assert.ok(sourceIds.includes('mercado-pago-promotions'));
  assert.equal(new Set(sourceIds).size, sourceIds.length, 'each source must be scheduled exactly once');
  const registered = new Set(OFFICIAL_PROMOTION_SOURCES.map((source) => source.id));
  const missing = sourceIds.filter((id) => !registered.has(id));
  assert.deepEqual(missing, [], 'workflow must not reference unregistered sources');
  assert.deepEqual([...sourceIds].sort(), [...registered].sort(), 'daily Mercado Pago/bank coverage must schedule every registered official source exactly once');
  for (const retailer of [
    'coto-retailer-legal', 'coto-discounts-terms', 'coto-tci-contracts', 'carrefour-banking-discounts-directory', 'carrefour-banking-discounts-entity-directory',
    'jumbo-retailer-legal', 'disco-retailer-legal', 'vea-retailer-terms',
    'dia-online-legal', 'changomas-online-legal', 'maxiconsumo-official-offers',
    'makro-terms', 'libertad-online-official-promotions', 'toledo-digital-official-promotions',
    'yaguar-promotion-legal-terms', 'vital-mastercheck-legal', 'nini-official-promotions',
    'diarco-official-promotions', 'la-anonima-promotions',
    'cooperativa-obrera-bank-and-installment-promotions',
  ]) assert.ok(sourceIds.includes(retailer), retailer);
  for (const id of sourceIds) {
    const source = OFFICIAL_PROMOTION_SOURCES.find((item) => item.id === id);
    assert.ok(source.url.startsWith('https://'), id);
    assert.ok(['retailer', 'payment_provider', 'bank'].includes(source.authority), id);
  }
  assert.match(workflow, /if-no-files-found: warn/);
  assert.match(workflow, /retention-days: 30/);
});
