import { mkdir, writeFile } from 'node:fs/promises';
import { weeklyRefreshPlan } from './source-registry.js';

const RETAILERS = new Set([
  'Carrefour', 'Jumbo', 'Disco', 'Vea', 'Coto', 'ChangoMás', 'DIA',
  'La Anónima', 'Libertad', 'Cooperativa Obrera', 'Toledo', 'Átomo',
  'El Nene', 'MaxiConsumo', 'Makro', 'Vital', 'Diarco', 'Yaguar', 'Nini',
]);

const today = new Date().toISOString().slice(0, 10);
const outputDir = process.env.OUTPUT_DIR ?? 'official-source-evidence';
const sources = weeklyRefreshPlan()
  .filter((source) => source.authority === 'retailer' && RETAILERS.has(source.owner))
  .map((source) => ({
    id: source.id,
    retailer: source.owner,
    // Source metadata is not proof of national promotion coverage.
    zone: 'sin_clasificar',
    section_key: source.kind.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 80),
    source_url: source.url,
    next_check_at: today,
    valid_through: null,
    last_checked_at: null,
    recurrences: [],
    check_reason: 'official_source_registered_waiting_for_daily_crawl_and_legal_review',
  }));

if (sources.length > 50) {
  throw new Error(`La API admite hasta 50 fuentes por lote; se generaron ${sources.length}.`);
}
if (sources.length === 0) throw new Error('No hay fuentes oficiales de supermercados para programar.');

await mkdir(outputDir, { recursive: true });
const path = `${outputDir}/source-schedule.json`;
await writeFile(path, JSON.stringify({ sources }, null, 2), 'utf8');
console.log(`Fuentes oficiales programadas: ${sources.length} para ${new Set(sources.map((item) => item.retailer)).size} cadenas. Archivo: ${path}`);
