import test from 'node:test';
import assert from 'node:assert/strict';
import { documentQuality } from '../src/document-quality.js';

test('rejects long Coto HTTP 200 challenge templates instead of calling them captured text', () => {
  const errorText = 'COTO | Supermercado online. En este momento no pudimos completar tu solicitud. Por favor, intentá nuevamente. '
    + 'Contenido técnico repetido. '.repeat(12000);
  assert.equal(documentQuality({
    ok: true,
    truncated: false,
    documentType: 'html_or_text',
    legalTextExtracted: true,
    textLength: errorText.length,
    extractedText: errorText,
  }), 'blocked_or_error_page');
});

test('keeps substantial official promotion terms eligible for evidence review', () => {
  const text = 'LEGALES COTO. Términos y Condiciones de Descuentos. 25% de descuento los lunes. '
    + 'Condiciones de vigencia, sucursales, medios de pago y exclusiones. '.repeat(10);
  assert.equal(documentQuality({
    ok: true,
    truncated: false,
    documentType: 'html_or_text',
    legalTextExtracted: true,
    textLength: text.length,
    extractedText: text,
  }), 'captured_text');
});

test('preserves explicit PDF and image OCR review states', () => {
  assert.equal(documentQuality({
    ok: true, truncated: false, documentType: 'pdf', pdfOcrStatus: 'completed',
    legalTextExtracted: true, textLength: 1000, extractedText: 'Legal terms',
  }), 'pdf_text_and_ocr_review_required');
  assert.equal(documentQuality({
    ok: true, truncated: false, documentType: 'image', imageOcrStatus: 'completed',
    legalTextExtracted: true, textLength: 1000, extractedText: 'Promo 20%',
  }), 'image_ocr_only_review_required');
});
