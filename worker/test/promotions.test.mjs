import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../src/index.js';

const ctx = { waitUntil() {} };

test('GET /promociones requires D1 and a valid zone', async () => {
  const missingDb = await worker.fetch(
    new Request('https://api.example/promociones?zona=amba'),
    {},
    ctx,
  );
  assert.equal(missingDb.status, 503);

  const invalidZone = await worker.fetch(
    new Request('https://api.example/promociones?zona=Buenos%20Aires'),
    { DB: {} },
    ctx,
  );
  assert.equal(invalidZone.status, 400);
});


test('GET /opciones-promociones exposes only verified zone and payment options', async () => {
  let bound;
  const env = {
    DB: {
      prepare(sql) {
        assert.match(sql, /status = 'verified'/);
        assert.match(sql, /verified_at IS NOT NULL/);
        assert.match(sql, /legal_url LIKE 'https:\/\/%'/);
        return {
          bind(...values) {
            bound = values;
            return {
              async all() {
                return { results: [{
                  zone: 'gba_oeste',
                  retailer: 'Carrefour',
                  payment_method_ids_json: '["banco_x_visa"]',
                  payload_json: JSON.stringify({
                    zone_label: 'GBA Oeste',
                    payment_method_labels: { banco_x_visa: 'Banco X Visa' },
                  }),
                }] };
              },
            };
          },
        };
      },
    },
  };
  const response = await worker.fetch(
    new Request('https://api.example/opciones-promociones'),
    env,
    ctx,
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(bound.length, 2);
  assert.match(bound[0], /^\d{4}-\d{2}-\d{2}$/);
  assert.match(bound[1], /^\d{4}-\d{2}-\d{2}$/);
  assert.equal((Date.parse(`${bound[0]}T00:00:00Z`) - Date.parse(`${bound[1]}T00:00:00Z`)) / 86400000, 6);
  assert.deepEqual(body.zones, [{ id: 'gba_oeste', label: 'GBA Oeste' }]);
  assert.deepEqual(body.payment_methods, [{ id: 'banco_x_visa', label: 'Banco X Visa' }]);
});

test('GET /promociones returns verified records overlapping the next seven days', async () => {
  let bound;
  const env = {
    DB: {
      prepare(sql) {
        assert.match(sql, /status = 'verified'/);
        assert.match(sql, /valid_from IS NOT NULL AND valid_from <= \?/);
        assert.match(sql, /valid_through IS NOT NULL AND valid_through >= \?/);
        assert.match(sql, /verified_at IS NOT NULL/);
        assert.match(sql, /source_url LIKE/);
        assert.match(sql, /legal_url LIKE 'https:\/\/%'/);
        return {
          bind(...values) {
            bound = values;
            return {
              async all() {
                return { results: [{
                  id: 'carrefour-001',
                  retailer: 'Carrefour',
                  zone: 'amba',
                  kind: 'shelf',
                  mechanic: 'three_for_two',
                  value: 0,
                  valid_from: '2026-11-01',
                  valid_through: '2026-11-30',
                  weekdays_json: '[1,2,3,4,5,6,7]',
                  store_ids_json: '["Carrefour"]',
                  payment_method_ids_json: '[]',
                  eans_json: '["7790000000001"]',
                  excluded_eans_json: '[]',
                  minimum_purchase_cents: null,
                  cap_cents: null,
                  cap_is_unlimited: 1,
                  cap_period_key: null,
                  benefit_type: null,
                  channel: 'either',
                  branch_ids_json: '[]',
                  membership_id: null,
                  source_url: 'https://www.carrefour.com.ar/promociones',
                  legal_url: 'https://www.carrefour.com.ar/legales',
                  observed_at: '2026-11-29T12:00:00.000Z',
                  verified_at: '2026-11-29T13:00:00.000Z',
                  status: 'verified',
                  payload_json: '{"eligible_after_shelf_promotions":true}',
                }] };
              },
            };
          },
        };
      },
    },
  };
  const response = await worker.fetch(
    new Request('https://api.example/promociones?zona=amba'),
    env,
    ctx,
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(bound[0], 'amba');
  assert.equal(bound.length, 3);
  assert.match(bound[1], /^\d{4}-\d{2}-\d{2}$/);
  assert.match(bound[2], /^\d{4}-\d{2}-\d{2}$/);
  assert.equal((Date.parse(`${bound[1]}T00:00:00Z`) - Date.parse(`${bound[2]}T00:00:00Z`)) / 86400000, 6);
  assert.equal(body.count, 1);
  assert.deepEqual(body.promotions[0].eans, ['7790000000001']);
  assert.deepEqual(body.promotions[0].weekdays, [1,2,3,4,5,6,7]);
  assert.equal(body.promotions[0].status, 'verified');
  assert.equal(body.promotions[0].cap_is_unlimited, true);
  assert.equal(body.promotions[0].eligible_after_shelf_promotions, true);
});

test('POST /actualizar-promos rejects requests without a valid bearer or GitHub OIDC token', async () => {
  const response = await worker.fetch(
    new Request('https://api.example/actualizar-promos', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' },
      body: JSON.stringify({ promotions: [] }),
    }),
    { DB: {} },
    ctx,
  );
  assert.equal(response.status, 401);
});

test('POST /actualizar-promos stores incoming records as pending review in one D1 batch', async () => {
  let statements = [];
  const env = {
    PROMOTIONS_TOKEN: 'test-secret',
    DB: {
      prepare(sql) {
        assert.match(sql, /ON CONFLICT\(id\) DO UPDATE/);
        assert.match(sql, /status='pending_review'/);
        return { bind(...values) { return { sql, values }; } };
      },
      async batch(batch) { statements = batch; },
    },
  };
  const response = await worker.fetch(
    new Request('https://api.example/actualizar-promos', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-secret',
      },
      body: JSON.stringify({ promotions: [{
        id: 'carrefour-001',
        retailer: 'Carrefour',
        zone: 'amba',
        source_url: 'https://www.carrefour.com.ar/promociones',
        visibleText: '3x2',
        cap_is_unlimited: true,
      }] }),
    }),
    env,
    ctx,
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, 'accepted_for_review');
  assert.equal(body.received, 1);
  assert.equal(body.published, 0);
  assert.equal(statements.length, 1);
  assert.equal(statements[0].values[15], 1);

});

