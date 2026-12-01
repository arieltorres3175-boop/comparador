const DATASET_ID = 'produccion-precios-claros---base-sepa';
const API = 'https://datos.gob.ar/api/3/action/package_show';

async function getDataset() {
  let lastError;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const response = await fetch(`${API}?id=${encodeURIComponent(DATASET_ID)}`, {
        headers: { accept: 'application/json', 'user-agent': 'ComparadorArgentina/1.0 (SEPA source validation)' },
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok) throw new Error(`CKAN respondió HTTP ${response.status}`);
      const payload = await response.json();
      if (payload.success !== true || !payload.result) {
        throw new Error('CKAN no devolvió metadatos válidos para el dataset SEPA.');
      }
      return payload.result;
    } catch (error) {
      lastError = error;
      if (attempt < 5) await new Promise((resolve) => setTimeout(resolve, attempt * 3000));
    }
  }
  throw lastError;
}

const dataset = await getDataset();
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

resources.sort((a, b) => {
  const dateA = Date.parse(a.last_modified ?? a.metadata_modified ?? a.created ?? '') || 0;
  const dateB = Date.parse(b.last_modified ?? b.metadata_modified ?? b.created ?? '') || 0;
  return dateB - dateA;
});
const latest = resources[0];
if (!latest.url || !/^https:\/\//i.test(latest.url)) {
  throw new Error('El recurso ZIP más reciente no tiene una URL HTTPS válida.');
}
const modifiedAt = Date.parse(latest.last_modified ?? latest.metadata_modified ?? latest.created ?? '') || null;
const ageDays = modifiedAt == null ? null : Math.max(0, Math.floor((Date.now() - modifiedAt) / 86400000));
const report = {
  dataset: DATASET_ID,
  archiveFreshness: { status: ageDays != null && ageDays <= 1 ? 'fresh' : 'stale_or_unverified', ageDays, thresholdDays: 1 },
  title: dataset.title,
  license: dataset.license_title ?? dataset.license_id ?? null,
  resourceCount: resources.length,
  latestResource: latest,
  allResources: resources,
};
console.log(JSON.stringify(report, null, 2));
if (process.argv.includes('--url-only')) console.log(`SEPA_LATEST_URL=${latest.url}`);
