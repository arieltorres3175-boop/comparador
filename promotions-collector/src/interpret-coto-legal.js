import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { interpretPromotionText } from './promotion-interpreter.js';

const FOOTER = /COTO C\.I\.C\.S\.A\.\s*-\s*CUIT\s*30-54808315-6\s*-\s*PAYSANDÚ\s*1842\s*-\s*C1416CDP\s*-\s*CAPITAL FEDERAL\.?/gi;

export function splitCotoLegalEntries(text) {
  const source = String(text ?? '');
  const contentMarker = source.indexOf('PRODUCTOS EXCLUIDOS:');
  const start = contentMarker >= 0 ? contentMarker : Math.max(0, source.indexOf('## Términos y Condiciones de Descuentos'));
  const body = source.slice(start);
  const matches = [...body.matchAll(new RegExp(FOOTER.source, 'gi'))];
  if (!matches.length) return body.trim() ? [body.trim()] : [];

  const entries = [];
  let cursor = 0;
  for (const match of matches) {
    const end = match.index + match[0].length;
    const entry = body.slice(cursor, match.index).trim();
    if (entry) entries.push(entry);
    cursor = end;
  }
  const trailing = body.slice(cursor).trim();
  if (trailing) entries.push(trailing);
  return entries;
}

function splitNumberedClauses(text) {
  const markers = [...text.matchAll(/\((\d{1,2})\)\s*/g)];
  if (markers.length < 2) return [text];
  return markers.map((marker, index) => {
    const start = index === 0 ? 0 : marker.index;
    const end = markers[index + 1]?.index ?? text.length;
    return text.slice(start, end).trim();
  }).filter(Boolean);
}

function sectionLabel(text) {
  const firstTerm = text.search(/(?:\b\d{1,3}\s*%|DESCUENTO VÁLIDO|PROMOCIÓN VÁLIDA|PROMOCION VIGENTE|BENEFICIO VÁLIDO|VÁLIDA PARA COMPRAS)/i);
  const label = (firstTerm > 0 ? text.slice(0, firstTerm) : text).replace(/\s+/g, ' ').trim();
  return label.slice(0, 180) || 'Entrada legal sin título identificable';
}

export function interpretCotoLegalDocument(document, metadata = {}) {
  const text = String(document?.text ?? '');
  if (!text.trim()) throw new Error('El documento legal de Coto no contiene texto.');
  const entries = splitCotoLegalEntries(text);
  const candidates = [];

  entries.forEach((entry, entryIndex) => {
    const label = sectionLabel(entry);
    const clauses = splitNumberedClauses(entry);
    clauses.forEach((clause, clauseIndex) => {
      const interpreted = interpretPromotionText(clause, {
        retailer: 'Coto',
        sourceId: metadata.sourceId ?? 'coto-discounts-terms',
        sourceUrl: document.url ?? metadata.sourceUrl ?? 'https://www.coto.com.ar/legales/',
        observedAt: metadata.observedAt ?? document.capturedAt ?? new Date().toISOString(),
        evidencePart: `legal-entry:${entryIndex + 1}:clause:${clauseIndex + 1}`,
      }).filter(item => !['price_or_catalog_reference', 'reimbursement'].includes(item.mechanic));

      for (const candidate of interpreted) {
        const evidenceText = clause.slice(0, 12000);
        const evidenceHash = createHash('sha256').update(evidenceText).digest('hex');
        candidates.push({
          ...candidate,
          legalEntryIndex: entryIndex + 1,
          legalEntryLabel: label,
          legalClauseIndex: clauseIndex + 1,
          legalClauseHash: evidenceHash,
          legalClauseExcerpt: evidenceText,
          reviewStatus: 'pending_legal_verification',
          calculatorEligible: false,
          activationBlockedReason: 'La extracción automática no sustituye la verificación de los términos completos y su alcance.',
        });
      }
    });
  });

  return {
    schemaVersion: 1,
    retailer: 'Coto',
    sourceId: metadata.sourceId ?? 'coto-discounts-terms',
    sourceUrl: document.url ?? metadata.sourceUrl ?? 'https://www.coto.com.ar/legales/',
    observedAt: metadata.observedAt ?? document.capturedAt ?? new Date().toISOString(),
    sourceCaptureQuality: document.quality?.status ?? 'unknown',
    sourceTextHash: createHash('sha256').update(text).digest('hex'),
    legalEntryCount: entries.length,
    candidateCount: candidates.length,
    mercadoPagoCandidateCount: candidates.filter(item => item.paymentKeywords?.some(keyword => /mercado\s*pago/i.test(keyword))).length,
    calculatorEligibleCount: 0,
    reviewOnly: true,
    candidates,
  };
}

async function main() {
  const input = path.resolve(process.env.INPUT_FILE ?? 'official-source-evidence/coto-terms/coto-discounts-terms-result.json');
  const outputDir = path.resolve(process.env.OUTPUT_DIR ?? 'official-source-evidence/coto-terms');
  const source = JSON.parse(await readFile(input, 'utf8'));
  const document = source.documents?.find(item => item.text && item.quality?.status === 'captured')
    ?? source.documents?.find(item => item.text);
  if (!document) throw new Error('No se encontró un documento legal de Coto con texto utilizable.');
  const result = interpretCotoLegalDocument(document, {
    sourceId: source.id,
    observedAt: source.capturedAt,
  });
  await mkdir(outputDir, { recursive: true });
  await writeFile(path.join(outputDir, 'coto-promotion-candidates.json'), JSON.stringify(result, null, 2));
  const markdown = [
    '# Candidatos de promociones detectados en los legales de Coto',
    '',
    `Captura: ${result.observedAt}`,
    `Entradas legales delimitadas: ${result.legalEntryCount}`,
    `Candidatos detectados: ${result.candidateCount}`,
    `Candidatos con mención de Mercado Pago: ${result.mercadoPagoCandidateCount}`,
    '**Promociones habilitadas para el calculador: 0.** Todos los registros quedan pendientes de revisión legal.',
    '',
    '| Entrada legal | Mecánica | Valor | Vigencia detectada | Pago detectado | Revisión |',
    '|---|---|---:|---|---|---|',
    ...result.candidates.map(item => '| ' + [
      item.legalEntryLabel.replace(/\|/g, '\\|'),
      item.mechanic,
      item.value ?? '—',
      [item.validFrom, item.validThrough].filter(Boolean).join(' a ') || 'No confirmada',
      item.paymentKeywords?.join(', ') || 'No identificado',
      'Pendiente',
    ].join(' | ') + ' |'),
    '',
    '## Regla de seguridad',
    'Un dato no detectado se considera desconocido, no “sin tope”, “sin mínimo” ni “acumulable”. Los candidatos no se publican ni se envían al calculador.',
  ].join('\n');
  await writeFile(path.join(outputDir, 'coto-promotion-candidates.md'), markdown);
  console.log(JSON.stringify({
    legalEntryCount: result.legalEntryCount,
    candidateCount: result.candidateCount,
    mercadoPagoCandidateCount: result.mercadoPagoCandidateCount,
    calculatorEligibleCount: 0,
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