test('POST /actualizar-promos rejects non-HTTPS evidence and oversized batches', async () => {
  const env = {
    PROMOTIONS_TOKEN: 'test-secret',
    DB: { prepare() { throw new Error('No debe llegar a D1'); } },
  };
  const badEvidence = await worker.fetch(
    new Request('https://api.example/actualizar-promos', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-secret' },
      body: JSON.stringify({ promotions: [{
        id: 'bad', retailer: 'Carrefour', zone: 'amba', source_url: 'http://example.com',
      }] }),
    }),
    env,
    ctx,
  );
  assert.equal(badEvidence.status, 400);

  const tooMany = await worker.fetch(
    new Request('https://api.example/actualizar-promos', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-secret' },
      body: JSON.stringify({ promotions: Array.from({ length: 201 }, (_, i) => ({
        id: String(i), retailer: 'Carrefour', zone: 'amba',
        source_url: 'https://www.carrefour.com.ar/promociones',
      })) }),
    }),
    env,
    ctx,
  );
  assert.equal(tooMany.status, 400);
});


test('OPTIONS preflight allows the authenticated promotions API headers', async () => {
  const response = await worker.fetch(
    new Request('https://api.example/actualizar-promos', { method: 'OPTIONS' }),
    {},
    ctx,
  );
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.match(response.headers.get('access-control-allow-methods') ?? '', /POST/);
  assert.match(response.headers.get('access-control-allow-headers') ?? '', /Authorization/);
});

test('GET /programacion-promos requires a valid GitHub OIDC token', async () => {
  const missingDb = await worker.fetch(
    new Request('https://api.example/programacion-promos?retailer=Carrefour'),
    {},
    ctx,
  );
  assert.equal(missingDb.status, 503);

  const unauthorized = await worker.fetch(
    new Request('https://api.example/programacion-promos?retailer=Carrefour', {
      headers: { authorization: 'Bearer not-a-github-token' },
    }),
    { DB: {} },
    ctx,
  );
  assert.equal(unauthorized.status, 401);
});

test('POST /actualizar-promos persists a source schedule even when no banners were detected', async () => {
  let statements = [];
  const env = {
    PROMOTIONS_TOKEN: 'test-secret',
    DB: {
      prepare(sql) {
        assert.match(sql, /INSERT INTO promotion_source_schedule/);
        assert.match(sql, /next_check_at/);
        return { bind(...values) { return { sql, values }; } };
      },
      async batch(batch) { statements = batch; },
    },
  };
  const response = await worker.fetch(
    new Request('https://api.example/actualizar-promos', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-secret',
      },
      body: JSON.stringify({
        promotions: [],
        sources: [{
          id: 'source-carrefour-amba',
          retailer: 'Carrefour',
          zone: 'amba',
          zone_label: 'AMBA',
          section_key: 'promociones',
          source_url: 'https://www.carrefour.com.ar/promociones',
          next_check_at: '2026-12-01',
          valid_through: '2026-11-30',
          last_checked_at: '2026-11-30T10:00:00.000Z',
          recurrences: [{ type: 'monthly_weekdays', year: 2026, month: 11, weekdays: [3, 4] }],
          check_reason: 'explicit_validity_end',
        }],
      }),
    }),
    env,
    ctx,
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.received, 0);
  assert.equal(body.scheduled_sources, 1);
  assert.equal(statements.length, 1);
  assert.equal(statements[0].values[4], 'https://www.carrefour.com.ar/promociones');
  assert.equal(statements[0].values[5], '2026-12-01');
});

test('POST /actualizar-promos rejects a source URL outside the declared retailer domain', async () => {
  const env = {
    PROMOTIONS_TOKEN: 'test-secret',
    DB: { prepare() { throw new Error('No debe llegar a D1'); } },
  };
  const response = await worker.fetch(
    new Request('https://api.example/actualizar-promos', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-secret',
      },
      body: JSON.stringify({
        promotions: [],
        sources: [{
          id: 'source-evil', retailer: 'Carrefour', zone: 'amba',
          section_key: 'promociones', source_url: 'https://evil.example/promociones',
          next_check_at: '2026-12-01',
        }],
      }),
    }),
    env,
    ctx,
  );
  assert.equal(response.status, 400);
});
