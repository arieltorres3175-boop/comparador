const COTO_SOURCE_IDS = new Set(['coto-retailer-legal','coto-discounts-terms','coto-tci-legal']);
export function isCotoLegalCandidate(candidate, sourceId) {
  return COTO_SOURCE_IDS.has(String(sourceId ?? candidate?.sourceId ?? '')) || /^Coto(?:\\s+TCI)?$/i.test(String(candidate?.retailer ?? ''));
}
export function reviewCotoCandidate(candidate, evidence, reviewedAt = new Date().toISOString()) {
  const missing = Array.isArray(candidate?.missingChecks) ? candidate.missingChecks : [];
  const hash = evidence?.sha256 ?? candidate?.evidence?.sha256 ?? '';
  // Missing optional promotion attributes are review notes, not reasons to
  // discard a legally captured offer. Classification follows the legal body;
  // unknown fields remain unknown until verified, and never get invented.
  const reviewNotes = missing.map((key) => 'Dato pendiente de confirmar: ' + key + '.');
  const blockers = [];
  if (!/^[a-f0-9]{64}$/i.test(String(hash))) blockers.push('Falta hash SHA-256 del documento legal.');
  if (String(candidate?.sourceExcerpt ?? '').trim().length < 60) blockers.push('El bloque legal es demasiado corto para auditarlo.');
  if (candidate?.paymentPolicy === 'conflicting') blockers.push('Condiciones contradictorias sobre el medio de pago.');
  if (candidate?.scopeConflictCategories?.length) blockers.push('Conflicto entre inclusiones y exclusiones generales.');
  const today = String(reviewedAt).slice(0,10);
  const expired = /^\\d{4}-\\d{2}-\\d{2}$/.test(String(candidate?.validThrough ?? '')) && candidate.validThrough < today;
  if (expired) blockers.push('La vigencia legal finalizó; conservar solo como histórico.');
  return {
    status: expired ? 'expired_candidate' : blockers.length ? 'reviewed_blocked' : 'reviewed_ready_for_mapping',
    calculator_eligible: false, reviewed_at: reviewedAt,
    review_method: 'coto_official_legal_evidence_audit_v1', reviewer: 'assistant_legal_audit',
    parser_missing_checks: missing, review_notes: reviewNotes, blocking_reasons: [...new Set(blockers)],
    decision: expired ? 'No publicar: promoción vencida.' : blockers.length ? 'Revisada; requiere resolver integridad o contradicciones.' : 'Candidato legal identificado por su contenido; listo para mapeo técnico, con datos no expresados pendientes de confirmar y todavía no habilitado.'
  };
}
