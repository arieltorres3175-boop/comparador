import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import worker from '../src/index.js';

const originalFetch = globalThis.fetch;
const originalCaches = globalThis.caches;
const expectedEan = '7793913013467';
let cotoSearchTerm = null;
let cotoRequestCount = 0;
let vtexPrice = 2500;

function vtexResponse(store) {
  const ean = store === 'www.carrefour.com.ar' ? '7790000000000' : expectedEan;
  return [{
    productId: `product-${store}`,
    productName: 'Arroz con leche Tregar 180 g',
    brand: 'Tregar',
    link: '/arroz-con-leche-tregar/p',
    items: [{
      itemId: 'sku-1',
      name: '180 g',
      ean,
      images: [{ imageUrl: 'https://images.example/product.jpg' }],
      sellers: [{ commertialOffer: { Price: vtexPrice, ListPrice: 2700, AvailableQuantity: 8 } }],
    }],
  }];
}

function cotoResponse() {
  return {
    contents: [{
      Main: [{}, {}, { contents: [{
        records: [{
          records: [{
            attributes: {
              'sku.activePrice': ['2500.000000'],
              'sku.listPrice': ['2700.000000'],
              'product.eanPrincipal': [expectedEan],
              'sku.displayName': ['Arroz Con Leche Tregar 180 g'],
              'product.brand': ['Tregar'],
              'product.largeImage.url': ['https://images.example/coto.jpg'],
              'product.dtoDescuentos': ['[]'],
            },
            detailsAction: { recordState: '/arroz-con-leche-tregar/_/A-123?' },
          }],
        }],
      }] }],
    }],
  };
}

