import { fetchPreciosClarosProduct } from './sepa.js';

const UNTRUSTED_LIST_PRICE_STORES = new Set(['Jumbo', 'Disco', 'Vea']);
const MIN_CONSUMER_PRICE_ARS = 1;

// Retailers accepted by the branch directory. This is an intake allowlist only:
// adding a chain here does NOT mark any branch as verified or expose it to users.
const BRANCH_RETAILERS = [
  'Carrefour', 'Jumbo', 'Disco', 'Vea', 'Coto', 'ChangoMás', 'DIA',
  'La Anónima', 'Libertad', 'Cooperativa Obrera', 'Toledo', 'Átomo',
  'El Nene', 'MaxiConsumo', 'Makro', 'Vital', 'Diarco', 'Yaguar', 'Nini',
];

const STORES = [
  { name: 'Jumbo', domain: 'www.jumbo.com.ar' },
  { name: 'Disco', domain: 'www.disco.com.ar' },
  { name: 'Vea', domain: 'www.vea.com.ar' },
  { name: 'Carrefour', domain: 'www.carrefour.com.ar' },
  { name: 'DIA', domain: 'diaonline.supermercadosdia.com.ar' },
  { name: 'ChangoMás', domain: 'www.masonline.com.ar' },
];

const COTO_SEARCH = 'https://www.cotodigital.com.ar/sitios/cdigi/categoria';

// Each invocation searches exactly one retailer. This keeps up to ten
// catalogue pages well below Cloudflare Free's per-invocation subrequest cap.

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'Content-Type, Authorization',
      'cache-control': 'public, max-age=60',
      ...extraHeaders,
    },
  });
}

function parsePrice(value) {
  if (value == null) return null;
  let raw = String(value).trim().replace(/[^0-9,.-]/g, '');
  if (raw.includes(',') && raw.includes('.')) {
    if (raw.lastIndexOf(',') > raw.lastIndexOf('.')) {
      raw = raw.replace(/\./g, '').replace(',', '.');
    } else {
      raw = raw.replace(/,/g, '');
    }
  } else if (raw.includes(',')) {
    if (/^\d{1,3}(,\d{3})+$/.test(raw)) {
      raw = raw.replace(/,/g, '');
    } else {
      raw = raw.replace(',', '.');
    }
  } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    raw = raw.replace(/\./g, '');
  }
  const result = Number(raw);
  return Number.isFinite(result) && result > 0 ? result : null;
}

function parseConsumerPrice(value) {
  const price = parsePrice(value);
  // Retail catalogues occasionally expose placeholder prices such as ARS 0.55.
  // These are not plausible consumer prices for packaged supermarket products.
  return price != null && price >= MIN_CONSUMER_PRICE_ARS ? price : null;
}

function vtexProducts(products, store, domain) {
  const offers = [];
  for (const product of Array.isArray(products) ? products : []) {
    for (const item of product.items ?? []) {
      const pricedSellers = (item.sellers ?? [])
        .map((seller) => seller.commertialOffer ?? seller.commercialOffer)
        .filter(Boolean)
        // Stock never filters or reorders published prices. Compare the price
        // the retailer publishes, even if stock is zero or not reported.
        .filter((offer) => parseConsumerPrice(offer.Price ?? offer.price) != null)
        .sort((a, b) =>
          (parsePrice(a.Price ?? a.price) ?? Infinity) -
          (parsePrice(b.Price ?? b.price) ?? Infinity));
      const offer = pricedSellers[0];
      if (!offer) continue;
      const ean = String(item.ean ?? '').trim() || null;
      const productUrl = product.link
        ? new URL(product.link, `https://${domain}`).toString()
        : null;
      const price = parseConsumerPrice(offer.Price ?? offer.price);
      const candidateListPrice = UNTRUSTED_LIST_PRICE_STORES.has(store)
        ? null
        : parseConsumerPrice(offer.ListPrice ?? offer.listPrice);
      const listPrice = candidateListPrice != null && candidateListPrice >= price && candidateListPrice <= price * 3
        ? candidateListPrice
        : null;
      offers.push({
        store,
        ean,
        externalProductId: product.productId == null ? null : String(product.productId),
        externalItemId: item.itemId == null ? null : String(item.itemId),
        name: product.productName ?? item.name ?? 'Producto sin nombre',
        brand: product.brand ?? null,
        variant: item.name ?? null,
        price,
        // Live samples show Jumbo, Disco and Vea publish ListPrice at a
        // different scale (100x Price). Do not guess a conversion: omit it.
        // For other retailers, reject list prices below Price or above 3x.
        listPrice,
        stock: offer.AvailableQuantity == null && offer.availableQuantity == null
          ? null
          : Number(offer.AvailableQuantity ?? offer.availableQuantity),
        image: item.images?.[0]?.imageUrl ?? null,
        url: productUrl,
        priceType: 'online_default_channel',
        // Preserve VTEX teaser metadata for the client. A teaser is evidence
        // that a promotion is advertised, but does not by itself prove that
        // the published price includes that promotion.
        promotions: (offer.Teasers ?? offer.teasers ?? [])
          .filter((teaser) => teaser && typeof teaser === 'object')
          .map((teaser) => ({
            id: teaser.id == null ? null : String(teaser.id),
            text: String(teaser.name ?? teaser.teaserName ?? teaser.description ?? '').trim(),
            source: 'VTEX_TEASER',
          }))
          .filter((teaser) => teaser.text || teaser.id),
      });
    }
  }
  return offers;
}

function cotoProducts(data) {
  const resultGroups = data?.contents?.[0]?.Main?.[2]?.contents ?? [];
  const records = resultGroups.flatMap((group) => group?.records ?? []);
  return records.flatMap((record) => {
    const attrs = record?.records?.[0]?.attributes ?? {};
    const value = (key) => attrs[key]?.[0] ?? null;
    const price = parseConsumerPrice(value('sku.activePrice'));
    const ean = String(value('product.eanPrincipal') ?? '').trim() || null;
    if (!price) return [];
    const state = record?.records?.[0]?.detailsAction?.recordState ?? '';
    let url = null;
    if (state) {
      url = `https://www.cotodigital.com.ar/sitios/cdigi/productos${state.split('?')[0]}`;
    }
    let promotions = [];
    try {
      const raw = value('product.dtoDescuentos');
      if (raw) promotions = JSON.parse(raw).map((item) => ({
        text: item.textoDescuento ?? null,
        price: parsePrice(String(item.precioDescuento ?? '').replace('c/u', '')),
        restriction: String(item.imagenDescuento ?? '').includes('comunidad')
          ? 'Exclusivo Comunidad Coto'
          : null,
      }));
    } catch {
      promotions = [];
    }
    return [{
      store: 'Coto',
      ean,
      externalProductId: value('product.repositoryId') ?? value('product.productId') ?? null,
      externalItemId: value('sku.repositoryId') ?? value('sku.id') ?? null,
      name: value('sku.displayName') ?? 'Producto sin nombre',
      brand: value('product.brand') ?? value('product.brandName'),
      variant: value('sku.displayName') ?? null,
      price,
      listPrice: (() => { const candidate = parseConsumerPrice(value('sku.listPrice')); return candidate != null && candidate >= price && candidate <= price * 3 ? candidate : null; })(),
      stock: null,
      image: value('product.largeImage.url'),
      url,
      priceType: 'online_branch_200',
      branchLabel: 'Sucursal de referencia 200',
      promotions,
    }];
  });
}

function groupByExactEan(offers) {
  const groups = new Map();
  for (const offer of offers) {
    // Only identical, non-empty EANs are grouped across stores.
    const key = offer.ean
      ? `ean:${offer.ean}`
      : `unmatched:${offer.store}:${offer.name}:${offer.variant ?? ''}`;
    if (!groups.has(key)) {
      groups.set(key, {
        ean: offer.ean,
        name: offer.name,
        brand: offer.brand,
        comparableByEan: Boolean(offer.ean),
        offers: [],
      });
    }
    groups.get(key).offers.push(offer);
  }
  return [...groups.values()].map((group) => ({
    ...group,
    offers: group.offers.sort((a, b) => a.price - b.price),
  })).sort((a, b) => {
    const aMin = Math.min(...a.offers.map((offer) => offer.price));
    const bMin = Math.min(...b.offers.map((offer) => offer.price));
    return aMin - bMin;
  });
}

function searchTerms(query) {
  const ignored = new Set([
    'a', 'al', 'con', 'de', 'del', 'el', 'en', 'la', 'las', 'lo', 'los',
    'para', 'por', 'un', 'una', 'unos', 'unas', 'y',
    'g', 'gr', 'gramo', 'gramos', 'kg', 'kilo', 'kilos', 'ml', 'cc',
    'l', 'lt', 'lts', 'litro', 'litros', 'unidad', 'unidades',
  ]);
  return [...new Set(
    String(query).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().split(/[^a-z0-9]+/)
      .filter((term) => term.length > 1 && !ignored.has(term) && !/^\d+$/.test(term))
  )].slice(0, 6);
}

