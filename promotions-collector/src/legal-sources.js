import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { interpretPromotionText, interpretCotoLegalText, interpretCotoTciLegalText, auditCotoLegalSections } from './promotion-interpreter.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || path.join(ROOT, 'output', 'legal-sources'));
const MAX_LINKS_PER_SOURCE = Number(process.env.LEGAL_MAX_LINKS || 30);
export const LEGAL_SOURCES = [
  { id: 'coto-retailer-legal', retailer: 'Coto', url: 'https://www.coto.com.ar/legales/', fallbackUrls: ['https://www.coto.com.ar/legales/index.html'], authority: 'retailer', captureMode: 'coto-tabs', waitAfterLoadMs: 15_000, followLegalLinks: false },
  { id: 'coto-discounts-terms', retailer: 'Coto', url: 'https://www.coto.com.ar/terminos-descuentos', authority: 'retailer' },
  { id: 'coto-tci-legal', retailer: 'Coto TCI', url: 'https://www.tarjetatci.com.ar/legales.html', authority: 'card_issuer', waitAfterLoadMs: 60_000, followLegalLinks: false },
  { id: 'carrefour-bank-discounts', retailer: 'Carrefour', url: 'https://www.carrefour.com.ar/descuentos-bancarios?filtro=entidad', authority: 'retailer', followLegalLinks: false },
  { id: 'carrefour-bank-legal', retailer: 'Carrefour Banco', url: 'https://carrefourbanco.com.ar/legales/', authority: 'card_issuer', followLegalLinks: false },
  // Mercado Pago benefits are sourced from each supermarket's own promotion and legal pages.
  // This avoids treating Mercado Pago's general portal as a competing source of retailer terms.
  { id: 'maxiconsumo-retailer-promotions-legal', retailer: 'MaxiConsumo', url: 'https://www.maxiconsumo.com/promociones', authority: 'retailer', waitAfterLoadMs: 12000, scrollToBottom: true, followLegalLinks: true },
];

export function selectLegalSources(sourceIds = process.env.LEGAL_SOURCE_IDS, sources = LEGAL_SOURCES) {
  const requested = (Array.isArray(sourceIds) ? sourceIds : String(sourceIds ?? '').split(','))
    .map((value) => String(value).trim()).filter(Boolean);
  if (!requested.length) return sources;
  const selected = sources.filter((source) => requested.includes(source.id));
  const missing = requested.filter((id) => !sources.some((source) => source.id === id));
  if (missing.length) throw new Error('Unknown legal source IDs: ' + missing.join(', '));
  return selected;
}

const legalLinkPattern = /legal|termin|condicion|bases|promoc|descuento|beneficio|banco|tarjeta|pdf/i;
const blockedPagePattern = /access denied|request blocked|captcha|no pudimos completar tu solicitud|se produjo un error al obtener el menu|ups!?/i;

function preserveLegalText(value = '') {
  return String(value).replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function isVerifiedCotoLegalText(text = '') {
  const normalized = preserveLegalText(text);
  return /(?:LEGALES COTO|COTO C\.I\.C\.S\.A\.|coto\.com\.ar)/i.test(normalized) &&
    /T[eé]rminos y Condiciones de Descuentos/i.test(normalized) &&
    /(?:descuento|promoci[oó]n|beneficio)/i.test(normalized) &&
    /\b\d{1,3}\s*%|\b\d{1,2}\s+cuotas?\b/i.test(normalized) &&
    normalized.length >= 500 && !blockedPagePattern.test(normalized);
}

export function isVerifiedCotoDiscountsTermsText(text = '') {
  const normalized = preserveLegalText(text);
  return /coto/i.test(normalized) && /(?:t[eé]rminos|descuentos|promociones)/i.test(normalized) &&
    /(?:descuento|promoci[oó]n|beneficio)/i.test(normalized) && normalized.length >= 500 &&
    !blockedPagePattern.test(normalized);
}

export function classifyLegalPage({ status, text = '' }) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (status < 200 || status >= 400) return { status: 'http_error', reason: `http_${status}` };
  if (blockedPagePattern.test(normalized)) return { status: 'soft_error_page', reason: 'challenge_or_error_template' };
  if (normalized.length < 180) return { status: 'insufficient_content', reason: 'too_little_text' };
  return { status: 'captured', reason: null };
}

export function extractLegalLinks(links, baseUrl, limit = MAX_LINKS_PER_SOURCE) {
  const base = new URL(baseUrl);
  const seen = new Set([base.href]);
  const result = [];
  for (const raw of links) {
    try {
      const url = new URL(raw.href, base);
      const isPdf = /\.pdf$/i.test(url.pathname);
      const isKnownLegalPath = /(?:^|\/)(?:promociones|terminos-y-condiciones|terminos-descuentos|legales)(?:\/|$)/i.test(url.pathname)
        && !/sorteos/i.test(url.pathname);
      if (url.protocol !== 'https:' || url.hostname.replace(/^www\./i, '') !== base.hostname.replace(/^www\./i, '') || (!isPdf && !isKnownLegalPath)
        || !legalLinkPattern.test(String(raw.text || '') + ' ' + url.pathname + ' ' + url.search)) continue;
      url.hash = '';
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      result.push({ url: url.href, label: (raw.text || '').replace(/\s+/g, ' ').trim().slice(0, 240) });
      if (result.length >= limit) break;
    } catch {}
  }
  return result;
}