beforeEach(() => {
  cotoSearchTerm = null;
  cotoRequestCount = 0;
  vtexPrice = 2500;
  globalThis.caches = { default: { match: async () => undefined, put: async () => undefined } };
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url);
    if (url.hostname === 'www.cotodigital.com.ar') {
      cotoSearchTerm = url.searchParams.get('Ntt');
      cotoRequestCount++;
      return new Response(JSON.stringify(cotoResponse()), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const products = vtexResponse(url.hostname);
    return new Response(JSON.stringify({ products, recordsFiltered: products.length, pagination: { count: 1, current: { index: 1 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalCaches === undefined) delete globalThis.caches;
  else globalThis.caches = originalCaches;
});

const invoke = (query, store, limit = 50) => worker.fetch(
  new Request(`https://comparador-api.example.workers.dev/search?q=${encodeURIComponent(query)}&store=${encodeURIComponent(store)}&limit=${limit}`),
  {},
  { waitUntil: () => {} },
);

test('reports the deployed Worker version used by integration diagnostics', async () => {
  const response = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/health'),
    {},
    { waitUntil: () => {} },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.version, '0.3.0');
});

test('requires a single valid supermarket per invocation', async () => {
  const missing = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/search?q=arroz'),
    {},
    { waitUntil: () => {} },
  );
  assert.equal(missing.status, 400);
  const invalid = await invoke('arroz', 'TiendaInventada');
  assert.equal(invalid.status, 400);
});

test('searches one VTEX retailer and returns only its offers', async () => {
  const response = await invoke('arroz', 'Jumbo');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.stores.length, 1);
  assert.equal(body.stores[0].store, 'Jumbo');
  assert.equal(body.stores[0].ok, true);
  assert.equal(body.products.length, 1);
  assert.equal(body.products[0].offers.length, 1);
  assert.equal(body.products[0].offers[0].store, 'Jumbo');
});

test('does not expose VAT-exclusive cents as list prices for Jumbo, Disco and Vea', async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url);
    const store = ['Jumbo', 'Disco', 'Vea'].find((name) => url.hostname === ({
      Jumbo: 'www.jumbo.com.ar', Disco: 'www.disco.com.ar', Vea: 'www.vea.com.ar',
    })[name]) ?? 'Carrefour';
    const listPrice = ['Jumbo', 'Disco', 'Vea'].includes(store) ? 247934 : 3500;
    return new Response(JSON.stringify({ products: [{
      productName: 'Arroz integral marca prueba 1 kg',
      brand: 'Marca prueba',
      items: [{
        ean: expectedEan,
        name: '1 kg',
        sellers: [{ commertialOffer: {
          Price: 3000, ListPrice: listPrice, AvailableQuantity: 5,
        } }],
      }],
    }], recordsFiltered: 1, pagination: { count: 1, current: { index: 1 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  for (const store of ['Jumbo', 'Disco', 'Vea']) {
    const response = await invoke('arroz', store);
    const body = await response.json();
    assert.equal(body.products[0].offers[0].price, 3000);
    assert.equal(body.products[0].offers[0].listPrice, null);
  }
  const response = await invoke('arroz', 'Carrefour');
  const body = await response.json();
  assert.equal(body.products[0].offers[0].listPrice, 3500);
});

test('rejects implausible consumer prices and list prices below the current price', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ products: [{
    productName: 'Leche de prueba 1 L',
    brand: 'Marca',
    items: [{
      ean: expectedEan,
      sellers: [
        { sellerId: 'placeholder-price', commertialOffer: {
          Price: 0.55, ListPrice: 0.55, AvailableQuantity: 10, IsAvailable: true,
        } },
        { sellerId: 'valid-price', commertialOffer: {
          Price: 2200, ListPrice: 1800, AvailableQuantity: 5, IsAvailable: true,
        } },
      ],
    }],
  }], recordsFiltered: 1, pagination: { count: 1, current: { index: 1 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  const response = await invoke('leche', 'Jumbo');
  const body = await response.json();
  assert.equal(body.products.length, 1);
  assert.equal(body.products[0].offers.length, 1);
  assert.equal(body.products[0].offers[0].price, 2200);
  assert.equal(body.products[0].offers[0].listPrice, null);
});

test('rejects list prices that are implausibly high compared with the current price', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ products: [{
    productName: 'Leche de prueba 1 L',
    brand: 'Marca',
    items: [{
      ean: expectedEan,
      sellers: [{ commertialOffer: {
        Price: 3400, ListPrice: 340000, AvailableQuantity: 5, IsAvailable: true,
      } }],
    }],
  }], recordsFiltered: 1, pagination: { count: 1, current: { index: 1 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  const response = await invoke('leche', 'Carrefour');
  const body = await response.json();
  assert.equal(body.products[0].offers[0].price, 3400);
  assert.equal(body.products[0].offers[0].listPrice, null);
});

test('uses the known-good VTEX request headers without mismatched Origin/Referer', async () => {
  let requestHeaders;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url);
    assert.equal(url.hostname, 'www.jumbo.com.ar');
    requestHeaders = options.headers;
    const products = vtexResponse(url.hostname);
    return new Response(JSON.stringify({ products, recordsFiltered: products.length, pagination: { count: 1, current: { index: 1 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const response = await invoke('arroz', 'Jumbo');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.stores[0].ok, true);
  assert.equal(body.stores[0].status, 200);
  assert.equal(requestHeaders.accept, 'application/json');
  assert.equal(requestHeaders['user-agent'], 'ComparadorInteligenteSearchProbe/1.0');
  assert.equal(requestHeaders.origin, undefined);
  assert.equal(requestHeaders.referer, undefined);
});

test('caps VTEX searches at three pages and marks the response partial', async () => {
  let requests = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url);
    requests++;
    assert.equal(url.hostname, 'www.jumbo.com.ar');
    assert.equal(url.pathname, '/api/intelligent-search/v1/product-search');
    assert.equal(url.searchParams.get('page'), String(requests));
    assert.equal(url.searchParams.get('count'), '50');
    const products = Array.from({ length: 50 }, (_, index) => ({
      ...vtexResponse(url.hostname)[0],
      productId: `page-${requests}-${index}`,
    }));
    return new Response(JSON.stringify({ products, recordsFiltered: 500, pagination: { count: 10, current: { index: requests } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const response = await invoke('arroz', 'Jumbo');
  assert.equal(response.status, 200);
  assert.equal(requests, 3);
  const body = await response.json();
  assert.equal(body.stores[0].partial, true);
  assert.match(body.stores[0].warning, /se limita a 3 páginas/);
});

test('stops pagination when a page contains fewer results than requested', async () => {
  let requests = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url);
    requests++;
    const products = vtexResponse(url.hostname);
    return new Response(JSON.stringify({ products, recordsFiltered: products.length, pagination: { count: 1, current: { index: 1 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const response = await invoke('arroz', 'Disco');
  assert.equal(response.status, 200);
  assert.equal(requests, 1);
});


test('caps Coto pagination at three pages and reports partial results', async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url);
    assert.equal(url.hostname, 'www.cotodigital.com.ar');
    cotoRequestCount++;
    return new Response(JSON.stringify(cotoResponse()), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const response = await invoke('Arroz con leche Tregar', 'Coto', 1);
  const body = await response.json();
  assert.equal(cotoRequestCount, 3);
  assert.equal(body.stores[0].partial, true);
  assert.match(body.stores[0].warning, /se limita a 3 páginas/);
});

test('queries Coto independently using the supplied product name', async () => {
  const response = await invoke('Arroz con leche Tregar', 'Coto');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.stores[0].store, 'Coto');
  assert.equal(body.products[0].offers[0].store, 'Coto');
  assert.match(cotoSearchTerm, /Arroz con leche Tregar/i);
});

test('keeps HTTP failures local to the requested retailer', async () => {
  globalThis.fetch = async () => new Response('temporarily unavailable', { status: 503 });
  const response = await invoke('arroz', 'Vea');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.stores.length, 1);
  assert.equal(body.stores[0].ok, false);
  assert.equal(body.stores[0].status, 503);
  assert.deepEqual(body.products, []);
});
test('does not cache a retailer response when intelligent search fails', async () => {
  let cacheWrites = 0;
  globalThis.caches = {
    default: {
      match: async () => undefined,
      put: async () => { cacheWrites++; },
    },
  };
  globalThis.fetch = async () => new Response('Bad Request! Scripts are not allowed!', { status: 400 });
  const response = await invoke('leche', 'Jumbo');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.stores[0].ok, false);
  assert.match(body.stores[0].error, /Scripts are not allowed/);
  assert.equal(cacheWrites, 0);
});



test('keeps the lowest published price even when its seller reports zero stock', async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url);
    assert.equal(url.hostname, 'www.jumbo.com.ar');
    return new Response(JSON.stringify({ products: [{
      productName: 'Leche de prueba 1 L',
      brand: 'Marca',
      items: [{
        ean: expectedEan,
        sellers: [
          { sellerId: 'out-of-stock', commertialOffer: {
            Price: 1, AvailableQuantity: 0, IsAvailable: false,
          } },
          { sellerId: 'available', commertialOffer: {
            Price: 2200, AvailableQuantity: 5, IsAvailable: true,
          } },
        ],
      }],
    }], recordsFiltered: 1, pagination: { count: 1, current: { index: 1 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const response = await invoke('leche', 'Jumbo');
  const body = await response.json();
  assert.equal(body.products[0].offers[0].price, 1);
  assert.equal(body.products[0].offers[0].stock, 0);
});


test('conserva el precio publicado cuando el catálogo no informa stock', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ products: [{
    productName: 'Leche de prueba 1 L',
    brand: 'Marca',
    items: [{
      ean: expectedEan,
      sellers: [{ sellerId: 'unknown-stock', commertialOffer: { Price: 4200 } }],
    }],
  }], recordsFiltered: 1, pagination: { count: 1, current: { index: 1 } } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const response = await invoke('leche', 'Jumbo');
  const body = await response.json();
  assert.equal(body.products[0].offers[0].price, 4200);
  assert.equal(body.products[0].offers[0].stock, null);
});


function base64UrlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

async function signedGitHubOidcToken(overrides = {}) {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256',
  }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', publicKey);
  jwk.kid = 'test-github-key';
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: 'https://token.actions.githubusercontent.com',
    aud: 'comparador-promotions-ingest',
    sub: 'repo:arieltorres3175-boop/comparador:ref:refs/heads/feat/persistent-shopping-profile',
    repository: 'arieltorres3175-boop/comparador',
    repository_owner: 'arieltorres3175-boop',
    ref: 'refs/heads/feat/persistent-shopping-profile',
    workflow_ref: 'arieltorres3175-boop/comparador/.github/workflows/collect-official-promotions.yml@refs/heads/feat/persistent-shopping-profile',
    event_name: 'workflow_dispatch',
    iat: now,
    exp: now + 300,
    ...overrides,
  };
  const encodedHeader = base64UrlJson({ alg: 'RS256', typ: 'JWT', kid: jwk.kid });
  const encodedClaims = base64UrlJson(claims);
  const signingInput = encodedHeader + '.' + encodedClaims;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(signingInput),
  );
  return {
    token: signingInput + '.' + Buffer.from(signature).toString('base64url'),
    jwks: { keys: [jwk] },
  };
}

test('accepts GitHub OIDC only for the collector workflow and stores evidence as pending review', async () => {
  const { token, jwks } = await signedGitHubOidcToken();
  const originalFetchForOidc = globalThis.fetch;
  let batchSize = 0;
  globalThis.fetch = async (input) => {
    assert.match(String(input), /token\.actions\.githubusercontent\.com\/\.well-known\/jwks/);
    return new Response(JSON.stringify(jwks), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const env = {
      DB: {
        prepare: () => ({ bind: (...values) => ({ values }) }),
        batch: async (statements) => { batchSize = statements.length; return []; },
      },
    };
    const response = await worker.fetch(
      new Request('https://comparador-api.example.workers.dev/actualizar-promos', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ promotions: [{
          id: 'carrefour-evidence-1', retailer: 'Carrefour', zone: 'zona-seleccionada',
          source_url: 'https://www.carrefour.com.ar/promociones', payload: { evidence: true },
        }] }),
      }), env, { waitUntil: () => {} },
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.status, 'accepted_for_review');
    assert.equal(body.published, 0);
    assert.equal(batchSize, 1);

    const retailers = [
      'Carrefour', 'Jumbo', 'Disco', 'Vea', 'Coto', 'ChangoMás', 'DIA',
      'La Anónima', 'Libertad', 'Cooperativa Obrera', 'Toledo', 'Átomo',
      'El Nene', 'MaxiConsumo', 'Makro', 'Vital', 'Diarco', 'Yaguar', 'Nini',
    ];
    for (const retailer of retailers) {
      const scheduled = await worker.fetch(
        new Request('https://comparador-api.example.workers.dev/programacion-promos?retailer=' + encodeURIComponent(retailer), {
          headers: { authorization: 'Bearer ' + token },
        }),
        {
          DB: {
            prepare: () => ({
              bind: () => ({
                all: async () => ({ results: [] }),
                first: async () => ({ total: 1 }),
              }),
            }),
          },
        },
        { waitUntil: () => {} },
      );
      const scheduledBody = await scheduled.json();
      assert.equal(scheduled.status, 200, retailer);
      assert.equal(scheduledBody.bootstrap_required, false, retailer);
    }
  } finally {
    globalThis.fetch = originalFetchForOidc;
  }
});

test('accepts official promotion source schedules for the additional registered retailers', async () => {
  const { token, jwks } = await signedGitHubOidcToken();
  const originalFetchForOidc = globalThis.fetch;
  let batchSize = 0;
  globalThis.fetch = async (input) => {
    assert.match(String(input), /token\.actions\.githubusercontent\.com\/\.well-known\/jwks/);
    return new Response(JSON.stringify(jwks), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const sources = [
    { id: 'carrefour-offers', retailer: 'Carrefour', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.carrefour.com.ar/promociones', next_check_at: '2026-12-06' },
    { id: 'jumbo-offers', retailer: 'Jumbo', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.jumbo.com.ar/descuentos-del-dia?type=por-banco', next_check_at: '2026-12-06' },
    { id: 'disco-offers', retailer: 'Disco', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.disco.com.ar/descuentos-del-dia?type=por-banco', next_check_at: '2026-12-06' },
    { id: 'vea-offers', retailer: 'Vea', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.vea.com.ar/descuentos-del-dia?type=por-banco', next_check_at: '2026-12-06' },
    { id: 'coto-offers', retailer: 'Coto', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.coto.com.ar/legales/', next_check_at: '2026-12-06' },
    { id: 'dia-offers', retailer: 'DIA', zone: 'nacional', section_key: 'promotions', source_url: 'https://diaonline.supermercadosdia.com.ar/medios-de-pago-y-promociones/', next_check_at: '2026-12-06' },
    { id: 'changomas-offers', retailer: 'ChangoMás', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.masonline.com.ar/promociones', next_check_at: '2026-12-06' },
    { id: 'maxiconsumo-offers', retailer: 'MaxiConsumo', zone: 'nacional', section_key: 'offers', source_url: 'https://www.maxiconsumo.com/ofertas', next_check_at: '2026-12-06' },
    { id: 'makro-offers', retailer: 'Makro', zone: 'nacional', section_key: 'offers', source_url: 'https://makro.com.ar/ofertas/', next_check_at: '2026-12-06' },
    { id: 'la-anonima-promos', retailer: 'La Anónima', zone: 'nacional', section_key: 'promotions', source_url: 'https://mobilenikappviews.laanonimaws.com/empresa/promociones-y-descuentos', next_check_at: '2026-12-06' },
    { id: 'cooperativa-promos', retailer: 'Cooperativa Obrera', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.cooperativaobrera.coop/financiacion-y-promos-bancarias', next_check_at: '2026-12-06' },
    { id: 'diarco-promotions', retailer: 'Diarco', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.diarco.com.ar/promociones/', next_check_at: '2026-12-06' },
    { id: 'vital-offers', retailer: 'Vital', zone: 'nacional', section_key: 'offers', source_url: 'https://www.vital.com.ar/ofertas/', next_check_at: '2026-12-06' },
    { id: 'atomo-offers', retailer: 'Átomo', zone: 'nacional', section_key: 'offers', source_url: 'https://atomoconviene.com/atomo-ecommerce/833-ofertas', next_check_at: '2026-12-06' },
    { id: 'nini-promotions', retailer: 'Nini', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.nini.com.ar/promociones', next_check_at: '2026-12-06' },
    { id: 'yaguar-promotions', retailer: 'Yaguar', zone: 'nacional', section_key: 'promotions', source_url: 'https://yaguar.com.ar/promociones-especiales/', next_check_at: '2026-12-06' },
    { id: 'el-nene-promotions', retailer: 'El Nene', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.grupoelnene.com.ar/', next_check_at: '2026-12-06' },
    { id: 'toledo-promotions', retailer: 'Toledo', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.toledodigital.com.ar/', next_check_at: '2026-12-06' },
    { id: 'libertad-promotions', retailer: 'Libertad', zone: 'nacional', section_key: 'promotions', source_url: 'https://www.hiperlibertad.com.ar/', next_check_at: '2026-12-06' },
  ];
  try {
    const response = await worker.fetch(
      new Request('https://comparador-api.example.workers.dev/actualizar-promos', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ sources }),
      }),
      {
        DB: {
          prepare: (statement) => ({ bind: (...values) => ({ statement, values }) }),
          batch: async (statements) => { batchSize = statements.length; return []; },
        },
      },
      { waitUntil: () => {} },
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.status, 'accepted_for_review');
    assert.equal(body.scheduled_sources, sources.length);
    assert.equal(body.published, 0);
    assert.equal(batchSize, sources.length);
  } finally {
    globalThis.fetch = originalFetchForOidc;
  }
});

test('rejects GitHub OIDC tokens issued for a different repository', async () => {
  const { token } = await signedGitHubOidcToken({ repository: 'another-owner/other-repo' });
  const response = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/actualizar-promos', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ promotions: [{ id: 'x', retailer: 'Carrefour', zone: 'zona', source_url: 'https://www.carrefour.com.ar' }] }),
    }), { DB: { prepare: () => ({ bind: () => ({}) }), batch: async () => [] } }, { waitUntil: () => {} },
  );
  assert.equal(response.status, 401);
});


test('rejects invalid or missing coordinates for nearby branches', async () => {
  for (const query of [
    '?lat=95&lon=-58.4',
    '?lon=-58.4',
    '?lat=-34.6',
  ]) {
    const response = await worker.fetch(
      new Request('https://comparador-api.example.workers.dev/sucursales/cercanas' + query),
      { DB: { prepare: () => { throw new Error('No debe consultar D1'); } } },
      { waitUntil: () => {} },
    );
    assert.equal(response.status, 400);
  }
});

test('returns only verified nearby branches ordered by distance', async () => {
  let sql = '';
  const env = {
    DB: {
      prepare: (statement) => {
        sql = statement;
        return {
          all: async () => ({
            results: [
              {
                id: 'branch-far', retailer: 'Coto', external_store_id: '91',
                name: 'Coto Centro', address: 'Calle 2 200', locality: 'Ciudad',
                province: 'Buenos Aires', postal_code: null,
                latitude: -34.61, longitude: -58.4,
                source_url: 'https://www.coto.com.ar/sucursales/', verified_at: '2026-11-30T00:00:00Z',
              },
              {
                id: 'branch-near', retailer: 'Jumbo', external_store_id: 'store-1',
                name: 'Jumbo Cercano', address: 'Calle 1 100', locality: 'Ciudad',
                province: 'Buenos Aires', postal_code: null,
                latitude: -34.6, longitude: -58.4,
                source_url: 'https://www.jumbo.com.ar/sucursales', verified_at: '2026-11-30T00:00:00Z',
              },
            ],
          }),
        };
      },
    },
  };
  const response = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/sucursales/cercanas?lat=-34.6&lon=-58.4&radio_km=10'),
    env, { waitUntil: () => {} },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.match(sql, /status = 'verified'/);
  assert.equal(body.count, 2);
  assert.equal(body.branches[0].id, 'branch-near');
  assert.equal(body.branches[0].distance_km, 0);
  assert.ok(body.branches[1].distance_km > 0);
  assert.equal(body.branches[0].latitude, undefined);
});

test('branch ingestion requires authorization and leaves imported records pending review', async () => {
  const request = (authorization) => new Request(
    'https://comparador-api.example.workers.dev/actualizar-sucursales',
    {
      method: 'POST',
      headers: {
        authorization,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ branches: [{
        id: 'coto-91', retailer: 'Coto', external_store_id: '91',
        name: 'Coto Sucursal', address: 'Agüero 616',
        locality: 'CABA', province: 'Buenos Aires',
        source_url: 'https://www.coto.com.ar/sucursales/',
      }] }),
    },
  );
  const unauthorized = await worker.fetch(
    request('Bearer wrong'),
    { PROMOTIONS_TOKEN: 'expected', DB: { prepare: () => ({ bind: () => ({}) }), batch: async () => [] } },
    { waitUntil: () => {} },
  );
  assert.equal(unauthorized.status, 401);

  let batchSize = 0;
  const env = {
    PROMOTIONS_TOKEN: 'expected',
    DB: {
      prepare: (statement) => ({
        bind: (...values) => ({ statement, values }),
      }),
      batch: async (statements) => { batchSize = statements.length; return []; },
    },
  };
  const accepted = await worker.fetch(request('Bearer expected'), env, { waitUntil: () => {} });
  const body = await accepted.json();
  assert.equal(accepted.status, 200);
  assert.equal(body.status, 'accepted_for_review');
  assert.equal(body.published, 0);
  assert.equal(batchSize, 1);
});


test('branch intake accepts additional supermarket and wholesaler chains without publishing them', async () => {
  let batchSize = 0;
  const response = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/actualizar-sucursales', {
      method: 'POST',
      headers: {
        authorization: 'Bearer expected',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ branches: [{
        id: 'maxiconsumo-castelar-001',
        retailer: 'MaxiConsumo',
        name: 'MaxiConsumo Castelar',
        address: 'Avenida Rivadavia 12345',
        locality: 'Castelar',
        province: 'Buenos Aires',
        source_url: 'https://www.maxiconsumo.com/',
      }] }),
    }),
    {
      PROMOTIONS_TOKEN: 'expected',
      DB: {
        prepare: (statement) => ({ bind: (...values) => ({ statement, values }) }),
        batch: async (statements) => { batchSize = statements.length; return []; },
      },
    },
    { waitUntil: () => {} },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, 'accepted_for_review');
  assert.equal(body.published, 0);
  assert.equal(batchSize, 1);
});


test('branch directory requires at least one filter', async () => {
  const response = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/sucursales'),
    { DB: { prepare: () => { throw new Error('No debe consultar D1'); } } },
    { waitUntil: () => {} },
  );
  assert.equal(response.status, 400);
});

test('postal code can be used as the only verified branch directory filter', async () => {
  let bound;
  const env = {
    DB: {
      prepare: (statement) => ({
        bind: (...values) => {
          bound = values;
          return { all: async () => ({ results: [] }) };
        },
      }),
    },
  };
  const response = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/sucursales?codigo_postal=B1884ABC'),
    env, { waitUntil: () => {} },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(bound, ['B1884ABC', 50]);
  assert.equal(body.filters.codigo_postal, 'B1884ABC');
});
 
test('postal code search accepts 4-digit and CPA prefixes without weakening verification', async () => {
  for (const [input, expected, usesPrefixMatch] of [
    ['1884', ['1884', '1884'], true],
    ['B1884', ['B1884', 'B1884'], true],
    ['B1884ABC', ['B1884ABC'], false],
  ]) {
    let sql = '';
    let bound;
    const env = {
      DB: {
        prepare: (statement) => {
          sql = statement;
          return {
            bind: (...values) => {
              bound = values;
              return { all: async () => ({ results: [] }) };
            },
          };
        },
      },
    };
    const response = await worker.fetch(
      new Request(`https://comparador-api.example.workers.dev/sucursales?codigo_postal=${input}`),
      env, { waitUntil: () => {} },
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.match(sql, /status = 'verified'/);
    assert.match(sql, /verified_at IS NOT NULL/);
    if (usesPrefixMatch) {
      assert.match(sql, /substr\(upper\(postal_code\)/);
    } else {
      assert.doesNotMatch(sql, /substr\(upper\(postal_code\)/);
    }
    assert.deepEqual(bound, [...expected, 50]);
    assert.equal(body.filters.codigo_postal, input);
  }
});


test('lists only verified branches matching locality and retailer without exposing coordinates', async () => {
  let sql = '';
  let bound;
  const env = {
    DB: {
      prepare: (statement) => {
        sql = statement;
        return {
          bind: (...values) => {
            bound = values;
            return { all: async () => ({ results: [{
              id: 'coto-199', retailer: 'Coto', external_store_id: '199',
              name: 'CASTELAR', address: 'Santa Rosa 1753',
              locality: 'Castelar', province: 'Buenos Aires',
              postal_code: 'B1884ABC', source_url: 'https://www.coto.com.ar/sucursales/',
              verified_at: '2026-11-30T00:00:00Z',
            }] }) };
          },
        };
      },
    },
  };
  const response = await worker.fetch(
    new Request('https://comparador-api.example.workers.dev/sucursales?localidad=Castelar&codigo_postal=B1884ABC&supermercado=Coto'),
    env, { waitUntil: () => {} },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.match(sql, /status = 'verified'/);
  assert.deepEqual(bound, ['Castelar', 'B1884ABC', 'Coto', 50]);
  assert.equal(body.count, 1);
  assert.equal(body.branches[0].address, 'Santa Rosa 1753');
  assert.equal(body.branches[0].latitude, undefined);
});
