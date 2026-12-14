import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { isCotoLegalCandidate, reviewCotoCandidate } from './coto-legal-review.js';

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
    // The same official legal text is published on both Coto legal pages. Source IDs identify capture routes,
    // not distinct promotions; deduplicate across routes while preserving every evidence occurrence below.
    const identity = [candidate.retailer ?? data.owner, candidate.mechanic,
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
    const cotoCandidate = isCotoLegalCandidate(candidate, candidate.sourceId ?? data.id);
    const cotoReview = cotoCandidate ? reviewCotoCandidate(candidate, occurrence) : null;
    if (!grouped.has(id)) {
      grouped.set(id, {
        id, retailer: candidate.retailer ?? data.owner ?? null,
        source_id: candidate.sourceId ?? data.id ?? null,
        observed_at: candidate.observedAt ?? data.checkedAt ?? null,
        candidate: cotoReview ? { ...candidate, reviewStatus: cotoReview.status, calculatorEligible: false } : candidate,
        source_evidence: occurrence,
        evidence_occurrences: [],
        same_source_legal_documents: legalDocs.map((doc) => ({
          final_url: doc.finalUrl, sha256: doc.sha256, snapshot_path: doc.snapshotPath,
          content_type: doc.contentType, capture_quality: doc.captureQuality,
          relationship: 'same_registered_source_only_not_legally_linked',
        })),
        review: cotoReview ?? {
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
  pending_human_legal_review: unique.filter((item) => isCotoLegalCandidate(item.candidate, item.source_id) && item.review.human_review_status !== 'approved').length
    + unique.filter((item) => !isCotoLegalCandidate(item.candidate, item.source_id) && item.review.status === 'pending_human_legal_review').length,
  human_reviewed_coto_candidate_count: unique.filter((item) => isCotoLegalCandidate(item.candidate, item.source_id) && item.review.human_review_status === 'approved').length,
  coto_automated_checks_passed_pending_human_count: unique.filter((item) => isCotoLegalCandidate(item.candidate, item.source_id) && item.review.automated_audit_status === 'automated_checks_passed' && item.review.human_review_status !== 'approved').length,
  coto_automated_checks_blocked_count: unique.filter((item) => isCotoLegalCandidate(item.candidate, item.source_id) && item.review.automated_audit_status === 'automated_checks_blocked').length,
  expired_candidate_count: unique.filter((item) => item.review.status === 'expired_candidate').length,
  calculator_eligible: 0,
  policy: 'Evidence is preserved for review only. This file is not an ingestion payload and cannot publish or activate promotions.',
  candidates: unique,
};
await mkdir(outputDir, { recursive: true });
await writeFile(path.join(outputDir, 'promotion-review-queue.json'), JSON.stringify(summary, null, 2));

function resolvePaymentMethods(keywords, sourceExcerpt = '') {
  const aliases = [
    { pattern: /^(?:mercado pago|mercadopago)$/, id: 'wallet:mercado_pago', label: 'Mercado Pago', group: 'wallet' },
    { pattern: /^modo$/, id: 'wallet:modo', label: 'MODO', group: 'wallet' },
    { pattern: /^cuenta dni$/, id: 'wallet:cuenta_dni', label: 'Cuenta DNI', group: 'wallet' },
    { pattern: /^personal pay$/, id: 'wallet:personal_pay', label: 'Personal Pay', group: 'wallet' },
    { pattern: /^naranja x$/, id: 'wallet:naranja_x', label: 'Naranja X', group: 'wallet' },
    { pattern: /^(?:tarjeta tci|coto tci)$/, id: 'card:tci', label: 'Tarjeta TCI', group: 'card' },
    { pattern: /^visa$/, id: 'card:visa', label: 'Visa', group: 'card' },
    { pattern: /^mastercard$/, id: 'card:mastercard', label: 'Mastercard', group: 'card' },
    { pattern: /^american express$/, id: 'card:american_express', label: 'American Express', group: 'card' },
    { pattern: /^tarjeta de cr[eé]dito$/, id: 'card:credit', label: 'Tarjeta de crédito', group: 'card' },
    { pattern: /^tarjeta de d[eé]bito$/, id: 'card:debit', label: 'Tarjeta de débito', group: 'card' },
    { pattern: /^banco ([a-záéíóúñ ]+)$/, id: null, label: null, group: 'bank' },
  ];
  const resolved = [];
  const unresolved = [];
  for (const raw of keywords) {
    const keyword = String(raw).trim().toLocaleLowerCase('es-AR').replace(/\s+/g, ' ');
    // Generic references such as "banco utilizado en el pago" are not bank identities.
    if (/^banco (?:utilizado(?: en el pago)?|emisor|asociado|correspondiente|de origen)(?: .*)?$/.test(keyword)) continue;
    const alias = aliases.find((entry) => entry.pattern.test(keyword));
    if (!alias) { unresolved.push(raw); continue; }
    if (alias.group === 'bank') {
      const bank = keyword.replace(/^banco\s+/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (!bank) { unresolved.push(raw); continue; }
      resolved.push({ id: `bank:${bank}`, label: `Banco ${bank.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())}`, group: 'bank' });
    } else resolved.push({ id: alias.id, label: alias.label, group: alias.group });
  }
  const unique = [...new Map(resolved.map((item) => [item.id, item])).values()];
  const groups = new Set(unique.map((item) => item.group));

  // A bank + MODO pair is a conjunction only when the captured legal excerpt
  // explicitly associates them. Otherwise preserve it for legal review.
  const bank = unique.find((item) => item.group === 'bank');
  const modo = unique.find((item) => item.id === 'wallet:modo');
  const excerpt = String(sourceExcerpt).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-AR');
  const bankName = bank?.id.replace(/^bank:/, '').replace(/_/g, '[\\s-]+');
  // Require an explicit linguistic link, not mere proximity of the bank and wallet
  // names. This avoids turning two separately mentioned payment options into a conjunction.
  const modoToBank = bankName && new RegExp(
    `modo.{0,120}(?:en\\s+un\\s+pago\\s+con|con|mediante|a traves de|vinculada? a|asociada? a).{0,90}(?:(?:tarjetas?|cuenta)\\s+(?:de\\s+)?(?:credito|debito)?\\s*(?:emitidas?\\s+)?(?:por\\s+)?|(?:banco\\s+))?${bankName}`,
    'i',
  ).test(excerpt);
  const bankToModo = bankName && new RegExp(
    `(?:banco\\s+)?${bankName}.{0,65}(?:pagando|abonando|operando|utilizando|a traves de|mediante).{0,30}modo`,
    'i',
  ).test(excerpt);
  const explicitModoBankPair = Boolean(bank && modo && (modoToBank || bankToModo));

  const qualifyingCards = unique.filter((item) => item.group === 'card');
  const onlySupportedPairAndCards = unique.every((item) =>
    item.group === 'bank' || item.id === 'wallet:modo' || item.group === 'card'
  );
  if (unresolved.length === 0 && onlySupportedPairAndCards && explicitModoBankPair &&
      groups.has('bank') && groups.has('wallet')) {
    return {
      ids: [],
      labels: {},
      status: 'mapped_compound_requirement_pending_app_support',
      unresolved: [],
      requirement: {
        operator: 'all_of',
        methods: [bank, modo].map(({ id, label }) => ({ id, label })),
      },
      qualifying_card_methods_any_of: qualifyingCards.map(({ id, label }) => ({ id, label })),
    };
  }

  const unambiguous = unresolved.length === 0 && unique.length > 0 && groups.size === 1;
  return {
    ids: unambiguous ? unique.map((item) => item.id) : [],
    labels: unambiguous ? Object.fromEntries(unique.map((item) => [item.id, item.label])) : {},
    status: unambiguous ? 'mapped_single_category' : unique.length || unresolved.length
      ? 'requires_payment_combination_review' : 'no_payment_method_detected',
    unresolved: [...unresolved, ...(!unambiguous ? unique.map((item) => item.label) : [])],
    requirement: unambiguous ? { operator: 'any_of', methods: unique.map(({ id, label }) => ({ id, label })) } : null,
  };
}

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
  const arsToCents = (amount) => Number.isFinite(amount) && amount >= 0
    ? Math.round(amount * 100) : null;
  const mechanic = candidate.mechanic === 'percentage_discount' ? 'percentage'
    : typeof candidate.mechanic === 'string' ? candidate.mechanic : null;
  const paymentKeywords = Array.isArray(candidate.paymentKeywords) ? candidate.paymentKeywords : [];
  const paymentModes = Array.isArray(candidate.paymentModes) ? candidate.paymentModes : [];
  const paymentMapping = resolvePaymentMethods(paymentKeywords, candidate.legalText ?? candidate.sourceExcerpt ?? '');
  const isFinancial = paymentKeywords.length > 0 || paymentModes.length > 0 ||
    candidate.mechanic === 'installments';
  const minimumPurchaseCents = candidate.minimumPurchaseStatus === 'none' ? 0
    : candidate.minimumPurchaseStatus === 'amount' ? arsToCents(candidate.minimumPurchaseArs) : null;
  const capCents = candidate.capStatus === 'amount' ? arsToCents(candidate.capArs) : null;
  const capUnlimited = candidate.capStatus === 'unlimited';
  const benefitType = ['instant_discount', 'reimbursement'].includes(candidate.benefitType)
    ? candidate.benefitType : null;
  const channel = ['online', 'in_store'].includes(candidate.channel) ? candidate.channel : null;
  const mapping = {
    kind: isFinancial ? 'financial' : null,
    mechanic,
    minimum_purchase_cents: minimumPurchaseCents,
    cap_cents: capCents,
    cap_period_key: candidate.capPeriodKey ?? null,
    cap_unlimited: capUnlimited,
    benefit_type: benefitType,
    channel,
    payment_method_ids: paymentMapping.ids,
    payment_method_labels: paymentMapping.labels,
    payment_mapping_status: paymentMapping.status,
    payment_requirement: paymentMapping.requirement ?? null,
    qualifying_card_methods_any_of: paymentMapping.qualifying_card_methods_any_of ?? [],
    unresolved_payment_mapping: paymentMapping.unresolved,
    unmapped_payment_keywords: paymentKeywords,
    unmapped_payment_modes: paymentModes,
    mapping_note: 'Los nombres/modos de pago se conservan como evidencia; no se asignan IDs inexistentes ni se infieren sucursales o canales.',
  };
  const payload = {
    candidate,
    normalized_mapping: mapping,
    review: item.review,
    source_evidence: item.source_evidence,
    evidence_occurrences: item.evidence_occurrences,
    same_source_legal_documents: item.same_source_legal_documents,
    policy: 'Unverified detection. Pending human legal review. Not calculator eligible.',
  };
  return [{
    id: item.id,
    retailer,
    zone: 'argentina',
    kind: mapping.kind,
    mechanic: mapping.mechanic,
    value: Number.isFinite(candidate.value) ? candidate.value : null,
    valid_from: dateOnly(candidate.validFrom),
    valid_through: dateOnly(candidate.validThrough),
    weekdays,
    store_ids: [],
    payment_method_ids: mapping.payment_method_ids,
    eans: [],
    excluded_eans: [],
    minimum_purchase_cents: mapping.minimum_purchase_cents,
    cap_cents: mapping.cap_cents,
    cap_period_key: mapping.cap_period_key,
    cap_unlimited: mapping.cap_unlimited,
    benefit_type: mapping.benefit_type,
    channel: mapping.channel,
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
  `Revisión humana Coto aprobada: ${summary.human_reviewed_coto_candidate_count} · Comprobaciones automáticas superadas (pendientes de revisión humana): ${summary.coto_automated_checks_passed_pending_human_count} · Comprobaciones automáticas con bloqueos: ${summary.coto_automated_checks_blocked_count}`,
  '**Aplicables al calculador: 0.** Ningún candidato se activa automáticamente.', '',
  '| Comercio | Mecánica | Valor detectado | Vigencia detectada | Evidencias | Estado |',
  '|---|---|---:|---|---:|---|',
  ...unique.map((item) => '| ' + [
    cell(item.retailer), cell(item.candidate.mechanic), cell(item.candidate.value),
    cell([item.candidate.validFrom, item.candidate.validThrough].filter(Boolean).join(' a ') || 'No confirmada'),
    String(item.evidence_occurrences.length), cell(isCotoLegalCandidate(item.candidate, item.source_id) ? item.review.status : 'Pendiente de revisión legal'),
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
  'Las comprobaciones automáticas no equivalen a una revisión legal humana. Todos los candidatos Coto no vencidos permanecen pendientes de revisión humana; ninguno queda aprobado ni habilitado para cálculo.',
  'Los documentos legales de una misma fuente se listan como referencias para revisión, no como términos jurídicos vinculados automáticamente. La ausencia de un dato no se interpreta como “sin tope”, “sin mínimo” ni “acumulable”.',
  'La cola no se envía a D1 y no constituye una carga de promociones.',
].join('\n');
await writeFile(path.join(outputDir, 'promotion-review-queue.md'), md);
console.log(JSON.stringify({
  sourceResultCount: summary.source_result_count, unreadableSourceResultCount: summary.unreadable_source_result_count,
  rawCandidateCount: summary.raw_candidate_count, candidateCount: summary.candidate_count,
  humanReviewedCotoCandidateCount: summary.human_reviewed_coto_candidate_count,
  cotoAutomatedChecksPassedPendingHumanCount: summary.coto_automated_checks_passed_pending_human_count,
  cotoAutomatedChecksBlockedCount: summary.coto_automated_checks_blocked_count,
  calculatorEligible: 0, ingestPending: ingestPromotions.length, output: ['promotion-review-queue.json', 'promotion-review-queue.md', 'promotion-ingest-payload.json'],
}, null, 2));