async function fetchVtexPage(store, query, limit, page = 1) {
  const url = new URL('/api/intelligent-search/v1/product-search', `https://${store.domain}`);
  url.searchParams.set('query', query);
  url.searchParams.set('locale', 'es-AR');
  url.searchParams.set('count', String(limit));
  url.searchParams.set('page', String(page));
  const response = await fetch(url, {
    headers: {
      accept: 'application/json',
      'user-agent': 'ComparadorInteligenteSearchProbe/1.0',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: (await response.text()).slice(0, 500) || 'El buscador inteligente VTEX rechazó la consulta.',
      products: [],
    };
  }
  const data = await response.json();
  if (!data || !Array.isArray(data.products)) {
    return {
      ok: false,
      status: response.status,
      error: 'El buscador inteligente VTEX devolvió un formato inesperado.',
      products: [],
    };
  }
  const reportedPages = Number(data.pagination?.count);
  return {
    ok: true,
    status: response.status,
    products: data.products,
    pageCount: Number.isFinite(reportedPages) && reportedPages > 0 ? reportedPages : null,
    recordsFiltered: Number.isFinite(Number(data.recordsFiltered))
      ? Number(data.recordsFiltered)
      : null,
  };
}

const MAX_CATALOG_PAGES = 3;

async function searchVtex(store, query, limit) {
  try {
    const allProducts = [];
    let status = 200;
    let totalPages = MAX_CATALOG_PAGES;
    let recordsFiltered = null;
    let hasMoreUnknown = false;

    for (let page = 1; page <= Math.min(MAX_CATALOG_PAGES, totalPages); page++) {
      const result = await fetchVtexPage(store, query, limit, page);
      status = result.status ?? status;
      if (!result.ok) {
        return {
          store: store.name,
          ok: false,
          status: result.status,
          error: result.error,
          offers: [],
        };
      }
      allProducts.push(...result.products);
      if (result.pageCount != null) {
        totalPages = result.pageCount;
      } else if (result.recordsFiltered != null) {
        recordsFiltered = result.recordsFiltered;
        totalPages = Math.max(1, Math.ceil(recordsFiltered / limit));
      } else if (result.products.length < limit) {
        totalPages = page;
      } else if (page === MAX_CATALOG_PAGES) {
        hasMoreUnknown = true;
      }
      if (result.recordsFiltered != null) recordsFiltered = result.recordsFiltered;
    }

    const partial = totalPages > MAX_CATALOG_PAGES || hasMoreUnknown;
    return {
      store: store.name,
      ok: true,
      status,
      offers: vtexProducts(allProducts, store.name, store.domain),
      partial,
      warning: partial
        ? `La búsqueda se limita a ${MAX_CATALOG_PAGES} páginas; puede haber más coincidencias.`
        : null,
      recordsFiltered,
    };
  } catch (error) {
    return {
      store: store.name,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      offers: [],
    };
  }
}

async function searchCoto(query, limit) {
  const baseUrl = new URL(COTO_SEARCH);
  baseUrl.searchParams.set('_dyncharset', 'utf8');
  baseUrl.searchParams.set('Dy', '1');
  baseUrl.searchParams.set('Nrpp', String(limit));
  baseUrl.searchParams.set('Ntt', query);
  baseUrl.searchParams.set('idSucursal', '200');
  baseUrl.searchParams.set('format', 'json');

  async function fetchPage(offset) {
    const url = new URL(baseUrl);
    url.searchParams.set('No', String(offset));
    const response = await fetch(url, {
      headers: {
        accept: 'application/json',
        referer: 'https://www.cotodigital.com.ar/',
        'user-agent': 'Mozilla/5.0 (compatible; ComparadorInteligente/0.1)',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      return { ok: false, status: response.status, records: [] };
    }
    const data = await response.json();
    const groups = data?.contents?.[0]?.Main?.[2]?.contents ?? [];
    return {
      ok: true,
      status: response.status,
      records: groups.flatMap((group) => group?.records ?? []),
    };
  }

  try {
    const allRecords = [];
    let status = 200;
    const first = await fetchPage(0);
    if (!first.ok) {
      return { store: 'Coto', ok: false, status: first.status, offers: [] };
    }
    status = first.status;
    allRecords.push(...first.records);

    // Endeca pagination can be slow when pages are fetched sequentially.
    // Fetch the two remaining allowed pages concurrently, then consume them in
    // offset order so the first short page still marks the end of the catalog.
    let nextPage = 1;
    let hasMore = first.records.length === limit;
    while (hasMore && nextPage < MAX_CATALOG_PAGES) {
      const pageNumbers = Array.from(
        { length: Math.min(3, MAX_CATALOG_PAGES - nextPage) },
        (_, index) => nextPage + index,
      );
      const pages = await Promise.all(
        pageNumbers.map((page) => fetchPage(page * limit)
          .catch((error) => ({ ok: false, error: String(error), records: [] }))),
      );
      for (let index = 0; index < pages.length; index++) {
        const page = pages[index];
        if (!page.ok) {
          return {
            store: 'Coto',
            ok: false,
            status: page.status,
            error: page.error ?? 'Coto no pudo completar la paginación.',
            offers: [],
          };
        }
        status = page.status;
        allRecords.push(...page.records);
        nextPage = pageNumbers[index] + 1;
        if (page.records.length < limit) {
          hasMore = false;
          break;
        }
      }
    }

    const partial = hasMore && nextPage >= MAX_CATALOG_PAGES;
    return {
      store: 'Coto',
      ok: true,
      status,
      offers: cotoProducts({ contents: [{ Main: [null, null, { contents: allRecords.map((record) => ({ records: [record] })) }] }] }),
      partial,
      warning: partial ? `Coto se limita a ${MAX_CATALOG_PAGES} páginas; puede haber más coincidencias.` : null,
    };
  } catch (error) {
    return {
      store: 'Coto',
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      offers: [],
    };
  }
}


function argentinaDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function argentinaDatePlusDays(days, now = new Date()) {
  const [year, month, day] = argentinaDate(now).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function parseJsonColumn(value, fallback = []) {
  try {
    const parsed = JSON.parse(value ?? JSON.stringify(fallback));
    return parsed;
  } catch {
    return fallback;
  }
}

function promotionRowToJson(row) {
  const payload = parseJsonColumn(row.payload_json, {});
  return {
    id: row.id,
    name: payload?.name ?? null,
    retailer: row.retailer,
    zone: row.zone,
    zone_label: payload?.zone_label ?? null,
    payment_method_labels: payload?.payment_method_labels ?? {},
    kind: row.kind,
    mechanic: row.mechanic,
    value: row.value,
    valid_from: row.valid_from,
    valid_through: row.valid_through,
    weekdays: parseJsonColumn(row.weekdays_json),
    store_ids: parseJsonColumn(row.store_ids_json),
    payment_method_ids: parseJsonColumn(row.payment_method_ids_json),
    required_payment_method_ids: Array.isArray(payload?.required_payment_method_ids)
      ? payload.required_payment_method_ids
      : [],
    eans: parseJsonColumn(row.eans_json),
    excluded_eans: parseJsonColumn(row.excluded_eans_json),
    minimum_purchase_cents: row.minimum_purchase_cents,
    cap_cents: row.cap_cents,
    cap_is_unlimited: row.cap_is_unlimited === 1,
    cap_period_key: row.cap_period_key,
    benefit_type: row.benefit_type,
    channel: row.channel,
    branch_ids: parseJsonColumn(row.branch_ids_json),
    membership_id: row.membership_id,
    source_url: row.source_url,
    legal_url: row.legal_url,
    observed_at: row.observed_at,
    verified_at: row.verified_at,
    status: row.status,
    eligible_after_shelf_promotions: payload?.eligible_after_shelf_promotions ?? null,
    benefit_tiers: Array.isArray(payload?.benefit_tiers) ? payload.benefit_tiers : [],
    max_discounted_units: payload?.max_discounted_units ?? null,
  };
}


async function listPromotionOptions(request, env) {
  if (!env.DB) return json({ error: 'La base D1 todavía no está configurada.' }, 503);
  const now = new Date();
  const today = argentinaDate(now);
  const horizonEnd = argentinaDatePlusDays(6, now);
  const { results = [] } = await env.DB.prepare(
    `SELECT zone, retailer, payment_method_ids_json, payload_json
     FROM promotions
     WHERE status = 'verified'
       AND valid_from IS NOT NULL AND valid_from <= ?
       AND valid_through IS NOT NULL AND valid_through >= ?
       AND verified_at IS NOT NULL
       AND source_url LIKE 'https://%'
       AND legal_url LIKE 'https://%'
     ORDER BY zone, retailer
     LIMIT 1000`
  ).bind(horizonEnd, today).all();

  const zones = new Map();
  const paymentMethods = new Map();
  for (const row of results) {
    const payload = parseJsonColumn(row.payload_json, {});
    if (!zones.has(row.zone)) {
      zones.set(row.zone, {
        id: row.zone,
        label: typeof payload?.zone_label === 'string' && payload.zone_label.trim()
          ? payload.zone_label.trim()
          : row.zone,
      });
    }
    const ids = new Set([
      ...(Array.isArray(parseJsonColumn(row.payment_method_ids_json))
        ? parseJsonColumn(row.payment_method_ids_json) : []),
      ...(Array.isArray(payload?.required_payment_method_ids)
        ? payload.required_payment_method_ids : []),
    ]);
    const labels = payload?.payment_method_labels ?? {};
    for (const id of ids) {
      if (typeof id !== 'string' || !id.trim()) continue;
      const label = typeof labels[id] === 'string' && labels[id].trim()
        ? labels[id].trim()
        : id;
      paymentMethods.set(id, { id, label });
    }
  }
  return json({
    generated_at: new Date().toISOString(),
    zones: [...zones.values()],
    payment_methods: [...paymentMethods.values()],
    note: 'Se incluyen zonas y medios de pago de promociones verificadas vigentes hoy o que comienzan dentro de los próximos 6 días (horizonte de 7 días).',
  }, 200, { 'cache-control': 'public, max-age=60' });
}

async function listVerifiedPromotions(request, env) {
  if (!env.DB) return json({ error: 'La base D1 todavía no está configurada.' }, 503);
  const url = new URL(request.url);
  const zone = (url.searchParams.get('zona') ?? '').trim().toLowerCase();
  if (!zone || zone.length > 80 || !/^[a-z0-9_-]+$/.test(zone)) {
    return json({ error: 'Indicá una zona válida en el parámetro zona.' }, 400);
  }
  const now = new Date();
  const today = argentinaDate(now);
  const horizonEnd = argentinaDatePlusDays(6, now);
  const { results = [] } = await env.DB.prepare(
    `SELECT * FROM promotions
     WHERE zone = ? AND status = 'verified'
       AND valid_from IS NOT NULL AND valid_from <= ?
       AND valid_through IS NOT NULL AND valid_through >= ?
       AND verified_at IS NOT NULL
       AND source_url LIKE 'https://%'
       AND legal_url LIKE 'https://%'
     ORDER BY retailer, valid_from, id
     LIMIT 500`
  ).bind(zone, horizonEnd, today).all();
  return json({
    zone,
    generated_at: new Date().toISOString(),
    count: results.length,
    promotions: results.map(promotionRowToJson),
    note: 'Se publican promociones verificadas vigentes hoy o en algún momento de los próximos 6 días. La ausencia de resultados no significa que no existan promociones.',
  }, 200, { 'cache-control': 'public, max-age=60' });
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const radians = (degrees) => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) *
    Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function listBranches(request, env) {
  if (!env.DB) return json({ error: 'La base D1 todavía no está configurada.' }, 503);
  const url = new URL(request.url);
  const locality = (url.searchParams.get('localidad') ?? '').trim();
  const province = (url.searchParams.get('provincia') ?? '').trim();
  const postalCode = (url.searchParams.get('codigo_postal') ?? '')
    .trim().toUpperCase().replace(/\s+/g, '');
  const retailer = (url.searchParams.get('supermercado') ?? '').trim();
  const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') ?? '50') || 50));
  if (!locality && !province && !postalCode && !retailer) {
    return json({ error: 'Indicá al menos localidad, provincia, código postal o supermercado para consultar el directorio.' }, 400);
  }
  const allowedRetailers = BRANCH_RETAILERS;
  if (retailer && !allowedRetailers.includes(retailer)) {
    return json({ error: 'Supermercado no reconocido.', allowed: allowedRetailers }, 400);
  }
  const clauses = ["status = 'verified'", 'verified_at IS NOT NULL'];
  const values = [];
  if (locality) { clauses.push('lower(locality) = lower(?)'); values.push(locality); }
  if (province) { clauses.push('lower(province) = lower(?)'); values.push(province); }
  if (postalCode) {
    // Argentine CPA: the 4-digit postal code and the 5-character prefix
    // identify a broader area; the full 8-character CPA identifies the address.
    if (/^\d{4}$/.test(postalCode)) {
      clauses.push('(upper(postal_code) = ? OR substr(upper(postal_code), 2, 4) = ?)');
      values.push(postalCode, postalCode);
    } else if (/^[A-Z]\d{4}$/.test(postalCode)) {
      clauses.push('(upper(postal_code) = ? OR substr(upper(postal_code), 1, 5) = ?)');
      values.push(postalCode, postalCode);
    } else {
      clauses.push('upper(postal_code) = ?');
      values.push(postalCode);
    }
  }
  if (retailer) { clauses.push('retailer = ?'); values.push(retailer); }
  const result = await env.DB.prepare(
    `SELECT id, retailer, external_store_id, name, address, locality, province,
            postal_code, source_url, verified_at
     FROM retailer_branches
     WHERE ${clauses.join(' AND ')}
     ORDER BY retailer, locality, name
     LIMIT ?`
  ).bind(...values, limit).all();
  const branches = (result.results ?? []).map((row) => ({
    id: row.id, retailer: row.retailer, external_store_id: row.external_store_id,
    name: row.name, address: row.address, locality: row.locality,
    province: row.province, postal_code: row.postal_code,
    source_url: row.source_url, verified_at: row.verified_at,
  }));
  return json({
    generated_at: new Date().toISOString(),
    filters: { localidad: locality || null, provincia: province || null, codigo_postal: postalCode || null, supermercado: retailer || null },
    count: branches.length,
    branches,
    note: branches.length
      ? 'Solo se muestran sucursales verificadas. La presencia en el directorio no garantiza que el precio online coincida con el precio de salón.'
      : 'No hay sucursales verificadas para esos filtros. No se inventan resultados.',
  }, 200, { 'cache-control': 'public, max-age=60' });
}

async function listNearbyBranches(request, env) {
  if (!env.DB) return json({ error: 'La base D1 todavía no está configurada.' }, 503);
  const url = new URL(request.url);
  const rawLatitude = url.searchParams.get('lat');
  const rawLongitude = url.searchParams.get('lon');
  const latitude = rawLatitude == null || rawLatitude.trim() === '' ? NaN : Number(rawLatitude);
  const longitude = rawLongitude == null || rawLongitude.trim() === '' ? NaN : Number(rawLongitude);
  const radiusKm = Number(url.searchParams.get('radio_km') ?? '30');
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') ?? '20') || 20));
  const retailer = (url.searchParams.get('supermercado') ?? '').trim();
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      !Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 100) {
    return json({ error: 'Indicá latitud (-90 a 90), longitud (-180 a 180) y radio (1 a 100 km) válidos.' }, 400);
  }
  const allowedRetailers = BRANCH_RETAILERS;
  if (retailer && !allowedRetailers.includes(retailer)) {
    return json({ error: 'Supermercado no reconocido.', allowed: allowedRetailers }, 400);
  }
  const query = retailer
    ? env.DB.prepare(
      `SELECT id, retailer, external_store_id, name, address, locality, province,
              postal_code, latitude, longitude, source_url, verified_at
       FROM retailer_branches
       WHERE status = 'verified' AND verified_at IS NOT NULL
         AND latitude IS NOT NULL AND longitude IS NOT NULL
         AND retailer = ?
       LIMIT 5000`
    ).bind(retailer)
    : env.DB.prepare(
      `SELECT id, retailer, external_store_id, name, address, locality, province,
              postal_code, latitude, longitude, source_url, verified_at
       FROM retailer_branches
       WHERE status = 'verified' AND verified_at IS NOT NULL
         AND latitude IS NOT NULL AND longitude IS NOT NULL
       LIMIT 5000`
    );
  const { results = [] } = await query.all();
  const branches = results.map((row) => ({
    id: row.id,
    retailer: row.retailer,
    external_store_id: row.external_store_id,
    name: row.name,
    address: row.address,
    locality: row.locality,
    province: row.province,
    postal_code: row.postal_code,
    source_url: row.source_url,
    verified_at: row.verified_at,
    distance_km: Number(distanceKm(latitude, longitude, row.latitude, row.longitude).toFixed(2)),
  })).filter((branch) => branch.distance_km <= radiusKm)
    .sort((a, b) => a.distance_km - b.distance_km)
    .slice(0, limit);
  return json({
    generated_at: new Date().toISOString(),
    radius_km: radiusKm,
    count: branches.length,
    branches,
    note: branches.length
      ? 'Solo se muestran sucursales verificadas con coordenadas confirmadas.'
      : 'Todavía no hay sucursales verificadas con coordenadas dentro de este radio. No se inventan ubicaciones.',
  }, 200, { 'cache-control': 'private, max-age=60' });
}

async function ingestBranches(request, env) {
  if (!env.DB) return json({ error: 'La base D1 todavía no está configurada.' }, 503);
  const authorization = request.headers.get('authorization') ?? '';
  if (!env.PROMOTIONS_TOKEN || authorization !== `Bearer ${env.PROMOTIONS_TOKEN}`) {
    return json({ error: 'No autorizado.' }, 401);
  }
  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
    return json({ error: 'El cuerpo debe ser application/json.' }, 415);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }
  const records = Array.isArray(body) ? body : body?.branches;
  if (!Array.isArray(records) || records.length === 0 || records.length > 500) {
    return json({ error: 'Enviá entre 1 y 500 sucursales en un array branches.' }, 400);
  }
  const allowedRetailers = BRANCH_RETAILERS;
  const statements = [];
  for (const item of records) {
    const hasCoordinates = item?.latitude != null || item?.longitude != null;
    const coordinatesValid = !hasCoordinates ||
      (Number.isFinite(item.latitude) && item.latitude >= -90 && item.latitude <= 90 &&
       Number.isFinite(item.longitude) && item.longitude >= -180 && item.longitude <= 180);
    if (!item || typeof item !== 'object' ||
        typeof item.id !== 'string' || !item.id.trim() ||
        !allowedRetailers.includes(item.retailer) ||
        typeof item.name !== 'string' || !item.name.trim() ||
        typeof item.address !== 'string' || !item.address.trim() ||
        typeof item.locality !== 'string' || !item.locality.trim() ||
        typeof item.province !== 'string' || !item.province.trim() ||
        typeof item.source_url !== 'string' || !/^https:\/\//i.test(item.source_url) ||
        !coordinatesValid) {
      return json({ error: 'Cada sucursal requiere id, supermercado, nombre, dirección, localidad, provincia y fuente HTTPS; las coordenadas, si existen, deben ser válidas.' }, 400);
    }
    const payload = JSON.stringify(item);
    if (payload.length > 20000) return json({ error: 'Una sucursal supera el tamaño permitido.' }, 413);
    statements.push(env.DB.prepare(
      `INSERT INTO retailer_branches (
        id, retailer, external_store_id, name, address, locality, province,
        postal_code, latitude, longitude, source_url, observed_at, verified_at,
        status, payload_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'pending_review', ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        retailer=excluded.retailer, external_store_id=excluded.external_store_id,
        name=excluded.name, address=excluded.address, locality=excluded.locality,
        province=excluded.province, postal_code=excluded.postal_code,
        latitude=excluded.latitude, longitude=excluded.longitude,
        source_url=excluded.source_url, observed_at=excluded.observed_at,
        verified_at=NULL, status='pending_review',
        payload_json=excluded.payload_json, updated_at=CURRENT_TIMESTAMP`
    ).bind(
      item.id.trim(), item.retailer, item.external_store_id ?? null,
      item.name.trim(), item.address.trim(), item.locality.trim(), item.province.trim(),
      item.postal_code ?? null, hasCoordinates ? item.latitude : null,
      hasCoordinates ? item.longitude : null, item.source_url,
      item.observed_at ?? new Date().toISOString(), payload
    ));
  }
  await env.DB.batch(statements);
  return json({ status: 'accepted_for_review', received: statements.length, published: 0 });
}


async function getCatalogMemory(db, retailer, ean) {
  if (!db || !retailer || !ean) return null;
  try {
    return await db.prepare(
      `SELECT retailer, ean, external_product_id, external_item_id, product_url,
              canonical_name, brand, variant, image_url, last_query, last_price,
              stock, successful_lookups, last_seen_at
       FROM product_catalog_memory WHERE retailer = ? AND ean = ? LIMIT 1`
    ).bind(retailer, ean).first();
  } catch {
    // Memory is an optimization. A missing migration must never break live search.
    return null;
  }
}

async function rememberCatalogOffers(db, retailer, offers, query) {
  if (!db || !Array.isArray(offers) || offers.length === 0) return 0;
  const statements = [];
  for (const offer of offers) {
    const ean = String(offer.ean ?? '').trim();
    if (!/^\d{8,14}$/.test(ean) || !Number.isFinite(offer.price) || offer.price <= 0) continue;
    if (offer.url) {
      try {
        if (new URL(offer.url).protocol !== 'https:') continue;
      } catch { continue; }
    }
    const lastQuery = /^\d{8,14}$/.test(query)
      ? (offer.name || ean)
      : query;
    statements.push(db.prepare(
      `INSERT INTO product_catalog_memory (
        retailer, ean, external_product_id, external_item_id, product_url,
        canonical_name, brand, variant, image_url, last_query, last_price,
        stock, first_seen_at, last_seen_at, successful_lookups
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 1)
      ON CONFLICT(retailer, ean) DO UPDATE SET
        external_product_id = COALESCE(excluded.external_product_id, product_catalog_memory.external_product_id),
        external_item_id = COALESCE(excluded.external_item_id, product_catalog_memory.external_item_id),
        product_url = COALESCE(excluded.product_url, product_catalog_memory.product_url),
        canonical_name = excluded.canonical_name,
        brand = COALESCE(excluded.brand, product_catalog_memory.brand),
        variant = COALESCE(excluded.variant, product_catalog_memory.variant),
        image_url = COALESCE(excluded.image_url, product_catalog_memory.image_url),
        last_query = excluded.last_query,
        last_price = excluded.last_price,
        stock = excluded.stock,
        last_seen_at = CURRENT_TIMESTAMP,
        successful_lookups = product_catalog_memory.successful_lookups + 1`
    ).bind(
      retailer, ean, offer.externalProductId ?? null, offer.externalItemId ?? null,
      offer.url ?? null, String(offer.name ?? 'Producto'), offer.brand ?? null,
      offer.variant ?? null, offer.image ?? null, lastQuery, offer.price,
      Number.isFinite(offer.stock) ? offer.stock : null
    ));
  }
  if (statements.length) {
    try { await db.batch(statements); } catch {
      // Live prices remain available even if optional memory persistence fails.
    }
  }
  return statements.length;
}

const CATALOG_HARVEST_DOMAINS = Object.freeze({
  Carrefour: 'www.carrefour.com.ar',
  Jumbo: 'www.jumbo.com.ar',
  Disco: 'www.disco.com.ar',
  Vea: 'www.vea.com.ar',
  DIA: 'diaonline.supermercadosdia.com.ar',
  'ChangoMás': 'www.masonline.com.ar',
});

async function ingestCatalogObservations(request, env) {
  if (!env.DB) return json({ error: 'La base de observaciones de catálogo no está disponible.' }, 503);
  const authorization = request.headers.get('authorization') ?? '';
  const bearerAuthorized = Boolean(env.PROMOTIONS_TOKEN) &&
    authorization === `Bearer ${env.PROMOTIONS_TOKEN}`;
  const oidcToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const oidcAuthorized = !bearerAuthorized && oidcToken
    ? await verifyGitHubActionsOidc(oidcToken)
    : false;
  if (!bearerAuthorized && !oidcAuthorized) return json({ error: 'No autorizado.' }, 401);
  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
    return json({ error: 'El cuerpo debe ser application/json.' }, 415);
  }

  let body;
  try { body = await request.json(); } catch { return json({ error: 'JSON inválido.' }, 400); }
  const retailer = String(body?.retailer ?? '').trim();
  const domain = CATALOG_HARVEST_DOMAINS[retailer];
  const runId = String(body?.runId ?? '');
  const sourceUrl = (() => { try { return new URL(body?.sourceUrl); } catch { return null; } })();
  const products = body?.products;
  const finalChunk = body?.finalChunk === true;
  const status = body?.status === 'partial_with_errors' ? 'partial_with_errors' : 'partial_sampled';
  const boundedInt = (value, max) => Number.isInteger(value) && value >= 0 && value <= max ? value : 0;

  if (!domain || !/^[A-Za-z0-9_-]{8,120}$/.test(runId) ||
      sourceUrl?.protocol !== 'https:' || sourceUrl.hostname !== domain ||
      !Array.isArray(products) || products.length > 40 ||
      (products.length === 0 && !finalChunk)) {
    return json({ error: 'Lote inválido: supermercado habilitado, runId, fuente HTTPS oficial y hasta 40 productos requeridos.' }, 400);
  }

  const categoryOffset = boundedInt(body.categoryOffset, 100000);
  const categoryWindow = Array.isArray(body.sampledCategories)
    ? body.sampledCategories.slice(0, 12).filter((item) =>
      item && typeof item.id === 'string' && item.id.length <= 100 &&
      typeof item.name === 'string' && item.name.length <= 200).map((item) => ({
      id: item.id, name: item.name,
      priorityScore: Number.isFinite(item.priorityScore) ? item.priorityScore : null,
      priorityReasons: Array.isArray(item.priorityReasons)
        ? item.priorityReasons.filter((reason) => typeof reason === 'string').slice(0, 10) : [],
      observedProducts: boundedInt(item.observedProducts, 1000000),
    }))
    : [];
  const failures = Array.isArray(body.failures)
    ? body.failures.slice(0, 12).filter((item) =>
      item && typeof item.category === 'string' && item.category.length <= 200 &&
      (item.categoryId == null || (typeof item.categoryId === 'string' && item.categoryId.length <= 100)) &&
      Number.isInteger(item.page) && item.page > 0 &&
      typeof item.error === 'string').map((item) => ({
        categoryId: item.categoryId ?? null, category: item.category, page: item.page, error: item.error.slice(0, 300),
      }))
    : [];
  const runMetadata = JSON.stringify({
    categoryOffset,
    leafCategoriesAvailable: boundedInt(body.leafCategoriesAvailable, 100000),
    categoriesRemainingAfterSample: boundedInt(body.categoriesRemainingAfterSample, 100000),
    sampledCategories: categoryWindow,
    categoryPriorities: Array.isArray(body.categoryPriorities)
      ? body.categoryPriorities.slice(0, 12).filter((item) => item && typeof item.id === 'string')
      : [],
    failures,
  });
  const statements = [env.DB.prepare(
    `INSERT OR IGNORE INTO catalog_harvest_runs
      (id, retailer, source_url, status, coverage, complete, categories_discovered,
       categories_sampled, pages_fetched, product_count, failure_count, payload_json)
     VALUES (?, ?, ?, 'running', 'partial_observed', 0, 0, 0, 0, 0, 0, ?)`
  ).bind(runId, retailer, sourceUrl.href, runMetadata)];

  for (const item of products) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return json({ error: 'Producto inválido: se esperaba un objeto.' }, 400);
    }
    const ean = String(item.ean ?? '').trim();
    const productUrl = item?.product_url
      ? (() => { try { return new URL(item.product_url); } catch { return null; } })()
      : null;
    if (!/^\d{8,14}$/.test(ean) || /^0+$/.test(ean) ||
        (item.product_url && (productUrl?.protocol !== 'https:' ||
          !(productUrl.hostname === domain || productUrl.hostname.endsWith('.' + domain)))) ||
        [item.name, item.brand, item.variant, item.category_id, item.category_name,
          item.product_id, item.item_id].some((value) => value != null &&
          (typeof value !== 'string' || value.length > 500))) {
      return json({ error: 'Producto inválido: EAN, metadatos o URL fuera del dominio oficial.' }, 400);
    }
    const clean = {
      ean,
      product_id: item.product_id ?? null,
      item_id: item.item_id ?? null,
      name: item.name ?? null,
      brand: item.brand ?? null,
      variant: item.variant ?? null,
      category_id: item.category_id ?? null,
      category_name: item.category_name ?? null,
      product_url: productUrl?.href ?? null,
    };
    const productJson = JSON.stringify(clean);
    statements.push(env.DB.prepare(
      `INSERT INTO catalog_harvest_products
        (retailer, ean, external_product_id, external_item_id, canonical_name, brand,
         variant, category_id, category_name, product_url, source_url, last_run_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(retailer, ean) DO UPDATE SET
         external_product_id=COALESCE(excluded.external_product_id, catalog_harvest_products.external_product_id),
         external_item_id=COALESCE(excluded.external_item_id, catalog_harvest_products.external_item_id),
         canonical_name=COALESCE(excluded.canonical_name, catalog_harvest_products.canonical_name),
         brand=COALESCE(excluded.brand, catalog_harvest_products.brand),
         variant=COALESCE(excluded.variant, catalog_harvest_products.variant),
         category_id=COALESCE(excluded.category_id, catalog_harvest_products.category_id),
         category_name=COALESCE(excluded.category_name, catalog_harvest_products.category_name),
         product_url=COALESCE(excluded.product_url, catalog_harvest_products.product_url),
         source_url=excluded.source_url,
         seen_count=catalog_harvest_products.seen_count +
           CASE WHEN catalog_harvest_products.last_run_id <> excluded.last_run_id THEN 1 ELSE 0 END,
         last_run_id=excluded.last_run_id, last_seen_at=CURRENT_TIMESTAMP`
    ).bind(retailer, ean, clean.product_id, clean.item_id, clean.name, clean.brand,
      clean.variant, clean.category_id, clean.category_name, clean.product_url, sourceUrl.href, runId));
    statements.push(env.DB.prepare(
      `INSERT OR IGNORE INTO catalog_harvest_observations
        (retailer, ean, run_id, product_json) VALUES (?, ?, ?, ?)`
    ).bind(retailer, ean, runId, productJson));
  }

  statements.push(env.DB.prepare(
    `UPDATE catalog_harvest_runs SET
       status = ?, coverage = 'partial_observed', complete = 0,
       categories_discovered = MAX(categories_discovered, ?),
       categories_sampled = MAX(categories_sampled, ?),
       pages_fetched = MAX(pages_fetched, ?),
       failure_count = MAX(failure_count, ?),
       product_count = (SELECT COUNT(*) FROM catalog_harvest_observations WHERE run_id = ?),
       payload_json = ?,
       completed_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE completed_at END
     WHERE id = ?`
  ).bind(finalChunk ? status : 'running',
    boundedInt(body.categoriesDiscovered, 100000),
    boundedInt(body.categoriesSampled, 10000),
    boundedInt(body.pagesFetched, 100000),
    boundedInt(body.failureCount, 10000), runId, runMetadata,
    finalChunk ? 1 : 0, runId));

  try {
    await env.DB.batch(statements);
    const saved = await env.DB.prepare(
      'SELECT product_count FROM catalog_harvest_runs WHERE id = ?'
    ).bind(runId).first();
    return json({
      status: finalChunk ? status : 'chunk_saved',
      retailer, runId, received: products.length,
      uniqueProductsInRun: Number(saved?.product_count ?? 0),
      complete: false, promotionsEnabled: false,
    }, 202, { 'cache-control': 'no-store' });
  } catch {
    return json({ error: 'No se pudo guardar el lote de observaciones.' }, 503);
  }
}

