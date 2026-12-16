import { writeFile, appendFile } from 'node:fs/promises';

const WORKER_URL = (process.env.COMPARADOR_WORKER_URL || 'https://comparador-api.arieltorres3175.workers.dev').replace(/\/$/, '');
const RETAILERS = [
  { name: 'Carrefour', domain: 'www.carrefour.com.ar' },
  { name: 'Jumbo', domain: 'www.jumbo.com.ar' },
  { name: 'Disco', domain: 'www.disco.com.ar' },
  { name: 'Vea', domain: 'www.vea.com.ar' },
  { name: 'DIA', domain: 'diaonline.supermercadosdia.com.ar' },
  { name: 'ChangoMás', domain: 'www.masonline.com.ar' },
];

export function teaserFields(products) {
  const found = new Map();
  let visited = 0;
  const walk = (value, path, depth) => {
    if (value == null || depth > 5 || visited++ > 1500) return;
    if (Array.isArray(value)) {
      value.slice(0, 8).forEach((item, index) => walk(item, `${path}[${index}]`, depth + 1));
      return;
    }
    if (typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const next = path ? `${path}.${key}` : key;
      if (/teaser|promotion|discount/i.test(key)) {
        const count = Array.isArray(child) ? child.length : null;
        found.set(next, { path: next, type: Array.isArray(child) ? 'array' : typeof child, count });
      }
      walk(child, next, depth + 1);
    }
  };
  products.slice(0, 20).forEach((product, index) => walk(product, `products[${index}]`, 0));
  return [...found.values()];
}

export function summarizeVtexPayload(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.products)) {
    return { valid: false, productCount: 0, eanCount: 0, pricedItemCount: 0, teaserFields: [] };
  }
  let eanCount = 0;
  let pricedItemCount = 0;
  let priceWithoutDiscountHigherCount = 0;
  let priceWithoutDiscountWithin3xCount = 0;
  let priceWithoutDiscountOver3xCount = 0;
  let priceTagCount = 0;
  let teaserCount = 0;
  let discountHighlightCount = 0;
  for (const product of payload.products) {
    for (const item of product.items ?? []) {
      if (String(item.ean ?? '').trim()) eanCount++;
      for (const seller of item.sellers ?? []) {
        const offer = seller.commertialOffer ?? seller.commercialOffer;
        const price = Number(offer?.Price ?? offer?.price);
        if (Number.isFinite(price) && price > 0) pricedItemCount++;
        const withoutDiscount = Number(offer?.PriceWithoutDiscount ?? offer?.priceWithoutDiscount);
        if (Number.isFinite(withoutDiscount) && withoutDiscount > price && price > 0) {
          priceWithoutDiscountHigherCount++;
          if (withoutDiscount <= price * 3) priceWithoutDiscountWithin3xCount++;
          else priceWithoutDiscountOver3xCount++;
        }
        priceTagCount += Array.isArray(offer?.PriceTags ?? offer?.priceTags) ? (offer.PriceTags ?? offer.priceTags).length : 0;
        teaserCount += Array.isArray(offer?.teasers ?? offer?.Teasers) ? (offer.teasers ?? offer.Teasers).length : 0;
        discountHighlightCount += Array.isArray(offer?.discountHighlights) ? offer.discountHighlights.length : 0;
      }
    }
  }
  return {
    valid: true,
    productCount: payload.products.length,
    eanCount,
    pricedItemCount,
    priceWithoutDiscountHigherCount,
    priceWithoutDiscountWithin3xCount,
    priceWithoutDiscountOver3xCount,
    priceTagCount,
    teaserCount,
    discountHighlightCount,
    teaserFields: teaserFields(payload.products),
  };
}

async function getJson(url) {
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'ComparadorReadOnlyDiagnostics/1.0' },
      signal: AbortSignal.timeout(20000),
    });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* keep response metadata only */ }
    return { ok: response.ok, status: response.status, contentType: response.headers.get('content-type'), body };
  } catch (error) {
    return { ok: false, status: null, error: error instanceof Error ? error.message : String(error) };
  }
}

