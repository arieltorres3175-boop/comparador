const ACCESS_CHALLENGE_PATTERN = /en este momento no pudimos completar tu solicitud|no pudimos completar tu solicitud|por favor[, ]+intent[aá] nuevamente|access denied|request blocked|captcha|cloudflare|web page blocked|se produjo un error al obtener el menu|error al obtener el men[uú]/i;

export function documentQuality(doc = {}) {
  if (!doc.ok) return 'http_error';
  if (doc.truncated) return 'truncated';
  const extracted = String(doc.extractedText ?? doc.pdfOcrText ?? '');
  if (ACCESS_CHALLENGE_PATTERN.test(extracted)) return 'blocked_or_error_page';
  if (doc.documentType === 'pdf') {
    if (doc.pdfOcrStatus !== 'completed') return 'pdf_ocr_incomplete_review_required';
    return 'pdf_text_and_ocr_review_required';
  }
  if (doc.documentType === 'image' && doc.imageOcrStatus === 'completed') return 'image_ocr_only_review_required';
  if (!doc.legalTextExtracted) return 'empty_text';
  if (doc.textLength < 80) return 'short_text_review_required';
  return 'captured_text';
}