function extractDeclaredValidityRange(text) {
  const match = String(text ?? '').match(/promociones\s+vigentes\s+del\s+(\d{1,2})[\/.-](\d{1,2})[\/.-](20\d{2})\s+al\s+(\d{1,2})[\/.-](\d{1,2})[\/.-](20\d{2})/i);
  if (!match) return null;
  const toIso = (day, month, year) => {
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 ||
        date.getUTCDate() !== Number(day)) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };
  const from = toIso(match[1], match[2], match[3]);
  const through = toIso(match[4], match[5], match[6]);
  return from && through && from <= through ? { from, through } : null;
}

function extractLegalTitleWeekdays(title = '') {
  const normalized = String(title).toLocaleLowerCase('es-AR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/\btodos los dias\b|\bde lunes a domingo\b|\blunes a domingo\b/.test(normalized)) {
    return [1, 2, 3, 4, 5, 6, 7];
  }
  const names = [
    ['lunes', 1], ['martes', 2], ['miercoles', 3], ['jueves', 4],
    ['viernes', 5], ['sabado', 6], ['domingo', 7],
  ];
  return names.filter(([name]) => new RegExp('\\b' + name + 's?\\b').test(normalized))
    .map(([, day]) => day);
}

export function extractCotoLegalEntriesFromJson(payload) {
  const entries = [];
  const seen = new Set();
  const titleKeys = /^(title|titulo|título|name|nombre|heading|encabezado|promotiontitle|titulopromocion|titulopromoción|promocion|promoción)$/i;
  const bodyKeys = /^(text|texto|content|contenido|body|description|descripcion|descripción|legal|terms|terminos|términos|conditions|condiciones|detail|detalle|html|legales|textolegal|textocompleto|descripcionlegal|descripciónlegal|detallelegal|terminosycondiciones|términosycondiciones|baseslegales|legaltext)$/i;
  const normalize = (value) => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const visit = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 12) return;
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, depth + 1));
      return;
    }
    const pairs = Object.entries(value);
    const titlePair = pairs.find(([key, item]) => titleKeys.test(key) && typeof item === 'string');
    const bodyPair = pairs.find(([key, item]) => bodyKeys.test(key) && typeof item === 'string' && item.trim().length >= 80);
    if (titlePair && bodyPair) {
      const title = normalize(titlePair[1]);
      const text = preserveLegalText(bodyPair[1]);
      const key = (title + '\n' + text).toLocaleLowerCase('es-AR');
      if (title.length >= 4 && text.length >= 80 &&
          /descuento|promoci[oó]n|beneficio|condiciones|v[aá]lido/i.test(text) && !seen.has(key)) {
        seen.add(key);
        entries.push({ title, text, sourceRecordKeys: pairs.map(([name]) => name) });
      }
    }
    for (const [, child] of pairs) if (child && typeof child === 'object') visit(child, depth + 1);
  };
  visit(payload);
  return entries;
}

