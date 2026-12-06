import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const outputDir = process.env.OUTPUT_DIR ?? 'official-source-evidence';
const files = (await readdir(outputDir)).filter((name) => /^source-.+-result\.json$/.test(name)).sort();
const sourceResults = await Promise.all(files.map(async (name) => ({
  file: name,
  data: JSON.parse(await readFile(path.join(outputDir, name), 'utf8')),
})));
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
const candidates = [];
for (const { file, data } of sourceResults) {
  const docs = Array.isArray(data.documents) ? data.documents : [];
  const legalDocs = docs.filter((doc) => /legal|bases|condiciones|terminos|términos|pdf/i.test(
    String(doc.linkLabel ?? '') + ' ' + String(doc.finalUrl ?? ''),
  ));
  for (const candidate of (Array.isArray(data.interpretedCandidates) ? data.interpretedCandidates : [])) {
    const evidence = candidate.evidence ?? {};
    const evidenceDocument = docs.find((doc) => doc.finalUrl === evidence.finalUrl)
      ?? docs.find((doc) => doc.sha256 && doc.sha256 === evidence.sha256);
    const identity = [candidate.sourceId, evidence.sha256, candidate.mechanic,
      candidate.value, candidate.validFrom, candidate.validThrough,
      candidate.weekdays?.join(',') ?? '', candidate.sourceExcerpt].join('|');
    const id = 'cand_' + createHash('sha256').update(identity).digest('hex').slice(0, 24);
    candidates.push({
      id,
      retailer: candidate.retailer ?? data.owner ?? null,
      source_id: candidate.sourceId ?? data.id ?? null,
      observed_at: candidate.observedAt ?? data.checkedAt ?? null,
      candidate,
      source_evidence: {
        requested_url: evidence.requestedUrl ?? evidenceDocument?.requestedUrl ?? null,
        final_url: evidence.finalUrl ?? evidenceDocument?.finalUrl ?? candidate.sourceUrl ?? null,
        sha256: evidence.sha256 ?? evidenceDocument?.sha256 ?? null,
        snapshot_path: evidence.snapshotPath ?? evidenceDocument?.snapshotPath ?? null,
        content_type: evidence.contentType ?? evidenceDocument?.contentType ?? null,
        http_status: evidence.httpStatus ?? evidenceDocument?.httpStatus ?? null,
        capture_quality: evidence.captureQuality ?? evidenceDocument?.captureQuality ?? 'unknown',
        evidence_part: evidence.evidencePart ?? candidate.evidencePart ?? null,
        excerpt: candidate.sourceExcerpt ?? '',
      },
      same_source_legal_documents: legalDocs.map((doc) => ({
        final_url: doc.finalUrl, sha256: doc.sha256, snapshot_path: doc.snapshotPath,
        content_type: doc.contentType, capture_quality: doc.captureQuality,
        relationship: 'same_registered_source_only_not_legally_linked',
      })),
      review: {
        status: 'pending_human_legal_review',
        calculator_eligible: false,
        checklist: Object.fromEntries(checklist.map((key) => [key, 'not_verified'])),
        parser_missing_checks: candidate.missingChecks ?? [],
        blocking_reasons: [
          'La detección automática solo identifica un candidato; no acredita condiciones legales.',
          ...(candidate.missingChecks ?? []).map((key) => 'Falta verificar: ' + key),
          ...(!(evidence.sha256 ?? evidenceDocument?.sha256) ? ['No hay hash de evidencia asociado al candidato.'] : []),
          ...(!evidenceDocument ? ['No se pudo asociar el candidato a un documento capturado inequívoco.'] : []),
        ],
      },
      source_result_file: file,
    });
  }
}
candidates.sort((a,b) => a.id.localeCompare(b.id));
const unique = [...new Map(candidates.map((item) => [item.id,item])).values()];
const summary = {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  source_result_files: files,
  source_result_count: sourceResults.length,
  candidate_count: unique.length,
  pending_human_legal_review: unique.length,
  calculator_eligible: 0,
  policy: 'Evidence is preserved for review only. This file is not an ingestion payload and cannot publish or activate promotions.',
  candidates: unique,
};
await mkdir(outputDir, { recursive: true });
await writeFile(path.join(outputDir, 'promotion-review-queue.json'), JSON.stringify(summary, null, 2));
const md = [
  '# Cola de revisión legal de promociones', '',
  `Generada: ${summary.generated_at}`,
  `Fuentes procesadas: ${summary.source_result_count} · Candidatos: ${summary.candidate_count}`,
  '**Aplicables al calculador: 0.** Ningún candidato se activa automáticamente.', '',
  '| Comercio | Mecánica | Valor detectado | Vigencia detectada | Evidencia | Estado |',
  '|---|---|---:|---|---|---|',
  ...unique.map((item) => [item.retailer, item.candidate.mechanic,
    item.candidate.value ?? '—',
    [item.candidate.validFrom, item.candidate.validThrough].filter(Boolean).join(' a ') || 'No confirmada',
    item.source_evidence.sha256 ? item.source_evidence.sha256.slice(0,12) : 'Sin hash',
    'Pendiente de revisión legal'].join(' | ').replace(/\\|/g,'/').replace(/^/,'| ').concat(' |')),
  '',
  '## Regla de seguridad',
  'Los documentos legales de una misma fuente se listan como referencias para revisión, no como términos jurídicos vinculados automáticamente. La ausencia de un dato no se interpreta como “sin tope”, “sin mínimo” ni “acumulable”.',
  'La cola no se envía a D1 y no constituye una carga de promociones.',
].join('\\n');
await writeFile(path.join(outputDir, 'promotion-review-queue.md'), md);
console.log(JSON.stringify({ sourceResultCount: summary.source_result_count,
  candidateCount: summary.candidate_count, calculatorEligible: 0,
  output: ['promotion-review-queue.json','promotion-review-queue.md'] }, null, 2));
