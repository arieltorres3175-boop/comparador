import { mkdir, writeFile } from 'node:fs/promises';

const stores = [
  { name: 'Jumbo', domain: 'www.jumbo.com.ar' },
  { name: 'Disco', domain: 'www.disco.com.ar' },
  { name: 'Vea', domain: 'www.vea.com.ar' },
  { name: 'Carrefour', domain: 'www.carrefour.com.ar' },
  { name: 'DIA', domain: 'diaonline.supermercadosdia.com.ar' },
  { name: 'ChangoMás', domain: 'www.masonline.com.ar' },
];
const queries = ['leche La Serenísima', 'café Arlistán', 'manteca La Serenísima'];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function makeRequest(store, mode, query) {
  const base = `https://${store.domain}`;
  let url;
  if (mode === 'legacy_plus') {
    url = new URL('/api/catalog_system/pub/products/search', base);
    url.searchParams.set('ft', query);
    url.searchParams.set('_from', '0');
    url.searchParams.set('_to', '4');
  } else if (mode === 'legacy_percent20') {
    url = new URL('/api/catalog_system/pub/products/search?ft=' + encodeURIComponent(query).replace(/%20/g, '%20') + '&_from=0&_to=4', base);
  } else if (mode === 'legacy_path') {
    url = new URL('/api/catalog_system/pub/products/search/' + encodeURIComponent(query) + '?_from=0&_to=4', base);
  } else if (mode === 'intelligent_v1') {
    url = new URL('/api/intelligent-search/v1/product-search', base);
    url.searchParams.set('query', query);
    url.searchParams.set('locale', 'es-AR');
    url.searchParams.set('count', '50');
    url.searchParams.set('page', '1');
  } else if (mode === 'intelligent_legacy') {
    url = new URL('/api/io/_v/api/intelligent-search/product_search', base);
    url.searchParams.set('query', query);
    url.searchParams.set('locale', 'es-AR');
    url.searchParams.set('count', '5');
  } else if (mode === 'first_token') {
    url = new URL('/api/catalog_system/pub/products/search', base);
    url.searchParams.set('ft', query.split(/\s+/)[0]);
    url.searchParams.set('_from', '0');
    url.searchParams.set('_to', '4');
  }
  return url;
}

async function run(store, query, mode) {
  const url = makeRequest(store, mode, query);
  const started = Date.now();
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'ComparadorInteligenteSearchProbe/1.0' },
      signal: AbortSignal.timeout(16000),
    });
    const body = await response.text();
    let data = null;
    try { data = JSON.parse(body); } catch {}
    const products = Array.isArray(data) ? data :
      Array.isArray(data?.products) ? data.products :
      Array.isArray(data?.records) ? data.records : [];
    return {
      store: store.name, query, mode, url: url.toString(),
      status: response.status, ok: response.ok,
      contentType: response.headers.get('content-type'),
      durationMs: Date.now() - started,
      arrayCount: products.length,
      sample: products.slice(0, 3).map(p => ({
        name: p.productName ?? p.name ?? p.product?.productName ?? null,
        brand: p.brand ?? null,
        id: p.productId ?? p.product_id ?? p.id ?? null,
      })),
      bodyPreview: response.ok && data != null ? null : body.slice(0, 500),
      topLevelKeys: data && !Array.isArray(data) ? Object.keys(data).slice(0, 20) : null,
      recordsFiltered: data?.recordsFiltered ?? null,
      pagination: data?.pagination ?? null,
      sampleRaw: mode === 'intelligent_v1' ? (products[0] ?? null) : undefined,
    };
  } catch (error) {
    return { store: store.name, query, mode, url: url.toString(), ok: false, error: String(error) };
  }
}

const results = [];
for (const query of queries) {
  for (const store of stores) {
    for (const mode of ['intelligent_v1']) {
      results.push(await run(store, query, mode));
      await pause(250);
    }
  }
}
await mkdir('catalog-search-probe', { recursive: true });
await writeFile('catalog-search-probe/report.json', JSON.stringify({
  generatedAt: new Date().toISOString(),
  methodology: 'Read-only endpoint and URL-encoding probe. Does not change Worker, D1, prices or promotions.',
  results,
}, null, 2));
const summary = {};
for (const row of results) {
  const key = row.mode + ' / ' + row.status;
  summary[key] = (summary[key] ?? 0) + 1;
}
console.log(JSON.stringify({ requests: results.length, summary, successes: results.filter(r => r.ok && r.arrayCount > 0).map(r => ({
  store: r.store, query: r.query, mode: r.mode, status: r.status, count: r.arrayCount, sample: r.sample,
})) }, null, 2));