export function interpretCapturedLegalDocuments(documents, source) {
  const enrichedDocuments = documents.map((doc) => {
    const finalUrl = doc.finalUrl ?? doc.url ?? source.url;
    const text = String(doc.text ?? '');
    return {
      ...doc,
      requestedUrl: doc.requestedUrl ?? doc.url ?? source.url,
      finalUrl,
      sha256: doc.sha256 ?? createHash('sha256').update(text).digest('hex'),
      contentType: doc.contentType ?? 'text/html',
      captureQuality: doc.captureQuality ?? (doc.quality?.status === 'captured'
        ? 'captured_text' : doc.quality?.status ?? 'unknown'),
    };
  });
  const observedAt = new Date().toISOString();
  const interpretedCandidates = enrichedDocuments
    .filter((doc) => doc.quality?.status === 'captured')
    .flatMap((doc) => {
      const documentValidity = extractDeclaredValidityRange(doc.text);
      const interpreter = ['coto-retailer-legal', 'coto-discounts-terms'].includes(source.id)
        ? interpretCotoLegalText
        : source.id === 'coto-tci-legal' ? interpretCotoTciLegalText : interpretPromotionText;
      return interpreter(doc.text, {
      retailer: source.retailer,
      sourceId: source.id,
      sourceUrl: doc.finalUrl,
      observedAt,
      evidencePart: 'legal_document',
      legalBlockComplete: false,
      maxExcerptLength: source.id === 'coto-tci-legal' ? 6000 : undefined,
    }).map((candidate) => {
      const excerpt = String(candidate.sourceExcerpt ?? '');
      const excerptPosition = excerpt ? doc.text.indexOf(excerpt) : -1;
      // Coto's interpreter starts each benefit at the validity anchor, while
      // the legal option title is immediately before that anchor. The full
      // excerpt therefore often cannot be found verbatim in the source text.
      const validityAnchor = excerpt.match(/(?:DESCUENTOS?\s+V[AÁ]LIDOS?\s+EN LA REP[ÚU]BLICA ARGENTINA|OFERTAS\s+V[AÁ]LIDAS?\s+EN LA REP[ÚU]BLICA ARGENTINA)/i)?.[0];
      const anchorPosition = validityAnchor
        ? doc.text.toLocaleLowerCase('es-AR').indexOf(validityAnchor.toLocaleLowerCase('es-AR'))
        : -1;
      const associationPosition = excerptPosition >= 0 ? excerptPosition : anchorPosition;
      const prefix = associationPosition >= 0 ? doc.text.slice(0, associationPosition) : '';
      const isLegalHeading = (line) => {
        const value = line.trim();
        return value.length >= 4 && value.length <= 140 &&
          /[A-ZÁÉÍÓÚÑ]/.test(value) &&
          value === value.toLocaleUpperCase('es-AR') &&
          !/[.!?;:]$/.test(value) && !/^\d/.test(value);
      };
      const titleLines = prefix.split('\n').filter(isLegalHeading);
      const excerptHeadings = excerpt.split('\n').filter(isLegalHeading);
      const legalTitle = doc.legalTitle ?? candidate.legalTitle ?? titleLines.at(-1) ?? excerptHeadings[0] ?? null;
      const titleWeekdays = extractLegalTitleWeekdays(legalTitle);
      const tciValidity = source.id === 'coto-tci-legal' ? extractDeclaredValidityRange(doc.text) : null;
      return {
      ...candidate,
      legalTitle,
      weekdays: candidate.weekdays?.length ? candidate.weekdays : titleWeekdays,
      validFrom: candidate.validFrom ?? documentValidity?.from ?? tciValidity?.from ?? null,
      validThrough: candidate.validThrough ?? documentValidity?.through ?? tciValidity?.through ?? null,
      legalUrl: doc.finalUrl,
      evidence: {
        requestedUrl: doc.requestedUrl,
        finalUrl: doc.finalUrl,
        sha256: doc.sha256,
        httpStatus: doc.httpStatus,
        captureQuality: doc.captureQuality,
        evidencePart: 'legal_document',
      },
      };
    });
    });
  const documentsWithAudit = enrichedDocuments.map((doc) => {
    if (!['coto-retailer-legal', 'coto-discounts-terms'].includes(source.id)) return doc;
    return { ...doc, legalSectionAudit: auditCotoLegalSections(doc.text, interpretedCandidates) };
  });
  return { documents: documentsWithAudit, interpretedCandidates };
}

export function getCapturePolicy(source) {
  return { waitAfterLoadMs: source.waitAfterLoadMs ?? 1600, followLegalLinks: source.followLegalLinks ?? true, captureMode: source.captureMode ?? 'single-page' };
}

async function scrollEntirePage(page) {
  let previousHeight = 0;
  let stableRounds = 0;
  for (let i = 0; i < 30 && stableRounds < 3; i += 1) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(500);
    const nextHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    stableRounds = nextHeight === previousHeight && nextHeight === height ? stableRounds + 1 : 0;
    previousHeight = nextHeight;
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
}

async function fetchCotoReader(officialUrl, verifier) {
  const readerUrl = `https://r.jina.ai/${officialUrl}`;
  const attempts = [];
  for (const engine of ['browser', 'curl']) {
    try {
      const response = await fetch(readerUrl, {
        headers: {
          Accept: 'text/plain',
          'X-Respond-With': 'markdown',
          'X-Timeout': '90',
          'X-Engine': engine,
          'X-Cache-Tolerance': '3600',
        },
        signal: AbortSignal.timeout(100_000),
      });
      const text = preserveLegalText(await response.text());
      const verified = response.ok && verifier(text);
      attempts.push({
        officialUrl, retrievalUrl: readerUrl, engine, httpStatus: response.status,
        textLength: text.length, quality: verified ? 'captured' : 'unverified_or_incomplete',
      });
      if (verified) {
        return {
          document: {
            url: officialUrl, retrieval: 'jina-reader', retrievalUrl: readerUrl,
            httpStatus: response.status, title: 'LEGALES COTO - Términos y Condiciones',
            text, links: [], canonical: officialUrl, contentType: 'text/markdown',
            captureQuality: 'captured_text', quality: { status: 'captured', reason: null },
          },
          attempts,
        };
      }
    } catch (error) {
      attempts.push({
        officialUrl, retrievalUrl: readerUrl, engine, httpStatus: 0,
        quality: 'reader_request_failed', error: String(error).slice(0, 400),
      });
    }
  }
  return { document: null, attempts };
}

