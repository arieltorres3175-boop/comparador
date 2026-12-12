import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { matchPromotionEvidence } from './promotion-evidence-matcher.js';

const outputDir = process.env.OUTPUT_DIR ?? 'official-source-evidence';
const resultPattern = /^[a-z0-9][a-z0-9-]*-result\.json$/i;
async function findResultFiles(dir, relative = '') {
  let entries;
  try { entries = await readdir(path.join(dir, relative), { withFileTypes: true }); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const found = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = path.posix.join(relative.split(path.sep).join('/'), entry.name);
    if (entry.isDirectory()) found.push(...await findResultFiles(dir, rel));
    else if (entry.isFile() && resultPattern.test(entry.name)) found.push(rel);
  }
  return found;
}
const files = await findResultFiles(outputDir);
const sourceResults = [];
const readErrors = [];
for (const file of files) {
  try {
    sourceResults.push({ file, data: JSON.parse(await readFile(path.join(outputDir, file), 'utf8')) });
  } catch (error) {
    readErrors.push({ file, error: error.message });
  }
}
const checklist = [
  'complete_legal_text_and_version_hash', 'exact_validity_start_and_end',
  'retailer_zone_and_geographic_scope', 'eligible_products_categories_and_eans',
  'excluded_products_categories_and_eans', 'exact_payment_instrument_issuer_and_card_type',
  'payment_mode_qr_nfc_pos_cash_or_account_balance', 'minimum_purchase_and_calculation_base',
  'discount_cap_amount_period_and_scope_or_explicitly_unlimited',
  'benefit_type_and_crediting_destination_or_instant_discount',
  'channel_online_or_in_store', 'eligible_branches_and_branch_exceptions',
  'stacking_and_exclusion_rules', 'checkout_and_terminal_constraints',
  'independent_second_person_legal_review',
];
const grouped = new Map();
for (const { file, data } of sourceResults) {
  const docs = Array.isArray(data.documents) ? data.documents : [];
  const legalDocs = docs.filter((doc) => /legal|bases|condiciones|terminos|términos|pdf/i.test(
    String(doc.linkLabel ?? '') + ' ' + String(doc.finalUrl ?? ''),
  ));
  for (const candidate of (Array.isArray(data.interpretedCandidates) ? data.interpretedCandidates : [])) {
    const evidence = candidate.evidence ?? {};
    const evidenceDocument = docs.find((doc) => doc.finalUrl === evidence.finalUrl)
      ?? docs.find((doc) => doc.sha256 && doc.sha256 === evidence.sha256);
    const evidenceHash = evidence.sha256 ?? evidenceDocument?.sha256 ?? null;
    const evidenceLocator = evidence.finalUrl ?? evidenceDocument?.finalUrl
      ?? evidence.snapshotPath ?? evidenceDocument?.snapshotPath ?? candidate.sourceUrl ?? file;
    if (candidate.mechanic === 'price_or_catalog_reference') continue;
    if (candidate.mechanic === 'percentage_discount' && (!Number.isFinite(candidate.value) || candidate.value < 1 || candidate.value > 100)) continue;
    const normalizedExcerpt = String(candidate.sourceExcerpt ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('es-AR');
    const identity = [candidate.sourceId ?? data.id, candidate.retailer ?? data.owner, candidate.mechanic,
      candidate.value, candidate.validFrom, candidate.validThrough, candidate.weekdays?.join(',') ?? '',
      candidate.paymentKeywords?.join(',') ?? '', candidate.minimumPurchaseArs, candidate.capStatus, normalizedExcerpt].join('|');
    const id = 'cand_' + createHash('sha256').update(identity).digest('hex').slice(0, 24);
    const occurrence = {
      source_result_file: file,
      requested_url: evidence.requestedUrl ?? evidenceDocument?.requestedUrl ?? null,
      final_url: evidence.finalUrl ?? evidenceDocument?.finalUrl ?? candidate.sourceUrl ?? null,
      sha256: evidence.sha256 ?? evidenceDocument?.sha256 ?? null,
      snapshot_path: evidence.snapshotPath ?? evidenceDocument?.snapshotPath ?? null,
      content_type: evidence.contentType ?? evidenceDocument?.contentType ?? null,
      http_status: evidence.httpStatus ?? evidenceDocument?.httpStatus ?? null,
      capture_quality: evidence.captureQuality ?? evidenceDocument?.captureQuality ?? 'unknown',
      evidence_part: evidence.evidencePart ?? candidate.evidencePart ?? null,
      excerpt: candidate.sourceExcerpt ?? '',
    };
    if (!grouped.has(id)) {
      grouped.set(id, {
        id, retailer: candidate.retailer ?? data.owner ?? null,
        source_id: candidate.sourceId ?? data.id ?? null,
        observed_at: candidate.observedAt ?? data.checkedAt ?? null,
        candidate,
        source_evidence: occurrence,
        evidence_occurrences: [],
        same_source_legal_documents: legalDocs.map((doc) => ({
          final_url: doc.finalUrl, sha256: doc.sha256, snapshot_path: doc.snapshotPath,
          content_type: doc.contentType, capture_quality: doc.captureQuality,
          relationship: 'same_registered_source_only_not_legally_linked',
        })),
        review: {
          status: candidate.validThrough && candidate.validThrough < new Date().toISOString().slice(0, 10) ? 'expired_candidate' : 'pending_human_legal_review', calculator_eligible: false,
          checklist: Object.fromEntries(checklist.map((key) => [key, 'not_verified'])),
          parser_missing_checks: candidate.missingChecks ?? [],
          blocking_reasons: [
            'La detección automática solo identifica un candidato; no acredita condiciones legales.',
            ...(candidate.missingChecks ?? []).map((key) => 'Falta verificar: ' + key),
            ...(candidate.paymentPolicy === 'conflicting' ? ['El texto legal contiene condiciones contradictorias sobre el uso del medio de pago.'] : []),
            ...(candidate.validThrough && candidate.validThrough < new Date().toISOString().slice(0, 10) ? ['La vigencia detectada ya finalizó; no publicar ni calcular.'] : []),
            ...(!occurrence.sha256 ? ['No hay hash de evidencia asociado al candidato.'] : []),
            ...(!evidenceDocument ? ['No se pudo asociar el candidato a un documento capturado inequívoco.'] : []),
          ],
        },
        source_result_files: [],
      });
    }
    const item = grouped.get(id);
    item.evidence_occurrences.push(occurrence);
    if (!item.source_result_files.includes(file)) item.source_result_files.push(file);
    const knownLegal = new Set(item.same_source_legal_documents.map((doc) => doc.final_url + '|' + doc.sha256));
    for (const doc of legalDocs) {
      const key = doc.finalUrl + '|' + doc.sha256;
      if (!knownLegal.has(key)) {
        item.same_source_legal_documents.push({
          final_url: doc.finalUrl, sha256: doc.sha256, snapshot_path: doc.snapshotPath,
          content_type: doc.contentType, capture_quality: doc.captureQuality,
          relationship: 'same_registered_source_only_not_legally_linked',
        });
        knownLegal.add(key);
      }
    }
  }
}
const unique = [...grouped.values()].sort((a, b) => a.id.localeCompare(b.id));

// Build a cross-source evidence index. A retailer match or shared domain is
// never enough: the matcher requires an explicit legal URL or a unique
// structured match against a document identified as legal.
const allCapturedDocuments = sourceResults.flatMap(({ file, data }) =>
  (Array.isArray(data.documents) ? data.documents : []).map((doc) => ({
    ...doc, owner: data.owner ?? null, retailer: data.owner ?? null,
    sourceResultFile: file,
  })),
);
const legalCandidatesByDocument = allCapturedDocuments.flatMap((doc) =>
  (Array.isArray(doc.interpretedCandidates) ? doc.interpretedCandidates : []).map((candidate) => ({
    document: doc,
    candidate: { ...candidate, retailer: candidate.retailer ?? doc.retailer ?? doc.owner },
  })),
);
for (const item of unique) {
  const sourceDocument = allCapturedDocuments.find((doc) =>
    (item.source_evidence.sha256 && doc.sha256 === item.source_evidence.sha256)
    || (item.source_evidence.final_url && doc.finalUrl === item.source_evidence.final_url),
  ) ?? null;
  item.evidence_linkage = matchPromotionEvidence({
    promotion: { ...item.candidate, retailer: item.retailer },
    sourceDocument,
    legalCandidatesByDocument,
  });
  item.review.legal_link_status = item.evidence_linkage.legalLinkStatus;
  item.review.blocking_reasons.push(...item.evidence_linkage.blockingReasons);
}
const sourceCaptureSummary = sourceResults.map(({ file, data }) => ({
  file, source_id: data.id ?? null, retailer: data.owner ?? null,
  capture_status: data.captureStatus ?? 'unknown',
  documents: Array.isArray(data.documents) ? data.documents.length : 0,
  failures: Array.isArray(data.failures) ? data.failures.length : 0,
  raw_candidates: Array.isArray(data.interpretedCandidates) ? data.interpretedCandidates.length : 0,
  views_captured: Number.isInteger(data.capturedViews) ? data.capturedViews : null,
  views_expected: Number.isInteger(data.expectedViews) ? data.expectedViews : null,
  promotion_candidates: Number.isInteger(data.promotionCandidates) ? data.promotionCandidates : null,
  failure_reasons: (Array.isArray(data.failures) ? data.failures : []).map((failure) => ({
    url: failure.requestedUrl ?? null, error: failure.error ?? 'unknown',
  })),
}));
const summary = {
  schema_version: 3, generated_at: new Date().toISOString(),
  source_result_files: files, source_result_count: sourceResults.length,
  unreadable_source_result_count: readErrors.length, source_result_errors: readErrors,
  source_capture_summary: sourceCaptureSummary,
  failed_source_count: sourceCaptureSummary.filter((item) => item.capture_status === 'failed').length,
  partial_source_count: sourceCaptureSummary.filter((item) => item.capture_status === 'partial').length,
  completed_source_count: sourceCaptureSummary.filter((item) => ['complete', 'crawl_completed_discovered_scope'].includes(item.capture_status)).length,
  raw_candidate_count: sourceResults.reduce((n, item) => n + (Array.isArray(item.data.interpretedCandidates) ? item.data.interpretedCandidates.length : 0), 0),
  candidate_count: unique.length,
  pending_human_legal_review: unique.filter((item) => item.review.status === 'pending_human_legal_review').length,
  expired_candidate_count: unique.filter((item) => item.review.status === 'expired_candidate').length,
  calculator_eligible: 0,
  legal_link_status_counts: unique.reduce((counts, item) => {
    const status = item.evidence_linkage?.legalLinkStatus ?? 'not_evaluated';
    counts[status] = (counts[status] ?? 0) + 1;
    return counts;
  }, {}),
  policy: 'Evidence is preserved for review only. This file is not an ingestion payload and cannot publish or activate promotions.',
  candidates: unique,
};
await mkdir(outputDir, { recursive: true });
await writeFile(path.join(outputDir, 'promotion-review-queue.json'), JSON.stringify(summary, null, 2));

// D1 receives detections as pending_review only. Keep legal documents as
// evidence references; never promote a same-source legal page to legal_url
// unless the parser explicitly links it to the candidate.
const ingestPromotions = unique.flatMap((item) => {
  const candidate = item.candidate ?? {};
  const retailer = String(item.retailer ?? '').trim();
  const sourceUrl = item.source_evidence?.final_url ?? candidate.sourceUrl ?? null;
  let parsedSource;
  try { parsedSource = new URL(sourceUrl); } catch { parsedSource = null; }
  if (!retailer || parsedSource?.protocol !== 'https:' || !parsedSource.hostname) return [];
  const dateOnly = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  const weekdays = Array.isArray(candidate.weekdays)
    ? [...new Set(candidate.weekdays.filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))]
    : [];
  const payload = {
    candidate,
    review: item.review,
    source_evidence: item.source_evidence,
    evidence_occurrences: item.evidence_occurrences,
    same_source_legal_documents: item.same_source_legal_documents,
    evidence_linkage: item.evidence_linkage,
    policy: 'Unverified detection. Pending human legal review. Not calculator eligible.',
  };
  return [{
    id: item.id,
    retailer,
    zone: 'argentina',
    kind: ['shelf', 'financial'].includes(candidate.kind) ? candidate.kind : null,
    mechanic: typeof candidate.mechanic === 'string' ? candidate.mechanic : null,
    value: Number.isFinite(candidate.value) ? candidate.value : null,
    valid_from: dateOnly(candidate.validFrom),
    valid_through: dateOnly(candidate.validThrough),
    weekdays,
    store_ids: [],
    payment_method_ids: [],
    eans: [],
    excluded_eans: [],
    minimum_purchase_cents: null,
    cap_cents: null,
    cap_period_key: null,
    cap_unlimited: false,
    benefit_type: null,
    channel: null,
    branch_ids: [],
    membership_id: null,
    source_url: parsedSource.toString(),
    // No legal URL is assigned from same-source proximity alone.
    legal_url: null,
    observed_at: item.observed_at ?? summary.generated_at,
    payload,
  }];
});
const ingestPayload = {
  schema_version: 1,
  generated_at: summary.generated_at,
  policy: 'All records are imported as pending_review. No candidate is activated or published.',
  promotions: ingestPromotions,
};
await writeFile(path.join(outputDir, 'promotion-ingest-payload.json'), JSON.stringify(ingestPayload, null, 2));
const cell = (value) => String(value ?? '—').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
const md = [
  '# Cola global de revisión legal de promociones', '',
  `Generada: ${summary.generated_at}`,
  `Resultados de fuente: ${summary.source_result_count} · Candidatos detectados: ${summary.raw_candidate_count} · Candidatos únicos: ${summary.candidate_count}`,
  `Archivos ilegibles: ${summary.unreadable_source_result_count}`,
  `Candidatos vencidos: ${summary.expired_candidate_count} · Pendientes de revisión: ${summary.pending_human_legal_review}`,
  '**Aplicables al calculador: 0.** Ningún candidato se activa automáticamente.', '',
  '| Comercio | Mecánica | Valor detectado | Vigencia detectada | Evidencias | Estado |',
  '|---|---|---:|---|---:|---|',
  ...unique.map((item) => '| ' + [
    cell(item.retailer), cell(item.candidate.mechanic), cell(item.candidate.value),
    cell([item.candidate.validFrom, item.candidate.validThrough].filter(Boolean).join(' a ') || 'No confirmada'),
    String(item.evidence_occurrences.length), 'Pendiente de revisión legal',
  ].join(' | ') + ' |'),
  '',
  '',
  '## Estado de captura por fuente',
  '| Fuente | Estado | Documentos | Vistas capturadas | Candidatos detectados | Fallos |',
  '|---|---|---:|---:|---:|---:|',
  ...sourceCaptureSummary.map((item) => '| ' + [
    cell(item.retailer ?? item.source_id ?? item.file), cell(item.capture_status),
    String(item.documents),
    item.views_expected === null ? '—' : `${item.views_captured}/${item.views_expected}`,
    String(item.promotion_candidates ?? item.raw_candidates), String(item.failures),
  ].join(' | ') + ' |'),
  '',
  ...sourceCaptureSummary.filter((item) => item.failures > 0).flatMap((item) => [
    '### Fallos: ' + cell(item.retailer ?? item.source_id),
    ...item.failure_reasons.map((failure) => '- ' + cell(failure.url) + ': ' + cell(failure.error)),
  ]),
  '',
  '## Regla de seguridad',
  'Los documentos legales de una misma fuente se listan como referencias para revisión, no como términos jurídicos vinculados automáticamente. La ausencia de un dato no se interpreta como “sin tope”, “sin mínimo” ni “acumulable”.',
  'La cola no se envía a D1 y no constituye una carga de promociones.',
].join('\n');
await writeFile(path.join(outputDir, 'promotion-review-queue.md'), md);
console.log(JSON.stringify({
  sourceResultCount: summary.source_result_count, unreadableSourceResultCount: summary.unreadable_source_result_count,
  rawCandidateCount: summary.raw_candidate_count, candidateCount: summary.candidate_count,
  calculatorEligible: 0, ingestPending: ingestPromotions.length, output: ['promotion-review-queue.json', 'promotion-review-queue.md', 'promotion-ingest-payload.json'],
}, null, 2));
