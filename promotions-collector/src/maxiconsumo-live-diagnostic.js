import { writeFile } from 'node:fs/promises';
import {
  fetchMaxiconsumoCategory,
  fetchMaxiconsumoProductDetail,
} from './maxiconsumo-catalog-diagnostic.js';

const categoryUrl = process.env.MAXICONSUMO_CATEGORY_URL
  ?? 'https://www.maxiconsumo.com/sucursal_moreno/almacen/leche-larga-vida.html';
const maxPages = Number(process.env.MAXICONSUMO_MAX_PAGES ?? 2);
const maxDetails = Number(process.env.MAXICONSUMO_MAX_DETAILS ?? 8);
if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 5) {
  throw new Error('MAXICONSUMO_MAX_PAGES debe estar entre 1 y 5.');
}
if (!Number.isInteger(maxDetails) || maxDetails < 1 || maxDetails > 12) {
  throw new Error('MAXICONSUMO_MAX_DETAILS debe estar entre 1 y 12.');
}

const category = await fetchMaxiconsumoCategory({ categoryUrl, maxPages });
const detailCandidates = category.products
  .filter((product) => product.productUrl)
  .slice(0, maxDetails);
const details = [];
for (const product of detailCandidates) {
  try {
    details.push({
      listing: { name: product.name, sku: product.sku, productUrl: product.productUrl },
      detail: await fetchMaxiconsumoProductDetail({ productUrl: product.productUrl }),
    });
  } catch (error) {
    details.push({
      listing: { name: product.name, sku: product.sku, productUrl: product.productUrl },
      error: String(error?.message ?? error),
    });
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  mode: 'public_read_only_diagnostic',
  retailer: 'Maxiconsumo',
  categoryUrl,
  pagesRequested: maxPages,
  categoryStatus: category.status,
  pages: category.pages.map((page) => ({
    page: page.page,
    ok: page.ok,
    httpStatus: page.httpStatus ?? page.status ?? null,
    productsFound: page.products?.length ?? 0,
    productsWithSku: page.diagnostics?.productsWithSku ?? 0,
    productsWithUnitPrice: page.diagnostics?.productsWithUnitPrice ?? 0,
    totalItemsReported: page.totalItemsReported,
    branchEvidence: page.branchEvidence,
    sourceUrl: page.sourceUrl ?? page.url,
  })),
  listingProducts: category.products,
  productDetails: details,
  summary: {
    listingProducts: category.products.length,
    productsWithSku: category.products.filter((item) => item.sku).length,
    productsWithDisplayedUnitPrice: category.products.filter((item) => item.unitPriceDisplayed?.amount).length,
    productDetailRequests: details.length,
    productDetailsSucceeded: details.filter((item) => item.detail?.ok).length,
    detailsWithValidEan: details.filter((item) => item.detail?.ean).length,
    detailsWithPackageQuantity: details.filter((item) => item.detail?.packageQuantityEvidence).length,
  },
  safety: {
    complete: false,
    promotionsEnabled: false,
    calculatorEligible: false,
    pricesActivated: false,
    writesToRetailer: false,
    note: 'Los datos son evidencia de lectura pública y no se habilitan para cálculo ni comparación final.',
  },
};

const reportPath = process.env.MAXICONSUMO_REPORT_PATH ?? 'maxiconsumo-live-diagnostic.json';
await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report.summary, null, 2));
console.log(`Reporte completo: ${reportPath}`);

if (category.products.length === 0) {
  throw new Error('La categoría real no produjo productos: revisar cambios de HTML o bloqueo de origen.');
}
if (detailCandidates.length === 0) {
  throw new Error('Se encontraron productos pero ninguna URL de ficha: revisar extracción de enlaces.');
}
if (details.every((item) => !item.detail?.ok)) {
  throw new Error('Ninguna ficha individual pudo leerse correctamente.');
}
