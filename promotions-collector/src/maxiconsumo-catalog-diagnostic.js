const BASE_URL = 'https://www.maxiconsumo.com';
const ALLOWED_HOST = 'www.maxiconsumo.com';

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function stripHtml(html) {
  return decodeEntities(String(html ?? '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')).trim();
}

function parsePrice(value) {
  const raw = String(value ?? '').replace(/[^\d.,]/g, '').trim();
  if (!raw) return null;
  let normalized = raw;
  if (raw.includes(',') && raw.includes('.')) {
    normalized = raw.lastIndexOf(',') > raw.lastIndexOf('.')
      ? raw.replace(/\./g, '').replace(',', '.')
      : raw.replace(/,/g, '');
  } else if (raw.includes(',')) {
    normalized = raw.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    normalized = raw.replace(/\./g, '');
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function findProductBlocks(html) {
  const blocks = [];
  const openingTag = /<(li|div)\b[^>]*>/gi;
  let match;
  while ((match = openingTag.exec(html))) {
    const tag = match[1].toLowerCase();
    const classes = match[0].match(/\bclass\s*=\s*["']([^"']+)["']/i)?.[1] ?? '';
    if (!/(^|\s)(product-item|product-item-info)(\s|$)/i.test(classes)) continue;
    const start = match.index;
    const tokenPattern = new RegExp('<\\/?' + tag + '\\b[^>]*>', 'gi');
    tokenPattern.lastIndex = openingTag.lastIndex;
    let depth = 1;
    let token;
    let end = -1;
    while ((token = tokenPattern.exec(html))) {
      if (/^<\//.test(token[0])) depth -= 1;
      else if (!/\/\s*>$/.test(token[0])) depth += 1;
      if (depth === 0) { end = tokenPattern.lastIndex; break; }
    }
    if (end < 0) continue;
    blocks.push(html.slice(start, end));
    openingTag.lastIndex = end;
  }
  return blocks;
}

function extractProductCard(block, categoryUrl) {
  const text = stripHtml(block);
  const name = decodeEntities(
    block.match(/<a\b[^>]*class=["'][^"']*product-item-link[^"']*["'][^>]*>([\s\S]*?)<\/a>/i)?.[1]
    ?? block.match(/<a\b[^>]*class=["'][^"']*product-item-link[^"']*["'][^>]*title=["']([^"']+)["']/i)?.[1]
    ?? '',
  ).replace(/\s+/g, ' ').trim() || null;
  const sku = text.match(/\bSKU\s*[:#]?\s*([A-Z0-9_-]+)/i)?.[1] ?? null;
  const statusMatch = text.match(/\b(En stock|Disponibilidad crítica|Disponibilidad limitada|Sin stock|Agotado)\b/i);
  const bulkLabelIndex = text.toLowerCase().indexOf('precio unitario por bulto cerrado');
  const unitLabelIndex = text.toLowerCase().lastIndexOf('precio unitario');
  const bulkSegment = bulkLabelIndex >= 0
    ? text.slice(bulkLabelIndex + 'precio unitario por bulto cerrado'.length, unitLabelIndex > bulkLabelIndex ? unitLabelIndex : undefined)
    : '';
  const unitSegment = unitLabelIndex >= 0 ? text.slice(unitLabelIndex + 'precio unitario'.length) : '';
  const currencyValues = (segment) => [...segment.matchAll(/\$\s*([\d.]+(?:,[\d]+)?)/g)].map((item) => ({
    raw: item[1], amount: parsePrice(item[1]),
  }));
  const bulkPrices = currencyValues(bulkSegment);
  const unitPrices = currencyValues(unitSegment);
  const href = block.match(/<a\b[^>]*class=["'][^"']*product-item-link[^"']*["'][^>]*href=["']([^"']+)["']/i)?.[1]
    ?? block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*product-item-link/i)?.[1]
    ?? null;
  let productUrl = null;
  if (href) {
    try {
      const candidate = new URL(decodeEntities(href), categoryUrl);
      if (candidate.protocol === 'https:' && candidate.hostname === ALLOWED_HOST) productUrl = candidate.toString();
    } catch {}
  }
  return {
    name,
    sku,
    ean: null,
    stockLabel: statusMatch?.[1] ?? null,
    bulkUnitPriceDisplayed: bulkPrices[0] ?? null,
    bulkUnitPriceSecondaryDisplayed: bulkPrices[1] ?? null,
    unitPriceDisplayed: unitPrices[0] ?? null,
    productUrl,
    rawText: text,
    evidenceStatus: 'raw_listing_only',
    calculatorEligible: false,
    reviewReasons: [
      'EAN no expuesto/verificado en la ficha de listado.',
      'Cantidad de unidades por bulto no confirmada.',
      'El significado de los importes dobles del precio por bulto requiere validar el perfil/precio mostrado.',
    ],
  };
}

export function parseMaxiconsumoCategoryHtml(html, categoryUrl) {
  const url = new URL(categoryUrl);
  if (url.protocol !== 'https:' || url.hostname !== ALLOWED_HOST) {
    throw new Error('La categoría debe pertenecer al dominio oficial HTTPS de Maxiconsumo.');
  }
  const pageText = stripHtml(html);
  const totalMatch = pageText.match(/Artículos\s+\d+\s*[-–]\s*\d+\s+de\s+(\d+)/i);
  const pageMatch = url.searchParams.get('p');
  const blocks = findProductBlocks(String(html ?? ''));
  const products = blocks.map((block) => extractProductCard(block, url)).filter((item) =>
    item.name || item.sku || item.rawText,
  );
  const skuCount = products.filter((item) => item.sku).length;
  const pricedCount = products.filter((item) => item.unitPriceDisplayed?.amount).length;
  return {
    retailer: 'Maxiconsumo',
    sourceUrl: url.toString(),
    branch: 'Moreno',
    branchEvidence: pageText.includes('Sin loguearse, los precios corresponden a Moreno')
      ? 'explicit_on_page'
      : 'default_assumption_unverified',
    priceProfile: 'Consumidor final (sesión no iniciada; confirmar etiqueta visible)',
    totalItemsReported: totalMatch ? Number(totalMatch[1]) : null,
    page: pageMatch ? Number(pageMatch) : 1,
    products,
    diagnostics: {
      productBlocksFound: blocks.length,
      productsWithSku: skuCount,
      productsWithUnitPrice: pricedCount,
      htmlBytes: Buffer.byteLength(String(html ?? ''), 'utf8'),
    },
    complete: false,
    promotionsEnabled: false,
    calculatorEligible: false,
    status: blocks.length ? 'parsed_listing_pending_validation' : 'no_product_blocks_detected',
    note: 'Captura de listado para revisión. No usar como precio comparable hasta verificar perfil, EAN, cantidad por bulto y semántica de precios.',
  };
}

export async function fetchMaxiconsumoCategory({
  categoryUrl,
  fetchImpl = fetch,
  maxPages = 5,
} = {}) {
  let url;
  try { url = new URL(categoryUrl); } catch { throw new Error('URL de categoría inválida.'); }
  if (url.protocol !== 'https:' || url.hostname !== ALLOWED_HOST ||
      !url.pathname.startsWith('/sucursal_moreno/')) {
    throw new Error('Solo se permiten categorías públicas HTTPS de la sucursal Moreno.');
  }
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 20) {
    throw new Error('maxPages debe ser un entero entre 1 y 20.');
  }
  const pages = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const pageUrl = new URL(url);
    if (page > 1) pageUrl.searchParams.set('p', String(page));
    const response = await fetchImpl(pageUrl, {
      headers: { accept: 'text/html', 'user-agent': 'ComparadorCatalogReview/0.1 (public read-only)' },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      pages.push({ page, url: pageUrl.toString(), ok: false, status: response.status });
      break;
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !/text\/html/i.test(contentType)) {
      pages.push({ page, url: pageUrl.toString(), ok: false, status: response.status,
        error: 'La fuente no devolvió HTML.' });
      break;
    }
    const html = await response.text();
    const parsed = parseMaxiconsumoCategoryHtml(html, pageUrl);
    pages.push({ ...parsed, ok: true, httpStatus: response.status });
    if (parsed.totalItemsReported != null && page * 12 >= parsed.totalItemsReported) break;
    if (parsed.products.length === 0) break;
  }
  const products = pages.flatMap((page) => page.products ?? []);
  const unique = new Map();
  for (const product of products) {
    const key = product.sku ? 'sku:' + product.sku : product.productUrl ?? product.name;
    if (key && !unique.has(key)) unique.set(key, product);
  }
  return {
    retailer: 'Maxiconsumo',
    branch: 'Moreno',
    pages,
    products: [...unique.values()],
    complete: false,
    promotionsEnabled: false,
    calculatorEligible: false,
    status: pages.some((page) => page.ok === false) ? 'partial_with_errors' : 'diagnostic_only',
    coverageNote: 'El número de páginas consultadas es una muestra; no demuestra cobertura completa del catálogo.',
  };
}


function validGtin(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(digits.length)) return null;
  const body = digits.slice(0, -1);
  const expected = Number(digits.at(-1));
  const sum = [...body].reverse().reduce((total, digit, index) =>
    total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === expected ? digits : null;
}

function parseStructuredProductMetadata(html) {
  const candidates = [];
  const add = (key, value, source) => {
    if (value == null || typeof value === 'object') return;
    candidates.push({ key: String(key ?? ''), value: String(value), source });
  };
  const visit = (value, source = 'json_ld') => {
    if (Array.isArray(value)) { value.forEach((item) => visit(item, source)); return; }
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (/^(gtin8|gtin12|gtin13|gtin14|gtin|barcode)$/i.test(key)) add(key, item, source);
      if (/^additionalProperty$/i.test(key)) {
        const properties = Array.isArray(item) ? item : [item];
        for (const property of properties) {
          if (property && typeof property === 'object') {
            add(property.name, property.value, source + ':additionalProperty');
          }
        }
      }
      visit(item, source);
    }
  };
  for (const match of String(html ?? '').matchAll(/<script\\b[^>]*type=["']application\\/ld\\+json["'][^>]*>([\\s\\S]*?)<\\/script>/gi)) {
    try { visit(JSON.parse(decodeEntities(match[1]))); } catch {}
  }
  for (const match of String(html ?? '').matchAll(/<meta\\b([^>]+)>/gi)) {
    const attrs = Object.fromEntries([...match[1].matchAll(/([\\w:-]+)\\s*=\\s*["']([^"']*)["']/g)]
      .map((item) => [item[1].toLowerCase(), decodeEntities(item[2])]));
    const key = attrs.itemprop ?? attrs.property ?? attrs.name ?? '';
    const value = attrs.content ?? attrs.value;
    if (/^(gtin8|gtin12|gtin13|gtin14|gtin|barcode)$/i.test(key) && value) {
      add(key, value, 'meta');
    }
  }
  const eanKeys = /^(gtin8|gtin12|gtin13|gtin14|gtin|barcode)$/i;
  const eanCandidates = candidates
    .filter((item) => eanKeys.test(item.key))
    .map((item) => ({ ...item, normalized: validGtin(item.value) }))
    .filter((item) => item.normalized);
  const packageCandidates = candidates
    .filter((item) => /unidades por bulto|cantidad por bulto|unidades por caja|cantidad por caja|items per pack|pack size/i.test(item.key))
    .map((item) => ({ ...item, normalized: item.value.trim() }))
    .filter((item) => /^\\d{1,3}$/.test(item.normalized));
  return {
    ean: eanCandidates[0]?.normalized ?? null,
    eanEvidence: eanCandidates[0] ?? null,
    packageQuantityEvidence: packageCandidates[0]?.normalized ?? null,
    packageEvidence: packageCandidates[0] ?? null,
    candidateCount: candidates.length,
  };
}

function extractTechnicalRows(html) {
  const rows = [];
  for (const match of String(html ?? '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...match[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map((cell) => stripHtml(cell[1]));
    if (cells.length >= 2 && cells[0] && cells[1]) rows.push([cells[0], cells.slice(1).join(' | ')]);
  }
  return rows;
}

export function parseMaxiconsumoProductDetailHtml(html, productUrl) {
  const url = new URL(productUrl);
  if (url.protocol !== 'https:' || url.hostname !== ALLOWED_HOST ||
      !/^\/sucursal_[a-z0-9_-]+\//i.test(url.pathname)) {
    throw new Error('La ficha debe pertenecer a una sucursal del dominio oficial HTTPS de Maxiconsumo.');
  }
  const pageText = stripHtml(html);
  const title = String(html ?? '').match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  const name = title ? stripHtml(title) : null;
  const sku = pageText.match(/\bSKU\s*[:#]?\s*([A-Z0-9_-]+)/i)?.[1] ?? null;
  const rows = extractTechnicalRows(html);
  const eanRow = rows.find(([key]) => /^(EAN|GTIN|c[oó]digo de barras)$/i.test(key.trim()));
  const packageRow = rows.find(([key]) => /unidades por bulto|cantidad por bulto|presentaci[oó]n por bulto|bulto cerrado/i.test(key));
  const structured = parseStructuredProductMetadata(html);
  const ean = (eanRow ? validGtin(eanRow[1]) : null) ?? structured.ean;
  const brandRow = rows.find(([key]) => /^marca$/i.test(key.trim()));
  const stockText = pageText.match(/\b(En stock|Disponibilidad cr[ií]tica|Disponibilidad limitada|Sin stock|Agotado)\b/i)?.[1] ?? null;
  const amounts = [...pageText.matchAll(/\$\s*([\d.]+(?:,[\d]+)?)/g)]
    .map((match) => ({ raw: match[1], amount: parsePrice(match[1]) }))
    .filter((entry) => entry.amount !== null);
  const branchFromPath = url.pathname.match(/^\/sucursal_([^/]+)\//i)?.[1] ?? null;
  const guestPricesAreMoreno = pageText.includes('Sin loguearse, los precios corresponden a Moreno');
  const stockMorenoNotice = pageText.match(/El stock disponible corresponde a la sucursal de Moreno/i);
  return {
    retailer: 'Maxiconsumo',
    productUrl: url.toString(),
    name,
    sku,
    ean,
    brand: brandRow?.[1] ?? null,
    technicalAttributes: Object.fromEntries(rows),
    packageQuantityEvidence: packageRow?.[1] ?? structured.packageQuantityEvidence,\n    identifierEvidence: eanRow ? { source: 'technical_table', label: eanRow[0], value: eanRow[1] } : structured.eanEvidence,\n    structuredMetadataCandidates: structured.candidateCount,
    stockLabel: stockText,
    catalogPathBranch: branchFromPath,
    displayedPriceBranch: guestPricesAreMoreno ? 'Moreno' : null,
    stockBranch: stockMorenoNotice ? 'Moreno' : null,
    displayedPriceAmounts: amounts,
    evidenceStatus: 'product_detail_review_only',
    complete: false,
    promotionsEnabled: false,
    calculatorEligible: false,
    reviewReasons: [
      ...(ean ? [] : ['No se encontró un EAN/GTIN explícito y válido en tabla técnica, JSON-LD ni metadatos.']),
      ...(packageRow ? [] : ['La ficha no publica unidades por bulto de forma explícita.']),
      'Los importes de precio se conservan sin asignarles significado comercial hasta confirmar perfil y reglas del sitio.',
      'La ficha informa que el stock corresponde a Moreno; no inferir disponibilidad de la sucursal indicada en la URL.',
    ],
  };
}

export async function fetchMaxiconsumoProductDetail({ productUrl, fetchImpl = fetch } = {}) {
  let url;
  try { url = new URL(productUrl); } catch { throw new Error('URL de producto inválida.'); }
  if (url.protocol !== 'https:' || url.hostname !== ALLOWED_HOST ||
      !/^\/sucursal_[a-z0-9_-]+\//i.test(url.pathname)) {
    throw new Error('Solo se permiten fichas HTTPS de sucursales del dominio oficial Maxiconsumo.');
  }
  const response = await fetchImpl(url, {
    headers: { accept: 'text/html', 'user-agent': 'ComparadorCatalogReview/0.1 (public read-only)' },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return { ok: false, status: response.status, productUrl: url.toString() };
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType && !/text\/html/i.test(contentType)) {
    return { ok: false, status: response.status, error: 'La fuente no devolvió HTML.' };
  }
  return { ok: true, status: response.status,
    ...parseMaxiconsumoProductDetailHtml(await response.text(), url) };
}
