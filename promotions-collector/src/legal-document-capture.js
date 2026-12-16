import { mkdir, writeFile, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { interpretCarrefourLegalDocument } from './legal-terms.js';

const execFileAsync = promisify(execFile);
const ALLOWED_HOSTS = new Set(['carrefour.com.ar', 'www.carrefour.com.ar', 'folletos.carrefour.com.ar']);
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_PAGES = Math.max(1, Math.min(30, Number(process.env.MAX_LEGAL_PAGES || 30)));

function configuredExternalLegalHosts() {
  return new Set(String(process.env.CARREFOUR_LEGAL_EXTERNAL_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => /^[a-z0-9.-]+$/.test(host) && !host.startsWith('.') && !host.endsWith('.')));
}

export function validateCarrefourRetailerUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || !ALLOWED_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password) return null;
  return url.toString();
}

export function validateCarrefourLegalUrl(value) {
  const retailerUrl = validateCarrefourRetailerUrl(value);
  if (retailerUrl) return retailerUrl;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password ||
      !configuredExternalLegalHosts().has(url.hostname.toLowerCase())) return null;
  return url.toString();
}

function cleanText(value = '') {
  return value.replace(/\u00a0/g, ' ').replace(/[\t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export function assessPdfCaptureCompleteness({ totalPages, textPages = [], ocrPages = [] } = {}) {
  const capturedPages = ocrPages.length || textPages.length;
  const ocrIncomplete = ocrPages.some((page) => !String(page?.text ?? '').trim());
  const knownPageCount = Number.isInteger(totalPages) && totalPages > 0;
  return {
    capturedPages,
    complete: knownPageCount && capturedPages >= totalPages && !ocrIncomplete,
    ocrIncomplete,
    pageCountKnown: knownPageCount,
  };
}

export async function requestCarrefourOfficialUrl(request, value, options = {}) {
  let currentUrl = validateCarrefourLegalUrl(value);
  if (!currentUrl) throw new Error('URL legal fuera de los dominios oficiales permitidos');
  const visited = new Set();
  for (let hop = 0; hop <= 5; hop += 1) {
    if (visited.has(currentUrl)) throw new Error('Bucle de redirección detectado al recuperar el legal');
    visited.add(currentUrl);
    const response = await request.get(currentUrl, { ...options, maxRedirects: 0 });
    const status = response.status();
    if (status < 300 || status >= 400) {
      if (!response.ok()) throw new Error('HTTP ' + status + ' al recuperar el documento legal');
      return { response, finalUrl: currentUrl };
    }
    const location = response.headers()['location'];
    if (!location || hop === 5) throw new Error('Redirección legal incompleta o con demasiados saltos');
    const nextUrl = validateCarrefourLegalUrl(new URL(location, currentUrl).toString());
    if (!nextUrl) throw new Error('Redirección legal fuera de los dominios oficiales permitidos');
    currentUrl = nextUrl;
  }
  throw new Error('No se pudo resolver la redirección legal');
}

async function expandDocument(page) {
  for (let round = 0; round < 5; round += 1) {
    const controls = page.locator('button,[role="button"],[aria-expanded="false"]');
    const count = Math.min(await controls.count(), 150);
    let clicked = 0;
    for (let i = 0; i < count; i += 1) {
      const control = controls.nth(i);
      const label = (await control.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      const expanded = await control.getAttribute('aria-expanded').catch(() => null);
      if (expanded === 'true') continue;
      if (!/ver más|leer más|mostrar más|ver condiciones|bases y condiciones|términos|continuar leyendo|ver legales|desplegar/i.test(label)) continue;
      if (await control.isVisible().catch(() => false)) {
        await control.click({ timeout: 1800 }).catch(() => {});
        clicked += 1;
      }
    }
    if (!clicked) break;
    await page.waitForTimeout(250);
  }
}

async function capturePdf(request, url, destination) {
  const { response, finalUrl } = await requestCarrefourOfficialUrl(request, url, { timeout: 45000 });
  const contentType = response.headers()['content-type'] || '';
  const bytes = await response.body();
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new Error('PDF supera el límite de 20 MB');
  if (!contentType.toLowerCase().includes('pdf') && !bytes.subarray(0, 5).toString().startsWith('%PDF-')) {
    throw new Error('El enlace declarado como PDF no devolvió un documento PDF');
  }
  await writeFile(destination, bytes);
  let text = '';
  let textPages = [];
  let totalPages = null;
  let extractionStatus = 'pdf_saved_text_extraction_pending';
  try {
    const info = await execFileAsync('pdfinfo', [destination], { timeout: 15000, maxBuffer: 1024 * 1024 });
    totalPages = Number(info.stdout.match(/^Pages:\s+(\d+)/m)?.[1] ?? 0) || null;
  } catch {
    extractionStatus = 'pdf_page_count_unavailable';
  }
  try {
    const args = ['-f', '1', '-l', String(MAX_PAGES), '-layout', destination, '-'];
    const result = await execFileAsync('pdftotext', args, { timeout: 30000, maxBuffer: 20 * 1024 * 1024 });
    const extractedPages = result.stdout.split(/\f/);
    if (extractedPages.length && !extractedPages[extractedPages.length - 1].trim()) extractedPages.pop();
    textPages = extractedPages.map((page) => cleanText(page));
    text = textPages.filter(Boolean).join('\n\n');
    if (text) extractionStatus = 'pdf_text_extracted';
  } catch {
    // A scanned PDF may have no text layer; fall back to page rendering + Spanish OCR.
  }
  const ocrPages = [];
  if (!text) {
    const prefix = destination.replace(/\.pdf$/i, '-render');
    try {
      await execFileAsync('pdftoppm', ['-f', '1', '-l', String(MAX_PAGES), '-png', '-r', '160', destination, prefix], { timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
      const files = (await readdir(path.dirname(destination)))
        .filter((name) => name.startsWith(path.basename(prefix)) && name.endsWith('.png'))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      for (const file of files) {
        try {
          const result = await execFileAsync('tesseract', [path.join(path.dirname(destination), file), 'stdout', '-l', 'spa+eng', '--psm', '3'], { timeout: 45000, maxBuffer: 8 * 1024 * 1024 });
          const pageText = cleanText(result.stdout);
          ocrPages.push({ artifact: path.relative(path.dirname(destination), path.join(path.dirname(destination), file)), text: pageText });
        } catch {
          ocrPages.push({ artifact: path.relative(path.dirname(destination), path.join(path.dirname(destination), file)), text: '', extractionStatus: 'ocr_failed' });
        }
      }
      text = ocrPages.map((page) => page.text).filter(Boolean).join('\n\n');
      if (text) extractionStatus = 'pdf_ocr_extracted';
    } catch {
      // Preserve the original PDF even when rendering/OCR dependencies are unavailable.
    }
  }
  const completeness = assessPdfCaptureCompleteness({ totalPages, textPages, ocrPages });
  const { capturedPages, complete } = completeness;
  if (totalPages !== null && totalPages > MAX_PAGES) extractionStatus += '_page_limit_reached';
  return { finalUrl, bytes: bytes.length, contentType, text, textPages, extractionStatus, ocrPages, totalPages, capturedPages, complete };
}

export function extractCarrefourLegalLinkCandidates(anchors = [], sourceUrl = '') {
  const candidates = [];
  const seen = new Set();
  for (const anchor of anchors) {
    const href = validateCarrefourLegalUrl(anchor?.href);
    if (!href) continue;
    const label = cleanText(anchor?.label ?? '');
    const context = cleanText(anchor?.context ?? '');
    const explicitLabel = /ver\s+legal(?:es)?|bases\s+y\s+condiciones|t[eé]rminos\s+y\s+condiciones|ver\s+condiciones|legales/i.test(label);
    const explicitPath = /\/(?:legales?|legal|bases-y-condiciones|terminos-y-condiciones)(?:[/?#.-]|$)/i.test(new URL(href).pathname);
    if (!explicitLabel && !explicitPath) continue;
    const key = href + '|' + label;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      href,
      label: label || null,
      context: context.slice(0, 1200) || null,
      sourceUrl,
      discoveryMethod: explicitLabel ? 'explicit_legal_link_label' : 'explicit_legal_url_path',
      confidence: explicitLabel ? 'direct_link_label' : 'legal_path_only',
    });
  }
  return candidates;
}

export async function discoverCarrefourLegalLinks({ browser, promotions = [] }) {
  const groups = new Map();
  for (const promotion of promotions) {
    if (promotion?.inlineLegalText) continue;
    const sourceUrl = validateCarrefourRetailerUrl(promotion?.linkUrl);
    if (!sourceUrl || validateCarrefourLegalUrl(promotion?.legalUrl)) continue;
    const group = groups.get(sourceUrl) ?? [];
    group.push(promotion);
    groups.set(sourceUrl, group);
  }

  const discoveries = [];
  for (const [sourceUrl, group] of groups) {
    let page;
    let candidates = [];
    let status = 'discovery_pending';
    let warning = null;
    try {
      page = await browser.newPage({ locale: 'es-AR' });
      await page.route('**/*', async (route) => {
        if (route.request().isNavigationRequest() && !validateCarrefourRetailerUrl(route.request().url())) {
          await route.abort();
          return;
        }
        await route.continue();
      });
      const response = await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      if (!response?.ok() || !validateCarrefourRetailerUrl(page.url())) {
        throw new Error('No se pudo abrir la página oficial de destino de la promoción');
      }
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      await expandDocument(page);
      const anchors = await page.locator('a[href]').evaluateAll((elements) => elements.map((element) => {
        let parent = element;
        for (let depth = 0; parent && depth < 4; depth += 1, parent = parent.parentElement) {
          const text = (parent.innerText || '').replace(/\s+/g, ' ').trim();
          if (text.length > 0 && text.length < 1800) {
            return {
              href: element.href,
              label: (element.innerText || element.getAttribute('aria-label') || element.title || '').replace(/\s+/g, ' ').trim(),
              context: text,
            };
          }
        }
        return {
          href: element.href,
          label: (element.innerText || element.getAttribute('aria-label') || element.title || '').replace(/\s+/g, ' ').trim(),
          context: '',
        };
      }));
      candidates = extractCarrefourLegalLinkCandidates(anchors, page.url());
      status = candidates.length === 0 ? 'no_explicit_legal_link_found' : candidates.length === 1 ? 'single_candidate_found' : 'multiple_candidates_found';
    } catch (error) {
      status = 'discovery_failed_retry';
      warning = error instanceof Error ? error.message : String(error);
    } finally {
      await page?.close().catch(() => {});
    }
    for (const promotion of group) {
      discoveries.push({
        promotionId: promotion.id,
        sourceUrl,
        status,
        candidates,
        warning,
      });
    }
  }

  const byPromotion = new Map(discoveries.map((item) => [item.promotionId, item]));
  const enrichedPromotions = promotions.map((promotion) => {
    if (promotion?.inlineLegalText) return { ...promotion, legalDiscovery: { status: 'inline_legal_text_available', candidates: [] } };
    if (validateCarrefourLegalUrl(promotion?.legalUrl)) return { ...promotion, legalDiscovery: { status: 'explicit_legal_link_on_banner', candidates: [] } };
    const discovery = byPromotion.get(promotion.id);
    if (!discovery) return { ...promotion, legalDiscovery: { status: 'source_page_unavailable', candidates: [] } };
    // Only one explicit legal link found on this promotion's own destination can be promoted
    // to legalUrl. Multiple candidates remain unresolved; no text-similarity guessing.
    const uniqueHrefs = [...new Set(discovery.candidates.map((candidate) => candidate.href))];
    if (uniqueHrefs.length === 1 && discovery.status === 'single_candidate_found') {
      return { ...promotion, legalUrl: uniqueHrefs[0], legalDiscovery: discovery };
    }
    return { ...promotion, legalDiscovery: discovery };
  });
  return { promotions: enrichedPromotions, discoveries };
}

export async function captureCarrefourLegalDocuments({ browser, request, promotions = [], outputDir }) {
  const evidenceDir = path.join(outputDir, 'legal-documents');
  await mkdir(evidenceDir, { recursive: true });
  const unique = new Map();
  for (const promotion of promotions) {
    const url = validateCarrefourLegalUrl(promotion.legalUrl);
    if (url && !unique.has(url)) unique.set(url, []);
    if (url) unique.get(url).push(promotion.id);
  }

  const documents = [];
  for (const [url, promotionIds] of unique) {
    const id = createHash('sha256').update(url).digest('hex').slice(0, 16);
    const record = {
      id, requestedUrl: url, promotionIds, capturedAt: new Date().toISOString(),
      status: 'capture_pending', pages: [], fullText: '', warnings: [],
    };
    let page;
    try {
      page = await browser.newPage({ locale: 'es-AR' });
      await page.route('**/*', async (route) => {
        if (route.request().isNavigationRequest() && !validateCarrefourLegalUrl(route.request().url())) {
          await route.abort();
          return;
        }
        await route.continue();
      });
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      const finalUrl = validateCarrefourLegalUrl(page.url());
      if (!finalUrl) throw new Error('Redirección fuera de dominios oficiales permitidos');
      if (!response?.ok()) throw new Error('HTTP ' + (response?.status() ?? 'sin respuesta'));
      const contentType = response.headers()['content-type'] || '';
      if (contentType.toLowerCase().includes('pdf') || /\.pdf(?:$|[?#])/i.test(finalUrl)) {
        const pdfPath = path.join(evidenceDir, id + '.pdf');
        const pdf = await capturePdf(request, finalUrl, pdfPath);
        record.finalUrl = pdf.finalUrl;
        record.contentType = pdf.contentType;
        record.artifact = path.relative(outputDir, pdfPath);
        record.bytes = pdf.bytes;
        record.fullText = pdf.text;
        record.pages = pdf.ocrPages?.length ? pdf.ocrPages.map((item, index) => ({ index: index + 1, url: finalUrl, text: item.text, artifact: item.artifact, extractionStatus: item.extractionStatus ?? pdf.extractionStatus })) : pdf.textPages?.length ? pdf.textPages.map((pageText, index) => ({ index: index + 1, url: finalUrl, text: pageText, extractionStatus: pdf.extractionStatus })) : [{ index: 1, url: finalUrl, text: pdf.text, extractionStatus: pdf.extractionStatus }];
        record.totalPages = pdf.totalPages;
        record.capturedPages = pdf.capturedPages;
        record.status = !pdf.text ? 'captured_text_pending' : pdf.complete ? 'captured_text' : 'captured_text_partial';
        if (!pdf.complete) record.warnings.push('El PDF no pudo confirmarse completo o supera el límite de 30 páginas; se conserva y queda pendiente de captura adicional.');
      } else {
        await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
        const visited = new Set();
        let currentUrl = finalUrl;
        for (let index = 0; index < MAX_PAGES && currentUrl && !visited.has(currentUrl); index += 1) {
          visited.add(currentUrl);
          if (index > 0) {
            const next = await page.goto(currentUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
            const redirected = validateCarrefourLegalUrl(page.url());
            if (!next?.ok() || !redirected) throw new Error('No se pudo recuperar la página ' + (index + 1));
          }
          await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
          await expandDocument(page);
          await page.evaluate(async () => {
            const step = Math.max(500, Math.floor(window.innerHeight * 0.8));
            for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
              window.scrollTo(0, y);
              await new Promise(resolve => setTimeout(resolve, 80));
            }
            window.scrollTo(0, 0);
          });
          const extracted = await page.evaluate(() => ({
            title: document.title,
            text: document.body?.innerText || '',
            html: document.documentElement.outerHTML,
            canonical: document.querySelector('link[rel="canonical"]')?.href || location.href,
          }));
          const pageText = cleanText(extracted.text);
          const htmlPath = path.join(evidenceDir, id + '-page-' + (index + 1) + '.html');
          await writeFile(htmlPath, extracted.html, 'utf8');
          record.pages.push({
            index: index + 1, url: currentUrl, canonicalUrl: extracted.canonical,
            title: extracted.title, text: pageText,
            artifact: path.relative(outputDir, htmlPath),
            extractionStatus: pageText ? 'html_text_extracted' : 'empty_text',
          });
          const nextHref = await page.locator('a[rel="next"],a[aria-label*="siguiente" i],a[aria-label*="next" i]').first().getAttribute('href').catch(() => null);
          if (!nextHref) break;
          const nextUrl = new URL(nextHref, currentUrl).toString();
          currentUrl = validateCarrefourLegalUrl(nextUrl);
          if (!currentUrl) {
            record.warnings.push('Se encontró un enlace de paginación fuera de dominios oficiales; no se siguió.');
            break;
          }
        }
        record.finalUrl = finalUrl;
        record.contentType = contentType;
        record.fullText = record.pages.map((item) => item.text).filter(Boolean).join('\n\n');
        const paginationRemains = Boolean(currentUrl) && record.pages.length >= MAX_PAGES;
        record.status = !record.fullText ? 'captured_text_pending' : paginationRemains ? 'captured_text_partial' : 'captured_text';
        if (paginationRemains) record.warnings.push('Se alcanzó el límite de seguridad de 30 páginas y existe otra página por recuperar; documento pendiente de captura completa.');
      }
    } catch (error) {
      record.status = 'capture_failed_retry';
      record.warnings.push(error instanceof Error ? error.message : String(error));
    } finally {
      await page?.close().catch(() => {});
    }
    record.interpretation = interpretCarrefourLegalDocument(record);
    record.interpretationStatus = record.interpretation.interpretationStatus;
    documents.push(record);
  }

  const byUrl = new Map(documents.map((document) => [document.requestedUrl, document]));
  const enrichedPromotions = promotions.map((promotion) => {
    const url = validateCarrefourLegalUrl(promotion.legalUrl);
    const document = url ? byUrl.get(url) : null;
    return {
      ...promotion,
      legalDocument: document ? {
        id: document.id, status: document.status, requestedUrl: document.requestedUrl,
        finalUrl: document.finalUrl ?? null, fullText: document.fullText,
        pageCount: document.pages.length, artifact: document.artifact ?? null,
        capturedAt: document.capturedAt, warnings: document.warnings,
        interpretation: document.interpretation,
      } : {
        id: null, status: promotion.legalUrl ? 'missing_or_untrusted_link' : 'link_missing',
        requestedUrl: promotion.legalUrl ?? null, fullText: '', pageCount: 0,
        interpretation: null,
      },
      legalInterpretationStatus: document?.interpretationStatus ?? 'pending',
    };
  });
  await writeFile(path.join(evidenceDir, 'manifest.json'), JSON.stringify(documents, null, 2));
  return { promotions: enrichedPromotions, documents };
}
