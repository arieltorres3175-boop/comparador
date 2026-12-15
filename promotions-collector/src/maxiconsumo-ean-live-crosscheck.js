import { readFile, writeFile } from 'node:fs/promises';

const evidencePath = process.env.MAXICONSUMO_EAN_EVIDENCE_PATH ?? 'maxiconsumo-ean-pdf-evidence.json';
const catalogPath = process.env.MAXICONSUMO_LIVE_CATALOG_PATH ?? 'maxiconsumo-sensodyne-live-diagnostic.json';
const outputPath = process.env.MAXICONSUMO_CROSSCHECK_PATH ?? 'maxiconsumo-ean-live-crosscheck.json';

const [evidence, catalog] = await Promise.all([
  readFile(evidencePath, 'utf8').then(JSON.parse),
  readFile(catalogPath, 'utf8').then(JSON.parse),
]);
const normalize = (value) => String(value ?? '').normalize('NFD')
  .replace(/[\\u0300-\\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();

const liveProducts = catalog.listingProducts ?? [];
const mappings = evidence.documents?.flatMap((document) => document.mappings ?? []) ?? [];
const results = mappings.map((mapping) => {
  const sameSku = liveProducts.filter((product) =>
    String(product.sku ?? '').trim() === String(mapping.internalCode ?? '').trim());
  if (sameSku.length === 0) {
    return {
      internalCode: mapping.internalCode,
      documentaryEan: mapping.ean,
      documentaryName: mapping.evidence?.[0]?.productHeading ?? null,
      liveSkuFound: false,
      status: 'not_found_in_current_sensodyne_catalog',
      calculatorEligible: false,
    };
  }
  if (sameSku.length !== 1) {
    return {
      internalCode: mapping.internalCode,
      documentaryEan: mapping.ean,
      liveSkuFound: true,
      liveMatches: sameSku.map(({ name, sku, productUrl }) => ({ name, sku, productUrl })),
      status: 'ambiguous_duplicate_sku',
      calculatorEligible: false,
    };
  }
  const live = sameSku[0];
  const documentaryName = mapping.evidence?.[0]?.productHeading ?? '';
  const nameMatches = Boolean(documentaryName) &&
    normalize(documentaryName) === normalize(live.name);
  return {
    internalCode: mapping.internalCode,
    documentaryEan: mapping.ean,
    documentaryName,
    liveProduct: { sku: live.sku, name: live.name, productUrl: live.productUrl },
    liveSkuFound: true,
    nameMatches,
    status: nameMatches ? 'exact_name_match_requires_secondary_ean_confirmation' : 'sku_name_conflict',
    calculatorEligible: false,
  };
});

const report = {
  generatedAt: new Date().toISOString(),
  retailer: 'Maxiconsumo',
  mode: 'read_only_documentary_to_live_catalog_crosscheck',
  documentarySourceDate: evidence.documents?.find((item) => item.mappings?.length)?.publishedAt ?? null,
  liveCatalogSource: catalog.categoryUrl,
  liveCatalogSummary: catalog.summary,
  candidates: results,
  summary: {
    documentaryCandidates: results.length,
    currentSkuMatches: results.filter((item) => item.liveSkuFound).length,
    exactNameMatches: results.filter((item) => item.nameMatches).length,
    skuNameConflicts: results.filter((item) => item.status === 'sku_name_conflict').length,
    notFoundInCurrentCatalog: results.filter((item) => item.status === 'not_found_in_current_sensodyne_catalog').length,
    eligibleForCalculator: 0,
  },
  safety: {
    calculatorEligible: false,
    pricesActivated: false,
    promotionsEnabled: false,
    note: 'Una coincidencia de SKU y nombre no basta para activar EAN: exige segunda confirmación independiente del GTIN y presentación exacta.',
  },
};
await writeFile(outputPath, JSON.stringify(report, null, 2) + '\\n');
console.log(JSON.stringify(report.summary, null, 2));
console.log('Reporte: ' + outputPath);
if (catalog.listingProducts?.length === 0) {
  throw new Error('No se obtuvo catálogo Sensodyne actual; no se puede cruzar evidencia.');
}
