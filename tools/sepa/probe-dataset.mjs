const DATASET_ID = 'produccion-precios-claros---base-sepa';
const API = 'https://datos.gob.ar/api/3/action/package_show';
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

async function getDataset() {
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetch(API + '?id=' + encodeURIComponent(DATASET_ID), {
        headers: { accept: 'application/json', 'user-agent': 'ComparadorArgentina/1.0 (SEPA source validation)' },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error('CKAN respondió HTTP ' + response.status);
      const payload = await response.json();
      if (payload.success !== true || !payload.result) {
        throw new Error('CKAN no devolvió metadatos válidos para el dataset SEPA.');
      }
      return payload.result;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  throw lastError;
}

let dataset;
try {
  dataset = await getDataset();
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  if (process.argv.includes('--url-only')) {
    throw error;
  }
  console.warn(JSON.stringify({
    dataset: DATASET_ID,
    status: 'temporarily_unavailable',
    reason,
    note: 'Se omite la inspección de metadatos CKAN en esta ejecución. La validación de la API pública SEPA se realiza en pasos independientes.',
  }, null, 2));
  process.exit(0);
}
const resources = (dataset.resources ?? []).map((resource) => ({
  id: resource.id,
  name: resource.name,
  format: resource.format,
  url: resource.url,
  size: resource.size ?? null,
  last_modified: resource.last_modified ?? null,
  metadata_modified: resource.metadata_modified ?? null,
  created: resource.created ?? null,
})).filter((resource) => String(resource.format ?? '').toLowerCase() === 'zip');

if (!resources.length) throw new Error('El dataset oficial no publica recursos ZIP minoristas.');

const weekday = WEEKDAYS[new Date().getDay()];
const normalize = (value) => String(value ?? '').toLocaleLowerCase('es-AR')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const selected = resources.find((resource) => normalize(resource.name) === weekday)
  ?? resources.reduce((best, item) => {
    const date = Date.parse(item.last_modified ?? item.metadata_modified ?? item.created ?? '') || 0;
    const bestDate = Date.parse(best.last_modified ?? best.metadata_modified ?? best.created ?? '') || 0;
    return date > bestDate ? item : best;
  });

const report = {
  dataset: DATASET_ID,
  title: dataset.title,
  license: dataset.license_title ?? dataset.license_id ?? null,
  resourceCount: resources.length,
  requestedWeekday: weekday,
  selectionReason: 'El dataset mantiene un ZIP por día de la semana; la fecha real se valida leyendo comercio_ultima_actualizacion dentro del archivo.',
  selectedResource: selected,
  resourceMetadataAgeDays: selected.last_modified
    ? Math.max(0, Math.floor((Date.now() - Date.parse(selected.last_modified)) / 86400000))
    : null,
  allResources: resources,
};
console.log(JSON.stringify(report, null, 2));
if (process.argv.includes('--url-only')) console.log('SEPA_LATEST_URL=' + selected.url);