async function listCatalogHarvestCoverage(request, env) {
  if (!env.DB) return json({ error: 'La base de observaciones de catálogo no está disponible.' }, 503);
  const retailer = (new URL(request.url).searchParams.get('supermercado') ?? '').trim();
  if (retailer && !CATALOG_HARVEST_DOMAINS[retailer]) {
    return json({ error: 'Supermercado no habilitado para esta cobertura.' }, 400);
  }
  try {
    const query = retailer
      ? env.DB.prepare(`SELECT retailer, COUNT(*) AS product_count,
          COUNT(DISTINCT brand) AS brand_count, COUNT(DISTINCT category_name) AS category_count,
          MAX(last_seen_at) AS last_seen_at
        FROM catalog_harvest_products WHERE retailer = ? GROUP BY retailer`).bind(retailer)
      : env.DB.prepare(`SELECT retailer, COUNT(*) AS product_count,
          COUNT(DISTINCT brand) AS brand_count, COUNT(DISTINCT category_name) AS category_count,
          MAX(last_seen_at) AS last_seen_at
        FROM catalog_harvest_products GROUP BY retailer`);
    const runsQuery = retailer
      ? env.DB.prepare(`SELECT id, retailer, status, categories_discovered, categories_sampled,
          pages_fetched, product_count, failure_count, started_at, completed_at, payload_json
        FROM catalog_harvest_runs WHERE retailer = ?
        ORDER BY started_at DESC LIMIT 20`).bind(retailer)
      : env.DB.prepare(`SELECT id, retailer, status, categories_discovered, categories_sampled,
          pages_fetched, product_count, failure_count, started_at, completed_at, payload_json
        FROM catalog_harvest_runs ORDER BY started_at DESC LIMIT 100`);
    const categoryQuery = retailer
      ? env.DB.prepare(`SELECT category_id, category_name, COUNT(DISTINCT ean) AS product_count,
          MAX(last_seen_at) AS last_seen_at
        FROM catalog_harvest_products WHERE retailer = ?
        GROUP BY category_id, category_name`).bind(retailer)
      : env.DB.prepare(`SELECT retailer, category_id, category_name,
          COUNT(DISTINCT ean) AS product_count, MAX(last_seen_at) AS last_seen_at
        FROM catalog_harvest_products GROUP BY retailer, category_id, category_name`);
    const [{ results = [] }, { results: runRows = [] }, { results: categoryRows = [] }] = await Promise.all([
      query.all(), runsQuery.all(), categoryQuery.all(),
    ]);
    const runs = runRows.map((row) => {
      let metadata = {};
      try { metadata = JSON.parse(row.payload_json ?? '{}'); } catch { metadata = {}; }
      return {
        id: row.id, retailer: row.retailer, status: row.status,
        categoriesDiscovered: Number(row.categories_discovered ?? 0),
        categoriesSampled: Number(row.categories_sampled ?? 0),
        pagesFetched: Number(row.pages_fetched ?? 0),
        productsObserved: Number(row.product_count ?? 0),
        failures: Number(row.failure_count ?? 0),
        startedAt: row.started_at ?? null, completedAt: row.completed_at ?? null,
        categoryOffset: Number(metadata.categoryOffset ?? 0),
        leafCategoriesAvailable: Number(metadata.leafCategoriesAvailable ?? 0),
        categoriesRemainingAfterSample: Number(metadata.categoriesRemainingAfterSample ?? 0),
        sampledCategories: Array.isArray(metadata.sampledCategories) ? metadata.sampledCategories : [],
        categoryPriorities: Array.isArray(metadata.categoryPriorities) ? metadata.categoryPriorities : [],
        failureDetails: Array.isArray(metadata.failures) ? metadata.failures : [],
      };
    });
    const latestByRetailer = new Map();
    for (const run of runs) if (!latestByRetailer.has(run.retailer)) latestByRetailer.set(run.retailer, run);
    const retailerNames = retailer ? [retailer] : Object.keys(CATALOG_HARVEST_DOMAINS);
    const aggregatesByRetailer = new Map(results.map((item) => [item.retailer, item]));
    const retailers = retailerNames.map((name) => {
      const aggregate = aggregatesByRetailer.get(name);
      return {
        retailer: name,
        product_count: Number(aggregate?.product_count ?? 0),
        brand_count: Number(aggregate?.brand_count ?? 0),
        category_count: Number(aggregate?.category_count ?? 0),
        last_seen_at: aggregate?.last_seen_at ?? null,
        latestRun: latestByRetailer.get(name) ?? null,
        recentRuns: runs.filter((run) => run.retailer === name).slice(0, 10),
        categoryCoverage: categoryRows
          .filter((item) => !item.retailer || item.retailer === name)
          .map((item) => ({
            id: item.category_id == null ? null : String(item.category_id),
            name: item.category_name ?? null,
            product_count: Number(item.product_count ?? 0),
            last_seen_at: item.last_seen_at ?? null,
          }))
          .filter((item) => item.id),
        coverageStatus: aggregate ? 'observed_partial' : 'not_observed_yet',
      };
    });
    return json({
      coverage: 'partial_observed', complete: false, promotionsEnabled: false,
      retailers, runs,
      note: 'La cobertura refleja únicamente productos observados en muestras públicas. Las ventanas y fallos describen solo ejecuciones registradas; no equivalen al surtido completo y no habilitan promociones automáticamente.',
    }, 200, { 'cache-control': 'private, max-age=60' });
  } catch {
    return json({ error: 'No se pudo consultar la cobertura de catálogo.' }, 503);
  }
}

