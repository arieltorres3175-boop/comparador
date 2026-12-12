import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const API = 'https://8kdx6rx8h4.execute-api.us-east-1.amazonaws.com/prod';
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'coto-sepa-diagnostic');
const LAT = Number(process.env.TEST_LAT || '-34.65');
const LNG = Number(process.env.TEST_LNG || '-58.64');
const LIMIT = 50;

async function getJson(url) {
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.text();
  let json;
  try { json = JSON.parse(body); } catch {
    throw new Error(`Expected JSON from ${url}; HTTP ${response.status}; body: ${body.slice(0, 300)}`);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}: ${body.slice(0, 300)}`);
  return json;
}

async function main() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const params = new URLSearchParams({ lat: String(LAT), lng: String(LNG), limit: String(LIMIT) });
  const directoryUrl = `${API}/sucursales?${params}`;
  const directory = await getJson(directoryUrl);
  const stores = Array.isArray(directory.sucursales) ? directory.sucursales : [];
  const cotoStores = stores.filter(s => /coto/i.test(String(s.banderaDescripcion || '')));
  const results = [];

  for (const store of cotoStores) {
    const storeId = String(store.id || '').split('-').at(-1);
    if (!/^\d+$/.test(storeId)) {
      results.push({ store, classification: 'invalid_store_id' });
      continue;
    }
    const productParams = new URLSearchParams({
      'id_sucursal': storeId, offset: '0', limit: '100',
    });
    const url = `${API}/productos?${productParams}`;
    try {
      const data = await getJson(url);
      const products = Array.isArray(data.productos) ? data.productos : [];
      results.push({
        store: {
          id: store.id, storeId, banner: store.banderaDescripcion,
          address: store.direccion, locality: store.localidad,
          province: store.provincia, latitude: store.lat, longitude: store.lng,
          distanceKm: store.distanciaNumero,
        },
        requestedUrl: url,
        totalProducts: data.total ?? null,
        returnedProducts: products.length,
        sample: products.slice(0, 5),
        classification: products.length && data.status === 200
          ? 'location_matched_official_sepa_data'
          : 'no_product_data',
      });
    } catch (error) {
      results.push({ store, classification: 'product_query_error', error: String(error) });
    }
  }

  const report = {
    source: 'Precios Claros / SEPA location-based public service',
    endpointReference: 'Observed public API interface; verify against official portal behavior before production',
    capturedAt: new Date().toISOString(),
    queryLocation: { latitude: LAT, longitude: LNG, radiusResultLimit: LIMIT },
    directory: {
      url: directoryUrl, status: directory.status ?? null,
      total: directory.total ?? null, returnedStores: stores.length,
      cotoStores: cotoStores.length,
    },
    results,
    productionSafety: {
      useUserCoordinatesAtRuntime: true,
      matchByOfficialStoreIdAndCoordinates: true,
      neverReusePricesAcrossBranches: true,
      requireFreshnessAndStoreIdentity: true,
      promotionsRequireSeparateLegalValidation: true,
      calculatorEligible: false,
    },
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-sepa-location-diagnostic.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    queryLocation: report.queryLocation,
    directory: report.directory,
    results: results.map(r => ({
      store: r.store?.bandera || r.store?.banner || r.store?.banderaDescripcion,
      address: r.store?.address || r.store?.direccion,
      locality: r.store?.locality || r.store?.localidad,
      storeId: r.store?.storeId,
      totalProducts: r.totalProducts,
      returnedProducts: r.returnedProducts,
      classification: r.classification,
      error: r.error,
    })),
  }, null, 2));
  if (directory.status !== 200 || !stores.length) {
    throw new Error('SEPA branch lookup returned no usable store directory.');
  }
  if (!cotoStores.length) {
    throw new Error('No Coto branch was returned for the test coordinates; no price source can be validated.');
  }
  if (!results.some(r => r.classification === 'location_matched_official_sepa_data')) {
    throw new Error('Coto was located but no branch-specific product prices could be retrieved.');
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

// Location-specific diagnostic; no cross-branch price substitution.
