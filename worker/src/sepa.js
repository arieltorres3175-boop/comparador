const OFFICIAL_HOME = 'https://www.preciosclaros.gob.ar/index.html';
const BROWSER_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'accept-language': 'es-AR,es;q=0.9,en-US;q=0.8,en;q=0.7',
  'accept-encoding': 'identity',
};

function validEan(value) {
  return /^\d{8,14}$/.test(String(value ?? '').trim()) && !/^0+$/.test(String(value ?? '').trim());
}

function validCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function numberOrNull(value) {
  if (value == null || String(value).trim() === '') return null;
  const number = Number(String(value).trim().replace(',', '.'));
  return Number.isFinite(number) ? number : null;
}

function classifyChannel(type) {
  const normalized = String(type ?? '').trim().toLocaleLowerCase('es-AR');
  if (normalized === 'web') return 'online';
  if (['hipermercado', 'supermercado', 'autoservicio', 'tradicional'].includes(normalized)) {
    return 'in_store';
  }
  return 'unknown';
}

async function officialApiConfig(fetchImpl) {
  // The official page keeps API_KEY and NEW_API_URL in public JavaScript
  // bundles, not necessarily in the HTML document itself. Discover both
  // from the current page on every lookup; never persist or log the key.
  const page = await fetchImpl(OFFICIAL_HOME, {
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(15000),
  });
  if (!page.ok) throw new Error(`Precios Claros respondió HTTP ${page.status} al consultar su página oficial.`);
  const html = await page.text();
  const scriptUrls = [...html.matchAll(/<script\\b[^>]*\\bsrc\\s*=\\s*(['"])(.*?)\\1/gi)]
    .map((match) => {
      const src = match[2].replace(/&amp;/gi, '&');
      try { return new URL(src, OFFICIAL_HOME).toString(); } catch { return null; }
    })
    .filter((url) => url && new URL(url).protocol === 'https:')
    .slice(0, 20);

  const scriptSources = await Promise.all(scriptUrls.map(async (url) => {
    try {
      const response = await fetchImpl(url, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(15000),
      });
      return response.ok ? await response.text() : '';
    } catch {
      // Third-party assets (maps, analytics, captcha) are not required.
      return '';
    }
  }));
  const source = [html, ...scriptSources].join('\\n').replace(/\\\\\\//g, '/');
  const apiKey = source.match(/(?:var|let|const)\\s+API_KEY\\s*=\\s*['"]([^'"]+)['"]/i)?.[1];
  const apiBase = source.match(/(?:var|let|const|window\\.)\\s*NEW_API_URL\\s*=\\s*['"]([^'"]+)['"]/i)?.[1];
  if (!apiKey || !apiBase || !/^https:\\/\\//i.test(apiBase)) {
    throw new Error('No se pudo detectar la configuración pública de la API oficial de Precios Claros en sus recursos frontend.');
  }
  return { apiKey, apiBase: apiBase.replace(/\\/$/, '') };
}

function normalizeBranch(branch, product, observedAt) {
  const priceData = branch.preciosProducto ?? {};
  const retailer = branch.banderaDescripcion ?? branch.comercioRazonSocial ?? '';
  const branchId = [branch.comercioId, branch.banderaId, branch.id].join(':');
  const promo = (slot) => {
    const value = priceData[`promo${slot}`] ?? {};
    return {
      description: String(value.descripcion ?? '').trim() || null,
      price: numberOrNull(value.precio),
      priceWithTax: numberOrNull(value.precio_unitario_con_iva),
      priceWithoutTax: numberOrNull(value.precio_unitario_sin_iva),
      termsVerified: false,
    };
  };
  return {
    source: 'SEPA',
    sourceBranchId: branchId,
    retailer,
    retailerLegalName: branch.comercioRazonSocial ?? null,
    branchId: String(branch.id ?? ''),
    bannerId: String(branch.banderaId ?? ''),
    retailerId: String(branch.comercioId ?? ''),
    branchName: branch.sucursalNombre ?? '',
    branchType: branch.sucursalTipo ?? '',
    channel: classifyChannel(branch.sucursalTipo),
    address: branch.direccion ?? null,
    locality: branch.localidad ?? null,
    province: branch.provincia ?? null,
    latitude: numberOrNull(branch.lat),
    longitude: numberOrNull(branch.lng),
    distanceKm: numberOrNull(branch.distanciaNumero),
    ean: String(product.id),
    productName: product.nombre ?? null,
    brand: product.marca ?? null,
    presentation: product.presentacion ?? null,
    price: numberOrNull(priceData.precioLista),
    currency: 'ARS',
    promotions: [promo(1), promo(2)].filter((item) =>
      item.description || item.price != null || item.priceWithTax != null
    ),
    observedAt,
    sourceUpdatedToday: branch.actualizadoHoy === true,
    freshness: branch.actualizadoHoy === true ? 'updated_today' : 'not_updated_today',
    stock: 'not_reported',
  };
}

/**
 * Fetches the official Precios Claros exact-EAN price list near a coordinate.
 * The API key is discovered from the official public frontend and is never logged.
 */
export async function fetchPreciosClarosProduct({
  ean,
  latitude,
  longitude,
  limit = 50,
  offset = 0,
  observedAt = new Date().toISOString(),
}, { fetchImpl = globalThis.fetch } = {}) {
  const normalizedEan = String(ean ?? '').trim();
  if (!validEan(normalizedEan)) throw new Error('Indicá un EAN numérico válido de 8 a 14 dígitos.');
  if (!validCoordinates(latitude, longitude)) {
    throw new Error('Indicá latitud y longitud válidas para buscar sucursales cercanas.');
  }
  const pageSize = Math.max(1, Math.min(50, Math.trunc(Number(limit) || 50)));
  const pageOffset = Math.max(0, Math.min(5000, Math.trunc(Number(offset) || 0)));

  const { apiKey, apiBase } = await officialApiConfig(fetchImpl);
  const endpoint = `${apiBase}/producto`;
  const query = new URLSearchParams({
    limit: String(pageSize),
    offset: String(pageOffset),
    id_producto: normalizedEan,
    lat: String(latitude),
    lng: String(longitude),
  });
  const response = await fetchImpl(`${endpoint}?${query}`, {
    headers: {
      ...BROWSER_HEADERS,
      'x-api-key': apiKey,
      origin: 'https://www.preciosclaros.gob.ar',
      referer: OFFICIAL_HOME,
      'sec-ch-ua': '"Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
      'sec-fetch-dest': 'empty',
      'sec-fetch-mode': 'cors',
      'sec-fetch-site': 'cross-site',
      accept: 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    throw new Error(`La API oficial de Precios Claros respondió HTTP ${response.status}.`);
  }
  const payload = await response.json();
  const product = payload.producto;
  if (!product || String(product.id ?? '') !== normalizedEan) {
    return {
      source: 'SEPA',
      ean: normalizedEan,
      product: null,
      count: 0,
      total: Number(payload.total) || 0,
      branches: [],
      observedAt,
      note: 'La API oficial no devolvió una coincidencia exacta para ese EAN en esta consulta.',
    };
  }
  const branches = (Array.isArray(payload.sucursales) ? payload.sucursales : [])
    .map((branch) => normalizeBranch(branch, product, observedAt));
  return {
    source: 'SEPA',
    ean: normalizedEan,
    product: {
      ean: normalizedEan,
      name: product.nombre ?? null,
      brand: product.marca ?? null,
      presentation: product.presentacion ?? null,
    },
    count: branches.length,
    total: Number(payload.total) || branches.length,
    limit: pageSize,
    offset: pageOffset,
    branches,
    observedAt,
    note: 'Precios declarados por sucursal según Precios Claros. La presencia de un precio no confirma stock físico; actualizadoHoy informa actualización de la fuente, no inventario.',
  };
}

export { classifyChannel as classifyPreciosClarosChannel };