async function listPromotionScopeCatalog(request, env) {
  if (!env.DB) return json({ error: 'La memoria de catálogo todavía no está disponible.' }, 503);
  const retailer = (new URL(request.url).searchParams.get('supermercado') ?? '').trim();
  if (!STORES.some((store) => store.name === retailer)) {
    return json({ error: 'Indicá un supermercado habilitado para este catálogo.' }, 400);
  }
  try {
    const [memory, harvested] = await Promise.all([
      env.DB.prepare(
        `SELECT ean, canonical_name, brand, variant, last_seen_at
         FROM product_catalog_memory WHERE retailer = ? ORDER BY last_seen_at DESC LIMIT 5000`
      ).bind(retailer).all(),
      env.DB.prepare(
        `SELECT ean, external_product_id, external_item_id, canonical_name, brand, variant,
                category_id, category_name, product_url, last_seen_at
         FROM catalog_harvest_products WHERE retailer = ? ORDER BY last_seen_at DESC LIMIT 5000`
      ).bind(retailer).all(),
    ]);
    const byEan = new Map();
    for (const item of [...(memory.results ?? []), ...(harvested.results ?? [])]) {
      const previous = byEan.get(item.ean) ?? {};
      byEan.set(item.ean, {
        ean: item.ean,
        name: item.canonical_name ?? previous.name ?? null,
        brand: item.brand ?? previous.brand ?? null,
        variant: item.variant ?? previous.variant ?? null,
        category_id: item.category_id ?? previous.category_id ?? null,
        category_name: item.category_name ?? previous.category_name ?? null,
        product_id: item.external_product_id ?? previous.product_id ?? null,
        item_id: item.external_item_id ?? previous.item_id ?? null,
        product_url: item.product_url ?? previous.product_url ?? null,
        last_seen_at: item.last_seen_at ?? previous.last_seen_at ?? null,
      });
    }
    const products = [...byEan.values()].slice(0, 5000);
    return json({
      retailer, coverage: 'observed_search_and_harvest',
      complete: false, count: products.length, products,
      note: 'Catálogo parcial compuesto por productos observados en búsquedas y muestras públicas. No representa el surtido completo ni habilita promociones por sí solo.',
    }, 200, { 'cache-control': 'private, max-age=60' });
  } catch {
    return json({ error: 'No se pudo consultar la memoria de catálogo.' }, 503);
  }
}