async function fetchCotoGoogleTranslate(page, officialUrl, verifier) {
  // Google Translate's same-language proxy is a transport fallback only:
  // keep the original Spanish text (es -> es) and verify it against Coto's
  // legal fingerprints before accepting any bytes.
  const parsed = new URL(officialUrl);
  const host = parsed.hostname.replace(/\./g, '-');
  const proxyUrl = `https://${host}.translate.goog${parsed.pathname}${parsed.search ? parsed.search + '&' : '?'}_x_tr_sl=es&_x_tr_tl=es&_x_tr_hl=es`;
  try {
    const response = await page.goto(proxyUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(18000);
    await scrollEntirePage(page);
    const content = await page.evaluate(() => ({
      title: document.title || '',
      text: (document.body?.innerText || '').replace(/[ \\t]+/g, ' ').replace(/\\n{2,}/g, '\\n').trim(),
      canonical: document.querySelector('link[rel="canonical"]')?.href || null,
    }));
    const status = response?.status() ?? 0;
    const verified = status >= 200 && status < 400 && verifier(content.text);
    return {
      document: verified ? {
        url: officialUrl, requestedUrl: officialUrl, finalUrl: officialUrl,
        retrieval: 'google-translate-same-language-proxy', retrievalUrl: proxyUrl,
        httpStatus: status, title: content.title, text: content.text,
        canonical: officialUrl, contentType: 'text/html',
        captureQuality: 'captured_text', quality: { status: 'captured', reason: null },
      } : null,
      attempt: {
        officialUrl, retrieval: 'google-translate-same-language-proxy',
        retrievalUrl: proxyUrl, httpStatus: status, textLength: content.text.length,
        quality: verified ? 'captured' : 'unverified_or_incomplete',
      },
    };
  } catch (error) {
    return {
      document: null,
      attempt: {
        officialUrl, retrieval: 'google-translate-same-language-proxy',
        retrievalUrl: proxyUrl, httpStatus: 0, quality: 'proxy_request_failed',
        error: String(error).slice(0, 400),
      },
    };
  }
}

async function capturePage(page, url, waitAfterLoadMs = 1600, { scroll = false } = {}) {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(waitAfterLoadMs);
  if (scroll) await scrollEntirePage(page);
  const result = await page.evaluate(() => {
    const bodyText = document.body?.innerText || '';
    const legalFragments = [...document.querySelectorAll(
      '[id*="legal" i], [class*="legal" i], [id*="promo" i], [class*="promo" i], ' +
      '[id*="collapse" i], [class*="collapse" i], [id*="tab" i], [class*="tab" i], details, [aria-hidden="true"]'
    )]
      .map((element) => element.innerText || element.textContent || '')
      .map((value) => value.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim())
      .filter((value) => value.length >= 100 && /mercado\s*pago|LEGALES|beneficio\s+v[aá]lido|promoci[oó]n\s+v[aá]lida/i.test(value));
    const text = [...new Set([bodyText.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim(), ...legalFragments])]
      .filter(Boolean).join('\n\n');
    return {
      title: document.title || '',
      text,
      links: [...document.querySelectorAll('a[href]')].map((a) => ({
        href: a.href, text: a.innerText || a.getAttribute('aria-label') || ''
      })),
      canonical: document.querySelector('link[rel="canonical"]')?.href || null,
    };
  });
  const status = response?.status() ?? 0;
  return { url, httpStatus: status, ...result, quality: classifyLegalPage({ status, text: result.text }) };
}

function assessCotoDiscountTermsCoverage(text = '') {
  const normalized = preserveLegalText(text);
  const legalHeadings = normalized.split('\n').map((line) => line.trim()).filter((line) =>
    line.length >= 4 && line.length <= 160 &&
    /[A-ZÁÉÍÓÚÑ]/.test(line) &&
    line === line.toLocaleUpperCase('es-AR') &&
    !/[.!?;:]$/.test(line) &&
    !/^(TITLE:|URL SOURCE:|MARKDOWN CONTENT:)/i.test(line)
  );
  const sectionAudit = auditCotoLegalSections(normalized);
  const observedValidityBlockCount = sectionAudit.filter((item) => item.validityStatus === 'detected').length;
  const expectedOptionCount = 73;
  const verified = normalized.length >= 100_000 &&
    legalHeadings.length >= expectedOptionCount &&
    observedValidityBlockCount >= 40;
  return {
    status: verified ? 'verified' : 'unverified',
    method: 'official-terms-full-text-section-audit',
    expectedOptionCount,
    observedLegalHeadingCount: legalHeadings.length,
    observedValidityBlockCount,
    sectionsWithDateButUnrecognizedMarker: sectionAudit.filter((item) => item.validityStatus === 'dates_without_recognized_validity_marker').length,
    sectionsWithoutExplicitValidity: sectionAudit.filter((item) => item.validityStatus === 'no_explicit_validity_detected').length,
    sectionAudit,
    textLength: normalized.length,
    reason: verified ? null : 'official_terms_text_does_not_cover_expected_legal_catalogue',
  };
}

async function captureCotoDiscountOptions(page, source) {
  const attempts = [];
  const documents = [];
  const networkEvidence = [];
  const pendingResponses = [];
  const requestDiagnostics = [];
  const officialHost = new URL('https://www.coto.com.ar').hostname;

  const onRequest = (request) => {
    if (!['xhr', 'fetch'].includes(request.resourceType())) return;
    let requestUrl;
    try { requestUrl = new URL(request.url()); } catch { return; }
    if (requestUrl.hostname !== officialHost && !requestUrl.hostname.endsWith('.coto.com.ar')) return;
    requestDiagnostics.push({
      url: request.url(), method: request.method(), resourceType: request.resourceType(),
      postData: (request.postData() || '').slice(0, 2000),
    });
  };

  const onResponse = (response) => {
    let responseUrl;
    try { responseUrl = new URL(response.url()); } catch { return; }
    if (responseUrl.hostname !== officialHost && !responseUrl.hostname.endsWith('.coto.com.ar')) return;
    if (!['xhr', 'fetch'].includes(response.request().resourceType())) return;
    pendingResponses.push((async () => {
      const headers = await response.allHeaders();
      const body = await response.text();
      if (!body || body.length < 20 || body.length > 5_000_000) return;
      let parsed = null;
      try { parsed = JSON.parse(body); } catch {}
      const strings = [];
      const visit = (value) => {
        if (typeof value === 'string') strings.push(value);
        else if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === 'object') Object.values(value).forEach(visit);
      };
      if (parsed !== null) visit(parsed);
      networkEvidence.push({
        url: response.url(), status: response.status(),
        contentType: headers['content-type'] || '', byteLength: body.length,
        text: parsed !== null ? strings.join('\n') : body,
        parsed,
      });
    })().catch((error) => {
      attempts.push({ phase: 'network_response', error: String(error).slice(0, 240) });
    }));
  };

  page.on('request', onRequest);
  page.on('response', onResponse);
  try {
    const catalogueUrl = 'https://www.coto.com.ar/legales/index.html';
    // Prime a first-party Coto session before opening the dynamic legal catalogue.
    // Some edge/CDN paths return an error page when the catalogue is requested cold.
    await page.setExtraHTTPHeaders({
      'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
    });
    let warmupStatus = 0;
    try {
      const warmup = await page.goto('https://www.coto.com.ar/', {
        waitUntil: 'domcontentloaded', timeout: 30000,
      });
      warmupStatus = warmup?.status() ?? 0;
      await page.waitForTimeout(1800);
    } catch (error) {
      attempts.push({ phase: 'first_party_session_warmup', error: String(error).slice(0, 300) });
    }
    attempts.push({
      phase: 'first_party_session_warmup',
      httpStatus: warmupStatus,
      cookieCount: (await page.context().cookies('https://www.coto.com.ar/')).length,
    });
    const response = await page.goto(catalogueUrl, {
      waitUntil: 'domcontentloaded', timeout: 45000,
      referer: 'https://www.coto.com.ar/',
    });
    await page.waitForTimeout(15000);

    const before = await page.evaluate(() => ({
      title: document.title || '',
      text: document.body?.innerText || '',
      buttons: [...document.querySelectorAll('button,[role="button"]')]
        .map((button) => (button.innerText || button.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean),
      inputs: [...document.querySelectorAll('input')]
        .map((input) => ({ placeholder: input.placeholder || '', type: input.type || '' })),
      nativeSelectCount: document.querySelectorAll('select').length,
    }));

    const allPromotions = page.getByRole('button', { name: /ver todas las promociones/i });
    let clickedAllPromotions = false;
    if (await allPromotions.count()) {
      try {
        await allPromotions.first().click({ timeout: 8000 });
        clickedAllPromotions = true;
        await page.waitForTimeout(2500);
      } catch (error) {
        attempts.push({ phase: 'click_all_promotions', error: String(error).slice(0, 300) });
      }
    } else {
      attempts.push({ phase: 'click_all_promotions', reason: 'custom_button_not_found' });
    }

    await page.waitForFunction(() => {
      const text = document.body?.innerText || '';
      return !/Cargando promociones bancarias vigentes|Cargando promociones\.\.\./i.test(text);
    }, null, { timeout: 12000 }).catch(() => {});
    await Promise.allSettled(pendingResponses);

    const after = await page.evaluate(() => ({
      title: document.title || '',
      text: (document.body?.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(),
      canonical: document.querySelector('link[rel="canonical"]')?.href || null,
      buttons: [...document.querySelectorAll('button,[role="button"]')]
        .map((button) => (button.innerText || button.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean),
      entryDiagnostics: [...document.querySelectorAll(
        'button,[role="button"],a,[class*="title" i],[class*="promo" i],[class*="item" i],[class*="card" i],[class*="accordion" i],[data-toggle],[aria-controls]'
      )].map((element) => {
        const text = (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
        const rect = element.getBoundingClientRect();
        return {
          tag: element.tagName.toLowerCase(), text: text.slice(0, 320),
          id: element.id || null,
          className: typeof element.className === 'string' ? element.className.slice(0, 240) : null,
          role: element.getAttribute('role'), ariaControls: element.getAttribute('aria-controls'),
          href: element.getAttribute('href'), visible: rect.width > 0 && rect.height > 0,
          parentText: (element.parentElement?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 420),
        };
      }).filter((item) => item.text || item.ariaControls || item.href).slice(0, 500),
    }));

    const networkText = networkEvidence.map((item) => item.text).filter(Boolean).join('\n');
    const combinedText = preserveLegalText([after.text, networkText].filter(Boolean).join('\n\n'));
    const expectedCountMatch = combinedText.match(/\bTodos\s*\((\d+)\)/i) ||
      combinedText.match(/\bT[ií]tulos de promociones[^0-9]{0,40}(\d+)\b/i);
    const expectedOptionCount = expectedCountMatch ? Number(expectedCountMatch[1]) : 73;
    const validityBlockCount = (combinedText.match(/(?:DESCUENTOS?|OFERTAS?)\s+V[AÁ]LIDOS?\s+EN LA REP[ÚU]BLICA ARGENTINA/gi) || []).length;
    const quality = isVerifiedCotoLegalText(combinedText) || isVerifiedCotoDiscountsTermsText(combinedText)
      ? { status: 'captured', reason: null }
      : { status: 'insufficient_content', reason: 'coto_custom_legal_catalogue_not_loaded' };

    const extractedEntries = networkEvidence.flatMap((item) =>
      item.parsed === null ? [] : extractCotoLegalEntriesFromJson(item.parsed)
    );
    const uniqueEntries = [...new Map(extractedEntries.map((entry) =>
      [(entry.title + '\n' + entry.text).toLocaleLowerCase('es-AR'), entry]
    )).values()];
    const observedLegalCount = uniqueEntries.length;
    const coveragePercent = Math.floor((observedLegalCount / expectedOptionCount) * 100);
    const coverageStatus = observedLegalCount >= Math.ceil(expectedOptionCount * 0.9) ? 'verified' : 'partial';

    attempts.push({
      phase: 'custom_legal_catalogue', requestedUrl: source.url, catalogueUrl,
      httpStatus: response?.status() ?? 0, clickedAllPromotions,
      nativeSelectCount: before.nativeSelectCount,
      buttonLabelsBefore: before.buttons, buttonLabelsAfter: after.buttons,
      inputDiagnostics: before.inputs, catalogueEntryDiagnostics: after.entryDiagnostics,
      requestDiagnostics,
      networkJsonResponseCount: networkEvidence.filter((item) => item.parsed !== null).length,
      networkResponses: networkEvidence.map(({ url, status, contentType, byteLength, text, parsed }) => ({
        url, status, contentType, byteLength, parsedJson: parsed !== null, textLength: text.length,
      })),
      expectedOptionCount, observedValidityBlockCount: validityBlockCount,
      observedLegalCount, coveragePercent, coverageStatus, quality,
    });

    if (observedLegalCount > 0) {
      const captureCoverage = {
        expectedOptionCount, observedLegalCount, coveragePercent,
        missingCount: Math.max(0, expectedOptionCount - observedLegalCount),
        status: coverageStatus,
        missingLegalTitles: [],
        retrievalMethod: 'playwright-official-xhr-json',
      };
      uniqueEntries.forEach((entry, index) => {
        const text = preserveLegalText(entry.text);
        documents.push({
          url: catalogueUrl, requestedUrl: source.url, finalUrl: catalogueUrl,
          title: entry.title, legalTitle: entry.title,
          legalId: createHash('sha256').update(entry.title + '\n' + text).digest('hex').slice(0, 20),
          text, canonical: after.canonical, httpStatus: response?.status() ?? 0,
          contentType: 'application/json', captureQuality: 'captured_text',
          quality: { status: 'captured', reason: null },
          retrieval: 'playwright-official-xhr-json', entryIndex: index + 1,
          captureCoverage,
          networkSourceUrls: networkEvidence.filter((item) => item.parsed !== null &&
            extractCotoLegalEntriesFromJson(item.parsed).some((candidate) => candidate.title === entry.title))
            .map((item) => item.url),
        });
      });
    } else if (quality.status === 'captured') {
      documents.push({
        url: catalogueUrl, requestedUrl: source.url, finalUrl: page.url(),
        title: after.title, text: combinedText, canonical: after.canonical,
        httpStatus: response?.status() ?? 0, contentType: 'text/html + application/json',
        captureQuality: 'captured_text', quality,
        retrieval: 'playwright-custom-ui-and-network',
        captureCoverage: {
          expectedOptionCount, observedLegalCount: 0, coveragePercent: 0,
          missingCount: expectedOptionCount, status: 'partial',
          reason: 'catalogue_text_found_but_individual_legal_entries_not_extracted',
        },
        networkEvidence: networkEvidence.map(({ url, status, contentType, byteLength }) =>
          ({ url, status, contentType, byteLength })),
      });
    }
  } catch (error) {
    attempts.push({ phase: 'catalogue_navigation', reason: 'navigation_failed', error: String(error).slice(0, 500) });
  } finally {
    page.off('request', onRequest);
    page.off('request', onRequest);
    page.off('response', onResponse);
  }

  return { documents, attempts, selector: { type: 'custom-ui-and-network', catalogueUrl: 'https://www.coto.com.ar/legales/index.html' } };
}

async function captureCotoTabs(page, source, policy) {
  const attempts = [];
  let selected = null;
  const urls = [source.url, ...(source.fallbackUrls ?? [])];
  for (const url of urls) {
    let response;
    try {
      response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(policy.waitAfterLoadMs);
      await scrollEntirePage(page);
      const content = await page.evaluate(() => ({
        title: document.title || '',
        text: (document.body?.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim(),
        links: [...document.querySelectorAll('a[href]')].map((a) => ({ href: a.href, text: a.innerText || a.getAttribute('aria-label') || '' })),
        canonical: document.querySelector('link[rel="canonical"]')?.href || null,
      }));
      const status = response?.status() ?? 0;
      const quality = isVerifiedCotoLegalText(content.text)
        ? classifyLegalPage({ status, text: content.text })
        : { status: 'insufficient_content', reason: 'coto_promotion_details_not_loaded' };
      attempts.push({ url, httpStatus: status, quality });
      if (quality.status === 'captured') {
        selected = { url, httpStatus: status, ...content, quality };
        break;
      }
    } catch (error) {
      attempts.push({ url, httpStatus: response?.status() ?? 0, quality: { status: 'navigation_error', reason: 'navigation_failed' }, error: String(error).slice(0, 500) });
    }
  }
  // Last resort: use a documented HTML-to-Markdown reader to fetch the exact
  // official Coto URL when Coto blocks GitHub-hosted runners. Keep provenance explicit.
  if (!selected) {
    for (const officialUrl of urls) {
      const result = await fetchCotoReader(officialUrl, isVerifiedCotoLegalText);
      attempts.push(...result.attempts.map((item) => ({ url: officialUrl, retrieval: 'jina-reader', ...item })));
      if (result.document) {
        selected = result.document;
        break;
      }
    }
  }
  if (!selected) {
    for (const officialUrl of urls) {
      const translated = await fetchCotoGoogleTranslate(page, officialUrl, isVerifiedCotoLegalText);
      attempts.push({ url: officialUrl, ...translated.attempt });
      if (translated.document) {
        selected = translated.document;
        break;
      }
    }
  }
  const root = selected ?? {
    url: source.url, httpStatus: attempts.at(-1)?.httpStatus ?? 0,
    title: '', text: '', links: [], canonical: null,
    quality: attempts.at(-1)?.quality ?? { status: 'capture_failed', reason: 'no_attempts' },
  };
  const documents = [{ section: 'legales_coto_presencial_y_online', ...root, attempts }];

  // TCI remains a separate official source and is captured independently below.
  return documents;
}

export async function collectLegalSources() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const summary = [];
  const selectedSources = selectLegalSources();
  try {
    for (const source of selectedSources) {
      const contextOptions = { locale: 'es-AR' };
      if (source.retailer !== 'Coto') contextOptions.userAgent = 'ComparadorOfficialSourceCollector/1.0 (+https://github.com/arieltorres3175-boop/comparador)';
      const context = await browser.newContext(contextOptions);
      const page = await context.newPage();
      const documents = [];
      const errors = [];
      try {
        const policy = getCapturePolicy(source);
        if (source.id === 'coto-discounts-terms') {
          await page.goto(source.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
          await page.waitForTimeout(5000);
          let selected = await captureCotoDiscountOptions(page, source);
          const retryAttempts = [];
          // Coto's legal catalogue intermittently serves a branded soft-error
          // page to hosted browsers. Retry the official catalogue itself before
          // falling back; never substitute cached or non-official promotion data.
          for (let retry = 2; retry <= 3 && !selected.documents.length; retry += 1) {
            await page.waitForTimeout(retry * 3000);
            const retried = await captureCotoDiscountOptions(page, source);
            retryAttempts.push(...retried.attempts.map((attempt) => ({ ...attempt, retry })));
            selected = retried;
          }
          if (selected.documents.length) {
            documents.push(...selected.documents);
            documents[0].selectorDiagnostics = selected.selector;
            documents[0].optionAttempts = [...retryAttempts, ...selected.attempts];
          } else {
            let root = await capturePage(page, source.url, 3000);
            root.optionCaptureAttempts = selected.attempts;
            root.captureCoverage = { status: 'unverified', reason: 'custom_ui_or_api_enumeration_not_verified', diagnostics: selected.attempts };
            // Coto may return a branded soft-error/404 page to hosted browsers
            // while its official legal content remains readable through Jina Reader.
            // Fall back to the exact official terms URL and retain that provenance.
            if (root.quality.status !== 'captured' ||
                !isVerifiedCotoDiscountsTermsText(root.text)) {
              for (const officialUrl of [source.url, 'https://www.coto.com.ar/legales/index.html']) {
                const retrievalUrl = `https://r.jina.ai/${officialUrl}`;
                try {
                  const verifier = officialUrl === source.url
                    ? isVerifiedCotoDiscountsTermsText : isVerifiedCotoLegalText;
                  const result = await fetchCotoReader(officialUrl, verifier);
                  root.readerFallbackAttempts = [
                    ...(root.readerFallbackAttempts ?? []), ...result.attempts,
                  ];
                  if (result.document) {
                    root = {
                      ...root, ...result.document, requestedUrl: source.url,
                      finalUrl: officialUrl, title: 'Coto - términos y condiciones de descuentos',
                    };
                    break;
                  }
                } catch (error) {
                  root.readerFallbackAttempts = [
                    ...(root.readerFallbackAttempts ?? []),
                    { officialUrl, retrievalUrl, httpStatus: 0, quality: 'reader_request_failed',
                      error: String(error).slice(0, 300) },
                  ];
                }
              }
            }
            if (root.quality.status !== 'captured') {
              for (const officialUrl of [source.url, 'https://www.coto.com.ar/legales/index.html']) {
                const verifier = officialUrl === source.url
                  ? isVerifiedCotoDiscountsTermsText : isVerifiedCotoLegalText;
                const translated = await fetchCotoGoogleTranslate(page, officialUrl, verifier);
                root.googleTranslateFallbackAttempts = [
                  ...(root.googleTranslateFallbackAttempts ?? []), translated.attempt,
                ];
                if (translated.document) {
                  root = { ...root, ...translated.document, requestedUrl: source.url, finalUrl: officialUrl };
                  break;
                }
              }
            }
            // The public catalogue UI can return HTTP 500 to hosted runners.
            // The official /terminos-descuentos page still exposes the complete
            // legal text; verify its 73 legal headings and body blocks directly.
            root.captureCoverage = assessCotoDiscountTermsCoverage(root.text);
            documents.push(root);
          }
        } else if (policy.captureMode === 'coto-tabs') {
          let tabDocuments = await captureCotoTabs(page, source, policy);
          const retryHistory = [];
          let retriedAtLeastOnce = false;
          for (let retry = 2; retry <= 3 && tabDocuments[0]?.quality?.status !== 'captured'; retry += 1) {
            retryHistory.push(...(tabDocuments[0]?.attempts ?? []).map((attempt) => ({ ...attempt, retry: retry - 1 })));
            await page.waitForTimeout(retry * 3000);
            tabDocuments = await captureCotoTabs(page, source, policy);
            retriedAtLeastOnce = true;
          }
          if (tabDocuments[0] && retriedAtLeastOnce) tabDocuments[0].attempts = [...retryHistory, ...(tabDocuments[0].attempts ?? [])];
          documents.push(...tabDocuments);
        } else {
          let root = await capturePage(page, source.url, policy.waitAfterLoadMs, { scroll: source.scrollToBottom === true });
          if (source.id === 'coto-discounts-terms' && !isVerifiedCotoDiscountsTermsText(root.text)) {
            root.quality = { status: 'insufficient_content', reason: 'coto_discount_terms_not_verified' };
            const fallbackUrls = [source.url, 'https://www.coto.com.ar/legales/'];
            for (const fallbackUrl of fallbackUrls) {
              const verifier = fallbackUrl === source.url
                ? isVerifiedCotoDiscountsTermsText : isVerifiedCotoLegalText;
              const result = await fetchCotoReader(fallbackUrl, verifier);
              root.readerFallbackAttempts = [
                ...(root.readerFallbackAttempts ?? []), ...result.attempts,
              ];
              if (result.document) {
                root = {
                  ...root, ...result.document, url: fallbackUrl,
                  requestedUrl: source.url, finalUrl: fallbackUrl,
                };
                break;
              }
            }
          }
          documents.push(root);
        }
        const root = documents[0];
        if (root.quality.status === 'captured' && policy.followLegalLinks) {
          const links = extractLegalLinks(root.links, source.url);
          for (const link of links) {
            try {
              documents.push(await capturePage(page, link.url));
            } catch (error) {
              errors.push({ url: link.url, error: String(error).slice(0, 500) });
            }
          }
        }
      } catch (error) {
        errors.push({ url: source.url, error: String(error).slice(0, 500) });
      } finally {
        await context.close();
      }
      const interpreted = interpretCapturedLegalDocuments(documents, source);
      const usefulDocuments = interpreted.documents.filter((doc) => doc.quality.status === 'captured');
      const report = {
        ...source,
        capturedAt: new Date().toISOString(),
        documents: interpreted.documents,
        interpretedCandidates: interpreted.interpretedCandidates,
        errors,
        documentCount: documents.length,
        usefulDocumentCount: usefulDocuments.length,
        captureStatus: usefulDocuments.length === 0 ? 'failed' : errors.length || documents.some((doc) => doc.quality.status !== 'captured' || ['unverified', 'partial'].includes(doc.captureCoverage?.status)) ? 'partial' : 'complete',
        promotionEligibility: 'not_decided_by_capture',
      };
      await writeFile(path.join(OUTPUT_DIR, `${source.id}-result.json`), JSON.stringify(report, null, 2));
      summary.push({ id: source.id, captureStatus: report.captureStatus, documentCount: report.documentCount, usefulDocumentCount: report.usefulDocumentCount, errors: errors.length });
    }
  } finally {
    await browser.close();
  }
  await writeFile(path.join(OUTPUT_DIR, 'summary.json'), JSON.stringify({ capturedAt: new Date().toISOString(), sources: summary }, null, 2));
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  collectLegalSources().then((summary) => {
    console.log(JSON.stringify(summary, null, 2));
    const failed = summary.filter((item) => item.captureStatus === 'failed');
    if (failed.length === summary.length) {
      console.error('No se pudo recuperar evidencia legal de ninguna fuente de Coto.');
      process.exitCode = 1;
    } else if (summary.some((item) => item.captureStatus === 'partial')) {
      console.warn('Captura parcial: se conservaron los documentos recuperados y la revisión continúa con la evidencia disponible.');
    }
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
