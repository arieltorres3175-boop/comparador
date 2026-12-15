const RETAILER_DOMAINS = Object.freeze({
  Carrefour: 'www.carrefour.com.ar',
  Jumbo: 'www.jumbo.com.ar',
  Disco: 'www.disco.com.ar',
  Vea: 'www.vea.com.ar',
  DIA: 'diaonline.supermercadosdia.com.ar',
  'ChangoMás': 'www.masonline.com.ar',
});

import { prioritizeCatalogCategories } from './catalog-harvest-prioritizer.js';

const DEFAULT_PAGE_SIZE = 50;

function validEan(value) {
  const ean = String(value ?? '').trim();
  return /^\d{8,14}$/.test(ean) && !/^0+$/.test(ean) ? ean : null;
}

function flattenCategories(nodes, parentPath = []) {
  const flattened = [];
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || node.id == null || typeof node.name !== 'string' || !node.name.trim()) continue;
    const path = [...parentPath, String(node.id)];
    flattened.push({ id: String(node.id), name: node.name.trim(), path, hasChildren: Array.isArray(node.children) && node.children.length > 0 });
    flattened.push(...flattenCategories(node.children, path));
  }
  return flattened;
}

function productRows(products, retailer, category) {
  const rows = [];
  for (const product of Array.isArray(products) ? products : []) {
    for (const item of Array.isArray(product.items) ? product.items : []) {
      const ean = validEan(item.ean);
      if (!ean) continue;
      rows.push({
        retailer,
        ean,
        product_id: product.productId == null ? null : String(product.productId),
        item_id: item.itemId == null ? null : String(item.itemId),
        name: String(product.productName ?? item.name ?? '').trim() || null,
        brand: String(product.brand ?? '').trim() || null,
        variant: String(item.name ?? '').trim() || null,
        category_id: category.id,
        category_name: category.name,
        product_url: product.link ? new URL(product.link, `https://${RETAILER_DOMAINS[retailer]}`).toString() : null,
      });
    }
  }
  return rows;
}

/**
 * Discovers products through public VTEX category and catalogue endpoints.
 * The result is evidence for review only: bounded pagination and category
 * sampling can never establish complete assortment coverage.
 */
export async function harvestVtexCatalogScope({
  retailer,
  fetchImpl = fetch,
  maxCategories = 12,
  categoryOffset = 0,
  maxPagesPerCategory = 2,
  pageSize = DEFAULT_PAGE_SIZE,
  categoryCoverage = [],
  recentRuns = [],
} = {}) {
  const domain = RETAILER_DOMAINS[retailer];
  if (!domain) {
    return { retailer: retailer ?? null, products: [], complete: false, status: 'unsupported_retailer' };
  }
  const limitsValid = Number.isInteger(maxCategories) && maxCategories > 0 &&
    Number.isInteger(categoryOffset) && categoryOffset >= 0 && categoryOffset <= 100000 &&
    Number.isInteger(maxPagesPerCategory) && maxPagesPerCategory > 0 &&
    Number.isInteger(pageSize) && pageSize > 0 && pageSize <= 50;
  if (!limitsValid) {
    return { retailer, products: [], complete: false, status: 'invalid_limits' };
  }

  const requestJson = async (url) => {
    const response = await fetchImpl(url, {
      headers: { accept: 'application/json', 'user-agent': 'ComparadorCatalogScope/1.0' },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} en ${url.pathname}`);
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !/json/i.test(contentType)) throw new Error('La fuente pública no devolvió JSON.');
    return response.json();
  };

  try {
    const root = await requestJson(new URL('/api/catalog_system/pub/category/tree/3', `https://${domain}`));
    if (!Array.isArray(root)) throw new Error('El árbol de categorías tiene un formato inesperado.');
    const allCategories = flattenCategories(root);
    const leafCategories = allCategories.filter((category) => !category.hasChildren);
    // Adaptive ordering uses observed coverage and recent run history. Offset
    // remains available for bounded manual windows across the ranked list.
    const prioritizedCategories = prioritizeCatalogCategories({
      categories: leafCategories, categoryCoverage, recentRuns,
    });
    const categories = prioritizedCategories.slice(categoryOffset, categoryOffset + maxCategories);
    const productsByEan = new Map();
    const failures = [];
    let pagesFetched = 0;

    for (const category of categories) {
      for (let page = 0; page < maxPagesPerCategory; page++) {
        const from = page * pageSize;
        const to = from + pageSize - 1;
        const url = new URL('/api/catalog_system/pub/products/search', `https://${domain}`);
        url.searchParams.set('fq', `C:/${category.path.join('/')}/`);
        url.searchParams.set('_from', String(from));
        url.searchParams.set('_to', String(to));
        try {
          const payload = await requestJson(url);
          pagesFetched += 1;
          if (!Array.isArray(payload)) throw new Error('La página de productos no es un array.');
          for (const product of productRows(payload, retailer, category)) {
            const existing = productsByEan.get(product.ean);
            if (!existing || (!existing.name && product.name)) productsByEan.set(product.ean, product);
          }
          if (payload.length < pageSize) break;
        } catch (error) {
          failures.push({ categoryId: category.id, category: category.name, page: page + 1, error: String(error?.message ?? error) });
          break;
        }
      }
    }

    return {
      retailer,
      source: `https://${domain}/api/catalog_system/pub/category/tree/3`,
      products: [...productsByEan.values()],
      categoriesDiscovered: allCategories.length,
      leafCategoriesAvailable: leafCategories.length,
      categoryOffset,
      categoriesSkippedBeforeSample: Math.min(categoryOffset, leafCategories.length),
      categoriesRemainingAfterSample: Math.max(0, leafCategories.length - categoryOffset - categories.length),
      categoriesSampled: categories.length,
      sampledCategories: categories.map(({ id, name, priorityScore, priorityReasons, observedProducts }) => ({
        id, name, priorityScore, priorityReasons, observedProducts,
      })),
      categoryPriorities: categories.map(({ id, name, priorityScore, priorityReasons, observedProducts }) => ({
        id, name, score: priorityScore, reasons: priorityReasons, observedProducts,
      })),
      pagesFetched,
      complete: false,
      status: failures.length ? 'partial_with_errors' : 'partial_sampled',
      failures,
      note: 'Muestra acotada por ventana de categorías y páginas públicas; no es el surtido completo. Los EAN observados requieren revisión de cobertura y nunca habilitan promociones automáticamente.',
    };
  } catch (error) {
    return {
      retailer,
      products: [],
      complete: false,
      status: 'source_unavailable',
      error: String(error?.message ?? error),
    };
  }
}