async function listCatalogMemory(request, env) {
  if (!env.DB) return json({ error: 'La memoria de catálogo todavía no está disponible.' }, 503);
  const url = new URL(request.url);
  const ean = (url.searchParams.get('ean') ?? '').trim();
  const retailer = (url.searchParams.get('supermercado') ?? '').trim();
  if (!/^\d{8,14}$/.test(ean) || !retailer || ![...STORES.map((item) => item.name), 'Coto'].includes(retailer)) {
    return json({ error: 'Indicá un EAN válido y un supermercado reconocido.' }, 400);
  }
  const memory = await getCatalogMemory(env.DB, retailer, ean);
  return json({
    retailer, ean, found: Boolean(memory),
    memory: memory ? {
      external_product_id: memory.external_product_id,
      external_item_id: memory.external_item_id,
      product_url: memory.product_url,
      canonical_name: memory.canonical_name,
      brand: memory.brand,
      variant: memory.variant,
      image_url: memory.image_url,
      last_query: memory.last_query,
      last_price: memory.last_price,
      stock: memory.stock,
      successful_lookups: memory.successful_lookups,
      last_seen_at: memory.last_seen_at,
    } : null,
  }, 200, { 'cache-control': 'private, max-age=0, no-store' });
}

async function fetchVtexRememberedProduct(store, memory, ean) {
  if (!memory?.external_product_id) return null;
  try {
    const url = new URL('/api/catalog_system/pub/products/search', `https://${store.domain}`);
    url.searchParams.set('fq', `productId:${memory.external_product_id}`);
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'ComparadorInteligenteSearchProbe/1.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) return null;
    const products = await response.json();
    const offers = vtexProducts(products, store.name, store.domain)
      .filter((offer) => offer.ean === ean);
    return offers.length ? {
      store: store.name, ok: true, status: response.status, offers,
      searchStrategy: 'remembered_product_id',
    } : null;
  } catch {
    return null;
  }
}

