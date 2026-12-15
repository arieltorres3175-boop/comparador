import { harvestVtexCatalogScope } from './catalog-harvester.js';

const retailer = String(process.env.CATALOG_RETAILER ?? '').trim();
const apiBaseUrl = String(process.env.CATALOG_HARVEST_API_URL ?? '').trim();
const runId = `${process.env.GITHUB_RUN_ID ?? 'local'}_${process.env.GITHUB_RUN_ATTEMPT ?? '1'}`;
const categoryOffset = Number(process.env.CATALOG_CATEGORY_OFFSET ?? 0);
if (!Number.isInteger(categoryOffset) || categoryOffset < 0 || categoryOffset > 100000) {
  throw new Error('CATALOG_CATEGORY_OFFSET debe ser un entero entre 0 y 100000.');
}

if (!apiBaseUrl) throw new Error('Falta CATALOG_HARVEST_API_URL.');
if (!retailer) throw new Error('Falta CATALOG_RETAILER.');

const tokenUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
if (!tokenUrl || !requestToken) throw new Error('GitHub Actions OIDC no está habilitado para este job.');

const oidcUrl = new URL(tokenUrl);
oidcUrl.searchParams.set('audience', 'comparador-promotions-ingest');
const tokenResponse = await fetch(oidcUrl, {
  headers: { authorization: `Bearer ${requestToken}` },
});
if (!tokenResponse.ok) throw new Error(`No se pudo obtener el token OIDC: HTTP ${tokenResponse.status}`);
const { value: oidcToken } = await tokenResponse.json();
if (!oidcToken) throw new Error('GitHub no devolvió un token OIDC.');

// Ask the API for the latest evidence before selecting the next categories.
const coverageUrl = new URL('/catalogo/cobertura', apiBaseUrl);
coverageUrl.searchParams.set('supermercado', retailer);
const coverageResponse = await fetch(coverageUrl, {
  headers: { accept: 'application/json' },
});
if (!coverageResponse.ok) {
  throw new Error(`No se pudo leer la cobertura previa: HTTP ${coverageResponse.status}`);
}
const coverageReport = await coverageResponse.json();
const retailerCoverage = (coverageReport.retailers ?? [])
  .find((item) => item.retailer === retailer);
if (!retailerCoverage) throw new Error('La API no devolvió cobertura para el supermercado solicitado.');

const result = await harvestVtexCatalogScope({
  retailer,
  categoryOffset,
  categoryCoverage: retailerCoverage.categoryCoverage ?? [],
  recentRuns: retailerCoverage.recentRuns ?? [],
});
const domainByRetailer = {
  Carrefour: 'www.carrefour.com.ar',
  Jumbo: 'www.jumbo.com.ar',
  Disco: 'www.disco.com.ar',
  Vea: 'www.vea.com.ar',
  DIA: 'diaonline.supermercadosdia.com.ar',
  'ChangoMás': 'www.masonline.com.ar',
};
const domain = domainByRetailer[retailer];
if (!domain) throw new Error('Supermercado no habilitado.');
const sourceUrl = result.source ?? `https://${domain}/api/catalog_system/pub/category/tree/3`;
const products = result.products ?? [];
const chunks = [];
for (let index = 0; index < products.length; index += 40) {
  chunks.push(products.slice(index, index + 40));
}
if (!chunks.length) chunks.push([]);

for (let index = 0; index < chunks.length; index += 1) {
  const finalChunk = index === chunks.length - 1;
  const payload = {
    retailer, runId, sourceUrl,
    products: chunks[index],
    finalChunk,
    status: result.status === 'partial_with_errors' || result.status === 'source_unavailable'
      ? 'partial_with_errors' : 'partial_sampled',
    categoriesDiscovered: result.categoriesDiscovered ?? 0,
    categoriesSampled: result.categoriesSampled ?? 0,
    categoryOffset: result.categoryOffset ?? categoryOffset,
    leafCategoriesAvailable: result.leafCategoriesAvailable ?? 0,
    categoriesRemainingAfterSample: result.categoriesRemainingAfterSample ?? 0,
    sampledCategories: result.sampledCategories ?? [],
    categoryPriorities: result.categoryPriorities ?? [],
    failures: result.failures ?? [],
    pagesFetched: result.pagesFetched ?? 0,
    failureCount: (result.failures ?? []).length + (result.status === 'source_unavailable' ? 1 : 0),
  };
  const response = await fetch(new URL('/catalogo/observaciones', apiBaseUrl), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${oidcToken}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`La API rechazó el lote ${index + 1}/${chunks.length}: HTTP ${response.status} ${JSON.stringify(body)}`);
  }
  console.log(JSON.stringify(body));
}

console.log(JSON.stringify({
  retailer, runId, status: result.status, productsObserved: products.length,
  categoriesSampled: result.categoriesSampled ?? 0,
  priorityPreview: result.categoryPriorities ?? [],
  categoryOffset: result.categoryOffset ?? categoryOffset,
  leafCategoriesAvailable: result.leafCategoriesAvailable ?? 0,
  categoriesRemainingAfterSample: result.categoriesRemainingAfterSample ?? 0,
  pagesFetched: result.pagesFetched ?? 0,
  complete: false, promotionsEnabled: false,
}));
