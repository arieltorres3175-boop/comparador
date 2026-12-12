import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { interpretPromotionText, interpretCotoLegalText } from './promotion-interpreter.js';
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

export function splitCotoLegalIndex(document = {}) {
  const text = preserveLegalText(document.text ?? document.extractedText ?? '');
  const totalMatch = text.match(/Todos\s*\((\d+)\)/i);
  const expectedCount = totalMatch ? Number(totalMatch[1]) : null;
  const listStart = totalMatch ? totalMatch.index + totalMatch[0].length : -1;
  const listEnd = listStart >= 0 ? text.toLocaleLowerCase('es-AR').indexOf('mostrando todos los legales', listStart) : -1;
  const titleList = listStart >= 0 && listEnd > listStart ? text.slice(listStart, listEnd) : '';
  const normalizeTitle = (value) => String(value ?? '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLocaleUpperCase('es-AR').replace(/\s+/g, ' ').trim();
  const normalizedTitleList = normalizeTitle(titleList);
  const termsHeading = /T[eé]rminos y Condiciones de Descuentos/i.exec(text);
  if (!titleList || !termsHeading || !normalizedTitleList) {
    return {
      entries: [],
      summary: {
        expectedCount, capturedCount: 0, captureStatus: 'partial',
        reason: 'coto_legal_index_or_title_list_not_found',
        sourceIndexSha256: createHash('sha256').update(text).digest('hex'),
      },
    };
  }

  const bodyLines = text.slice(termsHeading.index + termsHeading[0].length).split('\n');
  const headingRows = [];
  for (let index = 0; index < bodyLines.length; index += 1) {
    const title = bodyLines[index].trim();
    if (title.length < 4 || title.length > 120 || title !== title.toLocaleUpperCase('es-AR')) continue;
    if (!normalizedTitleList.includes(normalizeTitle(title))) continue;
    let nextContentIndex = index + 1;
    while (nextContentIndex < bodyLines.length && !bodyLines[nextContentIndex].trim()) nextContentIndex += 1;
    if (nextContentIndex >= bodyLines.length || bodyLines[nextContentIndex].trim().length < 20) continue;
    headingRows.push({ lineIndex: index, title });
  }

  const sourcePageSha256 = document.sha256 ?? createHash('sha256').update(text, 'utf8').digest('hex');
  const sourceIndexSha256 = createHash('sha256')
    .update(text.slice(termsHeading.index), 'utf8').digest('hex');
  const entries = headingRows.map((heading, index) => {
    const nextHeading = headingRows[index + 1];
    const body = bodyLines.slice(heading.lineIndex + 1, nextHeading?.lineIndex ?? bodyLines.length)
      .map((line) => line.trim()).filter(Boolean).join('\n').trim();
    const entryText = [heading.title, body].filter(Boolean).join('\n');
    const quality = body.length >= 30 && !blockedPagePattern.test(body)
      ? { status: 'captured', reason: null }
      : { status: 'insufficient_content', reason: 'legal_entry_body_missing_or_blocked' };
    return {
      requestedUrl: document.requestedUrl ?? document.url ?? document.finalUrl ?? null,
      finalUrl: document.finalUrl ?? document.url ?? document.requestedUrl ?? null,
      url: document.url ?? document.finalUrl ?? document.requestedUrl ?? null,
      httpStatus: document.httpStatus ?? null,
      title: heading.title,
      legalEntryTitle: heading.title,
      legalEntryIndex: index + 1,
      legalEntryId: `coto-legal-${String(index + 1).padStart(3, '0')}-${createHash('sha256').update(entryText).digest('hex').slice(0, 12)}`,
      text: entryText,
      sha256: createHash('sha256').update(entryText).digest('hex'),
      sourceIndexSha256,
      sourcePageSha256,
      retrieval: document.retrieval ?? null,
      retrievalUrl: document.retrievalUrl ?? null,
      contentType: document.contentType ?? 'text/markdown',
      captureQuality: quality.status === 'captured' ? 'captured_text' : quality.status,
      quality,
    };
  });
  const allEntriesCaptured = entries.length > 0 && entries.every((entry) => entry.quality.status === 'captured');
  const countMatches = expectedCount !== null && entries.length === expectedCount;
  return {
    entries,
    summary: {
      expectedCount,
      capturedCount: entries.length,
      sourceIndexSha256,
      sourcePageSha256,
      retrieval: document.retrieval ?? 'direct_browser',
      retrievalUrl: document.retrievalUrl ?? null,
      captureStatus: allEntriesCaptured && countMatches ? 'complete' : 'partial',
      reason: !countMatches ? 'legal_index_count_mismatch' : !allEntriesCaptured ? 'one_or_more_legal_entries_incomplete' : null,
    },
  };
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
        ? interpretCotoLegalText : interpretPromotionText;
      return interpreter(doc.text, {
        retailer: source.retailer,
        sourceId: ['coto-retailer-legal', 'coto-discounts-terms'].includes(source.id)
          ? 'coto-retailer-legal' : source.id,
        sourceUrl: doc.finalUrl,
        observedAt,
        evidencePart: 'legal_document',
      }).map((candidate) => ({
        ...candidate,
        validFrom: candidate.validFrom ?? documentValidity?.from ?? null,
        validThrough: candidate.validThrough ?? documentValidity?.through ?? null,
        legalUrl: doc.finalUrl,
        legalEntryTitle: doc.legalEntryTitle ?? doc.title ?? null,
        legalEntryIndex: doc.legalEntryIndex ?? null,
        legalEntryId: doc.legalEntryId ?? null,
        evidence: {
          requestedUrl: doc.requestedUrl,
          finalUrl: doc.finalUrl,
          sha256: doc.sha256,
          httpStatus: doc.httpStatus,
          captureQuality: doc.captureQuality,
          evidencePart: 'legal_document',
          sectionTitle: doc.legalEntryTitle ?? doc.title ?? null,
          sourceIndexSha256: doc.sourceIndexSha256 ?? null,
        },
      }));
    });
  return { documents: enrichedDocuments, interpretedCandidates };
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
      .filter(Boolean).join(' ');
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
      const quality = blockedPagePattern.test(content.text)
        ? { status: 'soft_error_page', reason: 'challenge_or_error_template' }
        : isVerifiedCotoLegalText(content.text)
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
  // A reader may render the public legal index when the official page returns only
  // its JavaScript shell. It is never used after an HTTP error or access challenge.
  const directAccessBlocked = attempts.some((attempt) =>
    ['http_error', 'soft_error_page'].includes(attempt.quality?.status));
  if (!selected && directAccessBlocked) {
    attempts.push({
      retrieval: 'jina-reader',
      quality: { status: 'not_attempted', reason: 'direct_source_returned_access_challenge' },
    });
  }
  if (!selected && !directAccessBlocked) {
    for (const officialUrl of urls) {
      const readerUrl = `https://r.jina.ai/${officialUrl}`;
      try {
        const response = await fetch(readerUrl, {
          headers: { 'Accept': 'text/plain', 'X-Respond-With': 'markdown', 'X-Timeout': '90', 'X-No-Cache': 'true' },
          signal: AbortSignal.timeout(100_000),
        });
        const text = (await response.text()).trim();
        const isCotoLegal = isVerifiedCotoLegalText(text);
        const quality = response.ok && isCotoLegal
          ? { status: 'captured', reason: null }
          : { status: 'proxy_unverified', reason: !response.ok ? `reader_http_${response.status}` : 'official_legal_markers_missing_or_truncated' };
        attempts.push({ url: officialUrl, retrieval: 'jina-reader', retrievalUrl: readerUrl, httpStatus: response.status, textLength: text.length, quality });
        if (quality.status === 'captured') {
          selected = {
            url: officialUrl, retrieval: 'jina-reader', retrievalUrl: readerUrl,
            httpStatus: response.status, title: 'LEGALES COTO - Términos y Condiciones',
            text: preserveLegalText(text), links: [], canonical: officialUrl, quality,
          };
          break;
        }
      } catch (error) {
        attempts.push({ url: officialUrl, retrieval: 'jina-reader', retrievalUrl: readerUrl, httpStatus: 0, quality: { status: 'proxy_error', reason: 'reader_request_failed' }, error: String(error).slice(0, 500) });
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
  let cotoLegalIndexSha256 = null;
  let cotoLegalIndexComplete = false;
  try {
    for (const source of LEGAL_SOURCES) {
      const contextOptions = { locale: 'es-AR' };
      if (source.retailer !== 'Coto') {
        contextOptions.userAgent = 'ComparadorOfficialSourceCollector/1.0 (+https://github.com/arieltorres3175-boop/comparador)';
      }
      const context = await browser.newContext(contextOptions);
      const page = await context.newPage();
      const documents = [];
      const errors = [];
      let indexCapture = null;
      let duplicateOfSourceId = null;
      let coveredBySourceId = null;
      try {
        const policy = getCapturePolicy(source);
        if (policy.captureMode === 'coto-tabs') {
          const captured = await captureCotoTabs(page, source, policy);
          const root = captured[0];
          if (source.id === 'coto-retailer-legal' && root?.quality?.status === 'captured') {
            const split = splitCotoLegalIndex(root);
            indexCapture = split.summary;
            cotoLegalIndexSha256 = split.summary.sourceIndexSha256;
            cotoLegalIndexComplete = split.summary.captureStatus === 'complete';
            documents.push(...(split.entries.length ? split.entries : captured));
          } else {
            documents.push(...captured);
          }
        } else {
          let root = await capturePage(page, source.url, policy.waitAfterLoadMs, {
            scroll: source.scrollToBottom === true,
          });
          if (source.id === 'coto-discounts-terms' && !isVerifiedCotoDiscountsTermsText(root.text)) {
            root.quality = blockedPagePattern.test(root.text)
              ? { status: 'soft_error_page', reason: 'challenge_or_error_template' }
              : { status: 'insufficient_content', reason: 'coto_discount_terms_not_verified' };
            // Never send a page that explicitly returned an access challenge to a third-party reader.
            const fallbackUrls = root.quality.status === 'soft_error_page'
              ? [] : [source.url, 'https://www.coto.com.ar/legales/'];
            for (const fallbackUrl of fallbackUrls) {
              const retrievalUrl = `https://r.jina.ai/${fallbackUrl}`;
              try {
                const response = await fetch(retrievalUrl, {
                  headers: { Accept: 'text/plain', 'X-Respond-With': 'markdown', 'X-Timeout': '90', 'X-No-Cache': 'true' },
                  signal: AbortSignal.timeout(45_000),
                });
                const text = preserveLegalText(await response.text());
                const verified = response.ok && (fallbackUrl === source.url
                  ? isVerifiedCotoDiscountsTermsText(text) : isVerifiedCotoLegalText(text));
                if (verified) {
                  root = {
                    ...root,
                    url: fallbackUrl,
                    requestedUrl: source.url,
                    finalUrl: fallbackUrl,
                    retrieval: 'jina-reader',
                    retrievalUrl,
                    text,
                    quality: { status: 'captured', reason: null },
                    contentType: 'text/markdown',
                  };
                  break;
                }
                root.readerFallback = {
                  retrievalUrl,
                  httpStatus: response.status,
                  quality: 'unverified_or_incomplete',
                  textLength: text.length,
                };
              } catch (error) {
                root.readerFallback = {
                  retrievalUrl, httpStatus: 0, error: String(error).slice(0, 300),
                };
              }
            }
          }

          if (source.id === 'coto-discounts-terms' && root.quality?.status === 'soft_error_page' &&
            cotoLegalIndexSha256 && cotoLegalIndexComplete) {
            coveredBySourceId = 'coto-retailer-legal';
            documents.push(root);
          } else if (source.id === 'coto-discounts-terms' && root.quality?.status === 'captured') {
            const split = splitCotoLegalIndex(root);
            if (split.entries.length && cotoLegalIndexSha256 && cotoLegalIndexComplete &&
              split.summary.sourceIndexSha256 === cotoLegalIndexSha256) {
              duplicateOfSourceId = 'coto-retailer-legal';
              indexCapture = {
                ...split.summary,
                captureStatus: 'duplicate_reference',
                duplicateOfSourceId,
              };
            } else if (split.entries.length) {
              indexCapture = split.summary;
              documents.push(...split.entries);
            } else {
              documents.push(root);
            }
          } else {
            documents.push(root);
          }
        }

        const root = documents[0];
        if (root?.quality?.status === 'captured' && policy.followLegalLinks) {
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
      const captureStatus = (duplicateOfSourceId || coveredBySourceId) ? 'partial'
        : usefulDocuments.length === 0 ? 'failed'
          : errors.length || documents.some((doc) => doc.quality.status !== 'captured') ||
            indexCapture?.captureStatus === 'partial' ? 'partial' : 'complete';
      const report = {
        ...source,
        capturedAt: new Date().toISOString(),
        documents: interpreted.documents,
        interpretedCandidates: interpreted.interpretedCandidates,
        indexCapture,
        duplicateOfSourceId,
        coveredBySourceId,
        errors,
        documentCount: documents.length,
        usefulDocumentCount: usefulDocuments.length,
        captureStatus,
        promotionEligibility: 'not_decided_by_capture',
      };
      await writeFile(path.join(OUTPUT_DIR, `${source.id}-result.json`), JSON.stringify(report, null, 2));
      summary.push({
        id: source.id,
        captureStatus: report.captureStatus,
        documentCount: report.documentCount,
        usefulDocumentCount: report.usefulDocumentCount,
        legalIndexExpected: indexCapture?.expectedCount ?? null,
        legalIndexCaptured: indexCapture?.capturedCount ?? null,
        duplicateOfSourceId,
        coveredBySourceId,
        errors: errors.length,
      });
    }
  } finally {
    await browser.close();
  }
  await writeFile(path.join(OUTPUT_DIR, 'summary.json'), JSON.stringify({
    capturedAt: new Date().toISOString(), sources: summary,
  }, null, 2));
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  collectLegalSources().then((summary) => {
    console.log(JSON.stringify(summary, null, 2));
    if (summary.some((item) => item.captureStatus === 'failed')) process.exitCode = 1;
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