let githubJwksCache = null;
let githubJwksFetchedAt = 0;

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function verifyGitHubActionsOidc(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const header = decodeJwtPart(parts[0]);
    const claims = decodeJwtPart(parts[1]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false;

    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== 'https://token.actions.githubusercontent.com' ||
        !(claims.aud === 'comparador-promotions-ingest' ||
          (Array.isArray(claims.aud) && claims.aud.includes('comparador-promotions-ingest'))) ||
        !Number.isFinite(claims.exp) || claims.exp <= now ||
        !Number.isFinite(claims.iat) || claims.iat > now + 60 || now - claims.iat > 600 ||
        (claims.nbf != null && claims.nbf > now + 60) ||
        claims.repository !== 'arieltorres3175-boop/comparador' ||
        claims.repository_owner !== 'arieltorres3175-boop' ||
        !['refs/heads/feat/buscador-supermercados-mvp', 'refs/heads/feat/persistent-shopping-profile', 'refs/heads/feat/fase-1a-preferencias-y-membresias', 'refs/heads/main'].includes(claims.ref) ||
        ![
          'arieltorres3175-boop/comparador/.github/workflows/collect-carrefour-promotions.yml@refs/heads/feat/buscador-supermercados-mvp',
          'arieltorres3175-boop/comparador/.github/workflows/collect-carrefour-promotions.yml@refs/heads/main',
          'arieltorres3175-boop/comparador/.github/workflows/collect-official-promotions.yml@refs/heads/feat/persistent-shopping-profile',
          'arieltorres3175-boop/comparador/.github/workflows/collect-official-promotions.yml@refs/heads/main',
          'arieltorres3175-boop/comparador/.github/workflows/harvest-observed-catalog.yml@refs/heads/feat/fase-1a-preferencias-y-membresias',
        ].includes(claims.workflow_ref) ||
        ![
          'repo:arieltorres3175-boop/comparador:ref:refs/heads/feat/buscador-supermercados-mvp',
          'repo:arieltorres3175-boop/comparador:ref:refs/heads/feat/persistent-shopping-profile',
          'repo:arieltorres3175-boop/comparador:ref:refs/heads/feat/fase-1a-preferencias-y-membresias',
          'repo:arieltorres3175-boop/comparador:ref:refs/heads/main',
        ].includes(claims.sub) ||
        !['schedule', 'workflow_dispatch', 'push'].includes(claims.event_name)) return false;

    if (!githubJwksCache || Date.now() - githubJwksFetchedAt > 10 * 60 * 1000) {
      const response = await fetch('https://token.actions.githubusercontent.com/.well-known/jwks', {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return false;
      githubJwksCache = await response.json();
      githubJwksFetchedAt = Date.now();
    }
    let jwk = githubJwksCache.keys?.find((key) => key.kid === header.kid && key.kty === 'RSA');
    // GitHub can rotate signing keys while this isolate still has a fresh JWKS
    // cache. Refresh once on an unknown kid before rejecting an otherwise valid token.
    if (!jwk) {
      const response = await fetch('https://token.actions.githubusercontent.com/.well-known/jwks', {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return false;
      githubJwksCache = await response.json();
      githubJwksFetchedAt = Date.now();
      jwk = githubJwksCache.keys?.find((key) => key.kid === header.kid && key.kty === 'RSA');
    }
    if (!jwk) return false;
    const publicKey = await crypto.subtle.importKey(
      'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
    );
    const signature = decodeBase64Url(parts[2]);
    const signingInput = new TextEncoder().encode(parts[0] + '.' + parts[1]);
    let verified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, signature, signingInput);
    // A key id can remain the same in isolated tests or during an unusual key
    // rollover. If the cached key fails verification, refresh JWKS once and retry.
    if (!verified) {
      const response = await fetch('https://token.actions.githubusercontent.com/.well-known/jwks', {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return false;
      githubJwksCache = await response.json();
      githubJwksFetchedAt = Date.now();
      const refreshedJwk = githubJwksCache.keys?.find((key) => key.kid === header.kid && key.kty === 'RSA');
      if (!refreshedJwk) return false;
      const refreshedKey = await crypto.subtle.importKey(
        'jwk', refreshedJwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
      );
      verified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', refreshedKey, signature, signingInput);
    }
    return verified;
  } catch {
    return false;
  }
}

async function listDuePromotionSources(request, env) {
  if (!env.DB) return json({ error: 'La base D1 todavía no está configurada.' }, 503);
  const authorization = request.headers.get('authorization') ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token || !(await verifyGitHubActionsOidc(token))) return json({ error: 'No autorizado.' }, 401);
  const url = new URL(request.url);
  const retailer = (url.searchParams.get('retailer') ?? 'Carrefour').trim();
  const allowedRetailers = [
    'Carrefour', 'Jumbo', 'Disco', 'Vea', 'Coto', 'ChangoMás', 'DIA',
    'La Anónima', 'Libertad', 'Cooperativa Obrera', 'Toledo', 'Átomo',
    'El Nene', 'MaxiConsumo', 'Makro', 'Vital', 'Diarco', 'Yaguar', 'Nini',
  ];
  if (!allowedRetailers.includes(retailer)) return json({ error: 'Supermercado no reconocido.' }, 400);
  const today = argentinaDate();
  const due = await env.DB.prepare(
    `SELECT id, retailer, zone, section_key, source_url, next_check_at,
            valid_through, last_checked_at, recurrence_json, check_reason, payload_json
     FROM promotion_source_schedule
     WHERE retailer = ? AND status = 'active' AND next_check_at <= ?
     ORDER BY next_check_at, section_key
     LIMIT 25`
  ).bind(retailer, today).all();
  const count = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM promotion_source_schedule WHERE retailer = ? AND status = 'active'`
  ).bind(retailer).first();
  return json({
    checked_on: today,
    due_count: due.results?.length ?? 0,
    bootstrap_required: Number(count?.total ?? 0) === 0,
    sources: (due.results ?? []).map((row) => ({
      id: row.id, retailer: row.retailer, zone: row.zone,
      zone_label: parseJsonColumn(row.payload_json, {})?.zone_label ?? row.zone,
      section_key: row.section_key, source_url: row.source_url,
      next_check_at: row.next_check_at, valid_through: row.valid_through,
      last_checked_at: row.last_checked_at,
      recurrences: parseJsonColumn(row.recurrence_json),
      check_reason: row.check_reason,
    })),
    note: 'Solo se devuelven fuentes cuya próxima revisión ya venció. Esta consulta no visita supermercados.',
  }, 200, { 'cache-control': 'no-store' });
}

async function ingestPromotions(request, env) {
  if (!env.DB) return json({ error: 'La base D1 todavía no está configurada.' }, 503);
  const authorization = request.headers.get('authorization') ?? '';
  const bearerAuthorized = Boolean(env.PROMOTIONS_TOKEN) &&
    authorization === `Bearer ${env.PROMOTIONS_TOKEN}`;
  const oidcToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  const oidcAuthorized = !bearerAuthorized && oidcToken
    ? await verifyGitHubActionsOidc(oidcToken)
    : false;
  if (!bearerAuthorized && !oidcAuthorized) {
    return json({ error: 'No autorizado.' }, 401);
  }
  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
    return json({ error: 'El cuerpo debe ser application/json.' }, 415);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }
  const records = Array.isArray(body) ? body : Array.isArray(body?.promotions) ? body.promotions : [];
  const sources = Array.isArray(body?.sources) ? body.sources : [];
  if (!Array.isArray(records) || records.length > 200 || sources.length > 50 ||
      (records.length === 0 && sources.length === 0)) {
    return json({ error: 'Enviá hasta 200 promociones y hasta 50 fuentes; al menos una debe estar presente.' }, 400);
  }

  const statements = [];
  for (const item of records) {
    if (!item || typeof item !== 'object' ||
        typeof item.id !== 'string' || !item.id.trim() ||
        typeof item.retailer !== 'string' || !item.retailer.trim() ||
        typeof item.zone !== 'string' || !/^[a-z0-9_-]{1,80}$/.test(item.zone) ||
        typeof item.source_url !== 'string' || !/^https:\/\//i.test(item.source_url)) {
      return json({ error: 'Cada promoción requiere id, retailer, zone y source_url HTTPS válidos.' }, 400);
    }
    const jsonArray = (value) => JSON.stringify(Array.isArray(value) ? value : []);
    const payload = JSON.stringify(item);
    if (payload.length > 30000) return json({ error: 'Una promoción supera el tamaño permitido.' }, 413);
    statements.push(env.DB.prepare(
      `INSERT INTO promotions (
        id, retailer, zone, kind, mechanic, value, valid_from, valid_through,
        weekdays_json, store_ids_json, payment_method_ids_json, eans_json,
        excluded_eans_json, minimum_purchase_cents, cap_cents, cap_is_unlimited, cap_period_key,
        benefit_type, channel, branch_ids_json, membership_id, source_url,
        legal_url, observed_at, verified_at, status, payload_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'pending_review', ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        retailer=excluded.retailer, zone=excluded.zone, kind=excluded.kind,
        mechanic=excluded.mechanic, value=excluded.value,
        valid_from=excluded.valid_from, valid_through=excluded.valid_through,
        weekdays_json=excluded.weekdays_json, store_ids_json=excluded.store_ids_json,
        payment_method_ids_json=excluded.payment_method_ids_json, eans_json=excluded.eans_json,
        excluded_eans_json=excluded.excluded_eans_json,
        minimum_purchase_cents=excluded.minimum_purchase_cents, cap_cents=excluded.cap_cents,
        cap_is_unlimited=excluded.cap_is_unlimited, cap_period_key=excluded.cap_period_key, benefit_type=excluded.benefit_type,
        channel=excluded.channel, branch_ids_json=excluded.branch_ids_json,
        membership_id=excluded.membership_id, source_url=excluded.source_url,
        legal_url=excluded.legal_url, observed_at=excluded.observed_at,
        status='pending_review', payload_json=excluded.payload_json,
        updated_at=CURRENT_TIMESTAMP`
    ).bind(
      item.id.trim(), item.retailer.trim(), item.zone, item.kind ?? null,
      item.mechanic ?? null, Number.isFinite(Number(item.value)) ? Number(item.value) : null,
      item.valid_from ?? null, item.valid_through ?? null,
      jsonArray(item.weekdays), jsonArray(item.store_ids), jsonArray(item.payment_method_ids),
      jsonArray(item.eans), jsonArray(item.excluded_eans),
      Number.isSafeInteger(item.minimum_purchase_cents) ? item.minimum_purchase_cents : null,
      Number.isSafeInteger(item.cap_cents) ? item.cap_cents : null,
      item.cap_is_unlimited === true ? 1 : 0,
      item.cap_period_key ?? null, item.benefit_type ?? null, item.channel ?? null,
      jsonArray(item.branch_ids), item.membership_id ?? null, item.source_url,
      item.legal_url ?? null, item.observed_at ?? new Date().toISOString(), payload
    ));
  }

  const retailerHosts = {
    'Carrefour': ['carrefour.com.ar'], 'Jumbo': ['jumbo.com.ar'],
    'Disco': ['disco.com.ar'], 'Vea': ['vea.com.ar'],
    'DIA': ['supermercadosdia.com.ar'], 'ChangoMás': ['masonline.com.ar'],
    'Coto': ['cotodigital.com.ar', 'coto.com.ar'],
    // Official retailer sources already registered by the collector.
    'MaxiConsumo': ['maxiconsumo.com'],
    'Makro': ['makro.com.ar'],
    'La Anónima': ['laanonimaws.com'],
    'Cooperativa Obrera': ['cooperativaobrera.coop'],
    'Diarco': ['diarco.com.ar'],
    'Vital': ['vital.com.ar'],
    'Átomo': ['atomoconviene.com'],
    'Nini': ['nini.com.ar'],
    'Yaguar': ['yaguar.com.ar'],
    'El Nene': ['grupoelnene.com.ar'],
    'Toledo': ['toledodigital.com.ar'],
    'Libertad': ['hiperlibertad.com.ar'],
  };
  for (const source of sources) {
    let sourceUrl;
    try { sourceUrl = new URL(source?.source_url); } catch { sourceUrl = null; }
    const allowedHosts = retailerHosts[source?.retailer] ?? [];
    if (!source || typeof source !== 'object' ||
        typeof source.id !== 'string' || !source.id.trim() ||
        !allowedHosts.some((host) => sourceUrl?.protocol === 'https:' &&
          (sourceUrl.hostname === host || sourceUrl.hostname.endsWith('.' + host))) ||
        typeof source.zone !== 'string' || !/^[a-z0-9_-]{1,80}$/.test(source.zone) ||
        typeof source.section_key !== 'string' || !/^[a-z0-9_-]{1,80}$/.test(source.section_key) ||
        typeof source.next_check_at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(source.next_check_at)) {
      return json({ error: 'Cada fuente requiere id, supermercado, zona, sección, URL HTTPS permitida y próxima revisión YYYY-MM-DD.' }, 400);
    }
    const recurrence = JSON.stringify(Array.isArray(source.recurrences) ? source.recurrences : []);
    const payload = JSON.stringify(source);
    if (payload.length > 20000) return json({ error: 'Una fuente supera el tamaño permitido.' }, 413);
    statements.push(env.DB.prepare(
      `INSERT INTO promotion_source_schedule (
        id, retailer, zone, section_key, source_url, next_check_at, valid_through,
        last_checked_at, recurrence_json, check_reason, status, payload_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        retailer=excluded.retailer, zone=excluded.zone, section_key=excluded.section_key,
        source_url=excluded.source_url, next_check_at=excluded.next_check_at,
        valid_through=excluded.valid_through, last_checked_at=excluded.last_checked_at,
        recurrence_json=excluded.recurrence_json, check_reason=excluded.check_reason,
        status='active', payload_json=excluded.payload_json, updated_at=CURRENT_TIMESTAMP`
    ).bind(
      source.id.trim(), source.retailer, source.zone, source.section_key, source.source_url,
      source.next_check_at, source.valid_through ?? null, source.last_checked_at ?? null,
      recurrence, source.check_reason ?? 'unknown_validity_weekly_safety_refresh', payload
    ));
  }

  await env.DB.batch(statements);
  return json({ status: 'accepted_for_review', received: records.length, scheduled_sources: sources.length, published: 0 });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'Content-Type, Authorization',
          'access-control-max-age': '86400',
        },
      });
    }

    if (url.pathname === '/opciones-promociones' && request.method === 'GET') {
      return listPromotionOptions(request, env);
    }
    if (url.pathname === '/promociones' && request.method === 'GET') {
      return listVerifiedPromotions(request, env);
    }
    if (url.pathname === '/programacion-promos' && request.method === 'GET') {
      return listDuePromotionSources(request, env);
    }
    if (url.pathname === '/actualizar-promos' && request.method === 'POST') {
      return ingestPromotions(request, env);
    }
    if (url.pathname === '/sucursales' && request.method === 'GET') {
      return listBranches(request, env);
    }
    if (url.pathname === '/sucursales/cercanas' && request.method === 'GET') {
      return listNearbyBranches(request, env);
    }
    if (url.pathname === '/actualizar-sucursales' && request.method === 'POST') {
      return ingestBranches(request, env);
    }
    if (url.pathname === '/catalogo/observaciones' && request.method === 'POST') {
      return ingestCatalogObservations(request, env);
    }
    if (url.pathname === '/catalogo/cobertura' && request.method === 'GET') {
      return listCatalogHarvestCoverage(request, env);
    }
    if (url.pathname === '/catalogo/alcance-promos' && request.method === 'GET') {
      return listPromotionScopeCatalog(request, env);
    }
    if (url.pathname === '/catalogo/memoria' && request.method === 'GET') {
      return listCatalogMemory(request, env);
    }
    if (url.pathname === '/sepa/producto' && request.method === 'GET') {
      const ean = (url.searchParams.get('ean') ?? '').trim();
      const rawLatitude = url.searchParams.get('lat');
      const rawLongitude = url.searchParams.get('lng');
      const latitude = rawLatitude == null || rawLatitude.trim() === '' ? NaN : Number(rawLatitude);
      const longitude = rawLongitude == null || rawLongitude.trim() === '' ? NaN : Number(rawLongitude);
      const limit = Number(url.searchParams.get('limit') ?? '50');
      const offset = Number(url.searchParams.get('offset') ?? '0');
      if (!/^\d{8,14}$/.test(ean) || /^0+$/.test(ean) ||
          !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
          !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return json({
          error: 'Indicá un EAN válido y coordenadas lat/lng válidas para consultar Precios Claros.',
          source: 'SEPA',
        }, 400);
      }
      try {
        const result = await fetchPreciosClarosProduct({
          ean, latitude, longitude, limit, offset,
        });
        return json(result, 200, {
          'cache-control': 'private, max-age=30',
        });
      } catch (error) {
        return json({
          error: error instanceof Error ? error.message : 'No se pudo consultar Precios Claros.',
          source: 'SEPA',
        }, 502, { 'cache-control': 'no-store' });
      }
    }
    if (url.pathname === '/health') {
      return json({ ok: true, service: 'comparador-api', version: '0.3.0' });
    }
    if (url.pathname !== '/search' || request.method !== 'GET') {
      return json({ error: 'Usá GET /search?q=producto&store=Jumbo, GET /sepa/producto?ean=EAN&lat=LAT&lng=LNG o GET /health' }, 404);
    }

    const query = (url.searchParams.get('q') ?? '').trim();
    if (query.length < 2 || query.length > 80) {
      return json({ error: 'La búsqueda debe tener entre 2 y 80 caracteres.' }, 400);
    }
    const requestedStore = (url.searchParams.get('store') ?? '').trim();
    const store = STORES.find((item) => item.name === requestedStore);
    if (!store && requestedStore !== 'Coto') {
      return json({
        error: 'Indicá un supermercado válido en el parámetro store.',
        allowedStores: [...STORES.map((item) => item.name), 'Coto'],
      }, 400);
    }
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') ?? 50) || 50));

    const requestedEan = (url.searchParams.get('ean') ?? (/^\d{8,14}$/.test(query) ? query : '')).trim();
    const isBarcode = /^\d{8,14}$/.test(requestedEan);
    const cacheKey = new Request(request.url, { method: 'GET' });
    const cache = caches.default;
    // Barcode lookups are used by saved shopping lists and must always refresh
    // the live price; do not serve an older cached price for an exact product.
    if (!isBarcode) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set('access-control-allow-origin', '*');
        headers.set('x-comparador-cache', 'HIT');
        return new Response(cached.body, { status: cached.status, headers });
      }
    }

    const retailerName = store?.name ?? 'Coto';
    const memory = isBarcode ? await getCatalogMemory(env.DB, retailerName, requestedEan) : null;
    // Coto's catalogue is more reliable with the last confirmed product name;
    // VTEX stores can first resolve their remembered product ID.
    const liveQuery = !store && isBarcode && memory?.last_query
      ? memory.last_query
      : query;
    let result;
    if (store && isBarcode && memory?.external_product_id) {
      result = await fetchVtexRememberedProduct(store, memory, requestedEan);
    }
    if (!result) {
      result = store
        ? await searchVtex(store, liveQuery, limit)
        : await searchCoto(liveQuery, limit);
      if (store && isBarcode && memory?.last_query &&
          !result.offers?.some((offer) => offer.ean === requestedEan)) {
        const recovery = await searchVtex(store, memory.last_query, limit);
        if (recovery.ok && recovery.offers.some((offer) => offer.ean === requestedEan)) {
          result = { ...recovery, searchStrategy: 'remembered_query_recovery' };
        }
      }
    }
    let offers = result.offers;
    if (!/^\d{8,14}$/.test(query)) {
      const terms = searchTerms(query);
      offers = offers.filter((offer) => {
        const words = [offer.name, offer.brand ?? '', offer.variant ?? '']
          .join(' ')
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        if (!terms.every((term) => words.includes(term))) return false;
        if (terms.length === 1 && terms[0] === 'leche' &&
            words[0] === 'dulce' && words[1] === 'de') return false;
        return true;
      });
    }
    if (isBarcode) offers = offers.filter((offer) => offer.ean === requestedEan);
    const remembered = result.ok
      ? await rememberCatalogOffers(env.DB, retailerName, offers, query)
      : 0;
    const responseBody = {
      query,
      generatedAt: new Date().toISOString(),
      note: 'Precios publicados en catálogos online. La sucursal, canal de venta, stock y promociones pueden variar. Los productos solo se agrupan como iguales cuando coincide el EAN.',
      stores: [{ store: result.store, ok: result.ok, status: result.status, ...(result.error ? { error: result.error } : {}), ...(result.partial ? { partial: true, warning: result.warning } : {}), ...(result.searchStrategy ? { searchStrategy: result.searchStrategy } : {}), ...(result.recordsFiltered != null ? { recordsFiltered: result.recordsFiltered } : {}) }],
      products: groupByExactEan(offers),
      ...(remembered ? { catalogMemory: { updated: remembered } } : {}),
    };
    const response = json(responseBody, 200, {
      'x-comparador-cache': isBarcode ? 'BYPASS_EXACT_PRODUCT' : 'MISS',
      'cache-control': isBarcode ? 'private, max-age=0, no-store' : 'public, max-age=60',
    });
    // Never cache upstream failures or exact-product lookups: the latter must
    // refresh price and stock for saved shopping lists on every request.
    if (result.ok && !isBarcode) {
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
    }
    return response;
  },
};
