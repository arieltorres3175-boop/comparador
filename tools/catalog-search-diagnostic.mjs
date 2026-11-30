import { mkdir, writeFile } from 'node:fs/promises';

const stores = [
  { name: 'Jumbo', domain: 'www.jumbo.com.ar', mode: 'vtex-legacy' },
  { name: 'Disco', domain: 'www.disco.com.ar', mode: 'vtex-legacy' },
  { name: 'Vea', domain: 'www.vea.com.ar', mode: 'vtex-legacy' },
  { name: 'Carrefour', domain: 'www.carrefour.com.ar', mode: 'vtex-legacy' },
  { name: 'DIA', domain: 'diaonline.supermercadosdia.com.ar', mode: 'vtex-legacy' },
  { name: 'ChangoMás', domain: 'www.masonline.com.ar', mode: 'vtex-legacy' },
];
const queries = [
  'leche',
  'leche La Serenísima',
  'leche La Serenísima larga vida en botella',
  'café',
  'café Arlistán',
  'manteca La Serenísima',
  'manteca La Serenísima 200 g',
  'arroz',
  '7790742335609',
];
const workerStores = [...stores.map((s) => s.name), 'Coto'];
const workerBase = (process.env.COMPARADOR_API_BASE_URL || '').replace(/\/+$/, '');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function directVtex(store, query) {
  const url = new URL('/api/catalog_system/pub/products/search', `https://${store.domain}`);
  url.searchParams.set('ft', query);
  url.searchParams.set('_from', '0');
  url.searchParams.set('_to', '9');
  const started = Date.now();
  try {
    const response = await fetch(url, {
      headers: {
        accept: 'application/json',
        'user-agent': 'ComparadorInteligentePaginationDiagnostic/1.0',
      },
      signal: AbortSignal.timeout(18000),
    });
    const body = await response.text();
    let products = null;
    try { products = JSON.parse(body); } catch {}
    return {
      store: store.name, mode: store.mode, query, url: url.toString(),
      status: response.status, ok: response.ok,
      contentType: response.headers.get('content-type'),
      contentRange: response.headers.get('content-range'),
      durationMs: Date.now() - started,
      validProductArray: Array.isArray(products),
      count: Array.isArray(products) ? products.length : null,
      sample: Array.isArray(products) ? products.slice(0, 8).map((p) => ({
        productId: p.productId ?? null,
        name: p.productName ?? null,
        brand: p.brand ?? null,
        items: (p.items ?? []).slice(0, 3).map((item) => ({
          name: item.name ?? null, ean: item.ean ?? null,
        })),
      })) : [],
      bodyPreview: !response.ok || !Array.isArray(products) ? body.slice(0, 900) : null,
    };
  } catch (error) {
    return {
      store: store.name, mode: store.mode, query, url: url.toString(),
      ok: false, durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function workerSearch(store, query) {
  const url = new URL('/search', workerBase);
  url.searchParams.set('q', query);
  url.searchParams.set('store', store);
  url.searchParams.set('limit', '10');
  const started = Date.now();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
    const body = await response.text();
    let data = null;
    try { data = JSON.parse(body); } catch {}
    return {
      store, query, url: url.toString(), httpStatus: response.status,
      httpOk: response.ok, durationMs: Date.now() - started,
      responseValidJson: data != null,
      storeStatus: data?.stores?.[0] ?? null,
      productsCount: data?.products?.length ?? null,
      sampleProducts: (data?.products ?? []).slice(0, 8).map((p) => ({
        name: p.name ?? null, ean: p.ean ?? null,
        offers: (p.offers ?? []).slice(0, 2).map((o) => ({
          name: o.name ?? null, brand: o.brand ?? null, variant: o.variant ?? null, ean: o.ean ?? null,
        })),
      })),
      bodyPreview: data == null ? body.slice(0, 900) : null,
    };
  } catch (error) {
    return {
      store, query, url: url.toString(), httpOk: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const directResults = [];
for (const query of queries) {
  for (const store of stores) {
    directResults.push(await directVtex(store, query));
    await pause(300);
  }
}

const workerResults = [];
if (workerBase) {
  let deployedVersion = null;
  try {
    const health = await fetch(new URL('/health', workerBase), { signal: AbortSignal.timeout(15000) });
    deployedVersion = (await health.json())?.version ?? null;
  } catch {}
  for (const query of queries) {
    for (const store of workerStores) {
      workerResults.push(await workerSearch(store, query));
      await pause(300);
    }
  }
} else {
  workerResults.push({ skipped: true, reason: 'COMPARADOR_API_BASE_URL no configurada.' });
}

const report = {
  generatedAt: new Date().toISOString(),
  workerBase: workerBase || null,
  queries,
  stores,
  methodology: 'Solo lectura. No modifica precios, promociones, D1 ni el Worker. Compara VTEX Legacy directo contra la respuesta del Worker desplegado.',
  directResults,
  workerResults,
};
await mkdir('catalog-search-diagnostic', { recursive: true });
await writeFile('catalog-search-diagnostic/report.json', JSON.stringify(report, null, 2));

const failures = [
  ...directResults.filter((r) => r.ok !== true || r.validProductArray !== true),
  ...workerResults.filter((r) => r.skipped !== true && (r.httpOk !== true || r.responseValidJson !== true || r.storeStatus?.ok !== true)),
];
console.log(JSON.stringify({
  generatedAt: report.generatedAt,
  directRequests: directResults.length,
  workerRequests: workerResults.length,
  directFailures: directResults.filter((r) => r.ok !== true || r.validProductArray !== true).length,
  workerFailures: workerResults.filter((r) => r.skipped !== true && (r.httpOk !== true || r.responseValidJson !== true || r.storeStatus?.ok !== true)).length,
  examples: failures.slice(0, 20).map((r) => ({
    store: r.store, query: r.query, status: r.status ?? r.storeStatus?.status ?? r.httpStatus,
    error: r.error ?? r.storeStatus?.error ?? r.bodyPreview,
  })),
}));