async function diagnoseRetailer(retailer) {
  const url = new URL('/api/intelligent-search/v1/product-search', `https://${retailer.domain}`);
  url.searchParams.set('query', 'pañales');
  url.searchParams.set('locale', 'es-AR');
  url.searchParams.set('count', '20');
  url.searchParams.set('page', '1');
  const result = await getJson(url);
  const summary = result.body ? summarizeVtexPayload(result.body) : null;
  return {
    retailer: retailer.name,
    url: url.toString(),
    httpStatus: result.status,
    contentType: result.contentType ?? null,
    reachable: result.ok,
    schemaValid: summary?.valid ?? false,
    productCount: summary?.productCount ?? 0,
    eanCount: summary?.eanCount ?? 0,
    pricedItemCount: summary?.pricedItemCount ?? 0,
    priceWithoutDiscountHigherCount: summary?.priceWithoutDiscountHigherCount ?? 0,
    priceWithoutDiscountWithin3xCount: summary?.priceWithoutDiscountWithin3xCount ?? 0,
    priceWithoutDiscountOver3xCount: summary?.priceWithoutDiscountOver3xCount ?? 0,
    priceTagCount: summary?.priceTagCount ?? 0,
    teaserCount: summary?.teaserCount ?? 0,
    discountHighlightCount: summary?.discountHighlightCount ?? 0,
    teaserFields: summary?.teaserFields ?? [],
    error: result.error ?? (result.ok && !summary?.valid ? 'La respuesta no contiene products[] como espera el adaptador VTEX.' : null),
  };
}

async function diagnoseWorker() {
  const health = await getJson(`${WORKER_URL}/health`);
  const options = await getJson(`${WORKER_URL}/opciones-promociones`);
  const result = {
    baseUrl: WORKER_URL,
    health: { status: health.status, ok: health.ok, body: health.body && { ok: health.body.ok, service: health.body.service, version: health.body.version } },
    verifiedPromotionOptions: {
      status: options.status,
      ok: options.ok,
      zoneCount: Array.isArray(options.body?.zones) ? options.body.zones.length : null,
      paymentMethodCount: Array.isArray(options.body?.payment_methods) ? options.body.payment_methods.length : null,
    },
    localVerifiedPromotions: [],
  };
  if (options.ok && Array.isArray(options.body?.zones)) {
    const localZones = options.body.zones.filter(zone => /castelar|mor[oó]n/i.test(`${zone.id} ${zone.label}`));
    for (const zone of localZones) {
      const promotions = await getJson(`${WORKER_URL}/promociones?zona=${encodeURIComponent(zone.id)}`);
      result.localVerifiedPromotions.push({
        zone: zone.label,
        zoneId: zone.id,
        status: promotions.status,
        ok: promotions.ok,
        count: Array.isArray(promotions.body?.promotions) ? promotions.body.promotions.length : null,
        retailers: [...new Set((promotions.body?.promotions ?? []).map(item => item.retailer))].sort(),
      });
    }
    if (!localZones.length) result.localVerifiedPromotions.push({ note: 'No hay zonas Castelar/Morón expuestas por promociones verificadas vigentes.' });
  }
  return result;
}

async function main() {
  const [retailers, worker] = await Promise.all([
    Promise.all(RETAILERS.map(diagnoseRetailer)),
    diagnoseWorker(),
  ]);
  const report = {
    generatedAt: new Date().toISOString(),
    mode: 'read-only GET; no authentication, writes, Coto requests, or deployments',
    retailers,
    worker,
  };
  await writeFile('vtex-readonly-report.json', JSON.stringify(report, null, 2) + '\\n');
  const markdown = [
    '# Diagnóstico de solo lectura de Comparador',
    '',
    `Generado: ${report.generatedAt}`,
    '',
    '| Cadena | HTTP | JSON VTEX | Productos | EAN | Items con precio | Sin desc. > precio | Ratio ≤3x | Ratio >3x | PriceTags | Teasers |',
    `|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|`,
    ...retailers.map(item => `| ${item.retailer} | ${item.httpStatus ?? 'sin respuesta'} | ${item.schemaValid ? 'válido' : 'no válido'} | ${item.productCount} | ${item.eanCount} | ${item.pricedItemCount} | ${item.priceWithoutDiscountHigherCount} | ${item.priceWithoutDiscountWithin3xCount} | ${item.priceWithoutDiscountOver3xCount} | ${item.priceTagCount} | ${item.teaserCount} |`),
    '',
    `Worker health: HTTP ${worker.health.status ?? 'sin respuesta'}; opciones verificadas: HTTP ${worker.verifiedPromotionOptions.status ?? 'sin respuesta'}, zonas ${worker.verifiedPromotionOptions.zoneCount ?? 'n/d'}.`,
    '',
    'El informe JSON adjunto contiene los campos teaser/promo detectados y el recuento de promociones verificadas por zona local.',
  ].join('\\n');
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown + '\\n');
  console.log(JSON.stringify(report, null, 2));
  if (retailers.some(item => !item.reachable || !item.schemaValid) || !worker.health.ok || !worker.verifiedPromotionOptions.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  await main();
}
