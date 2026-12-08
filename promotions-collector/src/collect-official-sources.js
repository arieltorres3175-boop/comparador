import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve4, resolve6 } from 'node:dns';
import https from 'node:https';
import { Readable } from 'node:stream';
import { isIP } from 'node:net';
import { classifyDnsFailure } from './network-error-classifier.js';
import { OFFICIAL_PROMOTION_SOURCES, weeklyRefreshPlan } from './source-registry.js';
import { deduplicateRenderedEvidenceStates, extractOfficialLinks, htmlToPlainText, isAllowedOfficialHost, mapWithConcurrency, readBoundedResponse, selectRelevantOfficialLinks } from './crawl-utils.js';
import { extractImageReferences, runImageOcr, runPdfOcr } from './ocr-utils.js';
import { interpretPromotionText } from './promotion-interpreter.js';
import { detectSoftErrorPage } from './source-quality.js';
const execFileAsync = promisify(execFile);

const outputDir = process.env.OUTPUT_DIR ?? 'official-source-evidence';
// High safety ceilings are configurable; hitting one is reported as partial, never complete.
const MAX_PAGES_PER_SOURCE = Number(process.env.MAX_PAGES_PER_SOURCE ?? 25);
const MAX_DEPTH = Number(process.env.MAX_DEPTH ?? 3);
const MAX_LINKS_PER_PAGE = Math.max(1, Number(process.env.MAX_LINKS_PER_PAGE ?? 20));
const MAX_BYTES_PER_DOCUMENT = Number(process.env.MAX_BYTES_PER_DOCUMENT ?? 40_000_000);
const SOURCE_CONCURRENCY = Number(process.env.SOURCE_CONCURRENCY ?? 2);
const SOURCE_BATCH_INDEX = Math.max(0, Number(process.env.SOURCE_BATCH_INDEX ?? 0));
const SOURCE_BATCH_SIZE = Math.max(1, Number(process.env.SOURCE_BATCH_SIZE ?? 5));
const SOURCE_TIME_BUDGET_MS = Math.max(60_000, Number(process.env.SOURCE_TIME_BUDGET_MS ?? 8 * 60_000));
const MAX_IMAGES_PER_DOCUMENT = Number(process.env.MAX_IMAGES_PER_DOCUMENT ?? 12);
const MAX_IMAGES_PER_SOURCE = Number(process.env.MAX_IMAGES_PER_SOURCE ?? 60);
const PDF_OCR_MAX_PAGES = Number(process.env.PDF_OCR_MAX_PAGES ?? 12);
const RENDER_SCROLL_STEPS = Math.max(0, Number(process.env.RENDER_SCROLL_STEPS ?? 4));
const RENDER_SCROLL_WAIT_MS = Math.max(0, Number(process.env.RENDER_SCROLL_WAIT_MS ?? 250));
const PAGE_SETTLE_MS = Math.max(0, Number(process.env.PAGE_SETTLE_MS ?? 900));
const LEGAL_LINK_PATTERN = /legal|legales|bases|condiciones|terminos|términos|promocion|promoción|beneficio|descuento|banco|cuenta.?dni|pdf|folleto|catalogo|catálogo|oferta|promo|supermercado|producto|precio|medios.?de.?pago|vigencia|sucursal|locales/i;

function normalizedCrawlUrl(value) {
  try {
    const url = new URL(value);
    url.hash = '';
    url.searchParams.sort();
    return url.href.replace(/\/$/, '');
  } catch {
    return String(value ?? '');
  }
}

function safeName(value) {
  return value.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 100) || 'document';
}

function weekdayNumberFromLabel(label) {
  const value = String(label ?? '').toLocaleLowerCase('es-AR');
  if (value.startsWith('lunes')) return 1;
  if (value.startsWith('martes')) return 2;
  if (value.startsWith('mié') || value.startsWith('mie')) return 3;
  if (value.startsWith('jueves')) return 4;
  if (value.startsWith('viernes')) return 5;
  if (value.startsWith('sáb') || value.startsWith('sab')) return 6;
  if (value.startsWith('domingo')) return 7;
  return null;
}


function extensionFor(contentType, url) {
  if (/pdf/i.test(contentType ?? '') || /\.pdf(?:$|[?#])/i.test(url)) return 'pdf';
  if (/json/i.test(contentType ?? '')) return 'json';
  const imageType = String(contentType ?? '').match(/^image\/(jpeg|png|webp|avif|gif|bmp|tiff?)/i)?.[1]?.toLowerCase();
  if (imageType) return imageType === 'jpeg' ? 'jpg' : imageType;
  return 'html';
}

function documentQuality(doc) {
  if (!doc.ok) return 'http_error';
  if (doc.softErrorPage) return 'source_error_page';
  if (doc.truncated) return 'truncated';
  if (doc.documentType === 'pdf') {
    if (doc.pdfOcrStatus !== 'completed') return 'pdf_ocr_incomplete_review_required';
    return 'pdf_text_and_ocr_review_required';
  }
  if (doc.documentType === 'image' && doc.imageOcrStatus === 'completed') return 'image_ocr_only_review_required';
  if (!doc.legalTextExtracted) return 'empty_text';
  if (doc.textLength < 80) return 'short_text_review_required';
  return 'captured_text';
}

function describeNetworkError(value) {
  if (!(value instanceof Error)) return String(value);
  const cause = value.cause;
  const causeText = cause instanceof Error
    ? ` [cause: ${cause.name}: ${cause.message}${cause.code ? ` (code ${cause.code})` : ''}]`
    : '';
  return `${value.name}: ${value.message}${value.code ? ` (code ${value.code})` : ''}${causeText}`;
}


// Node's fetch uses the OS resolver. On ENOTFOUND/EAI_AGAIN, try c-ares and
// then independent DNS-over-HTTPS resolvers. The HTTPS request still uses the
// original hostname, preserving TLS SNI and certificate verification.
async function queryDnsOverHttps(hostname, type, depth = 0, visited = new Set()) {
  if (depth > 8 || visited.has(hostname)) throw new Error(`DNS CNAME chain loop or depth limit for ${hostname}`);
  const nextVisited = new Set(visited);
  nextVisited.add(hostname);
  const resolvers = [
    `https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=${type}`,
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=${type}`,
  ];
  const errors = [];
  for (const resolverUrl of resolvers) {
    try {
      const response = await fetch(resolverUrl, {
        headers: { accept: 'application/dns-json' },
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) throw new Error(`DoH HTTP ${response.status}`);
      const payload = await response.json();
      if (payload.Status !== 0) throw new Error(`DoH DNS status ${payload.Status}`);
      const answers = payload.Answer ?? [];
      const expectedType = type === 'A' ? 1 : 28;
      const addresses = answers
        .filter((answer) => answer.type === expectedType && isIP(answer.data) === (type === 'A' ? 4 : 6))
        .map((answer) => answer.data);
      if (addresses.length) return addresses;
      const aliases = answers
        .filter((answer) => answer.type === 5 && typeof answer.data === 'string')
        .map((answer) => answer.data.replace(/\.$/, ''))
        .filter((alias) => alias && !nextVisited.has(alias));
      for (const alias of aliases) {
        try {
          const resolved = await queryDnsOverHttps(alias, type, depth + 1, nextVisited);
          if (resolved.length) return resolved;
        } catch (error) {
          errors.push(`CNAME ${alias}: ${describeNetworkError(error)}`);
        }
      }
      throw new Error(
        `DoH returned no ${type} address (rcode=${payload.Status}; answerTypes=${answers.map((answer) => answer.type).join(',') || 'none'}; aliases=${aliases.join(',') || 'none'}; resolver=${new URL(resolverUrl).hostname}`,
      );
    } catch (error) {
      errors.push(`${new URL(resolverUrl).hostname}: ${describeNetworkError(error)}`);
    }
  }
  throw new Error(`DNS-over-HTTPS lookup failed for ${hostname} (${type}): ${errors.join(' | ')}`);
}

function alternateDnsLookup(hostname, options, callback) {
  resolve4(hostname, (ipv4Error, ipv4Addresses) => {
    if (!ipv4Error && ipv4Addresses?.length) {
      if (options?.all) return callback(null, ipv4Addresses.map((address) => ({ address, family: 4 })));
      return callback(null, ipv4Addresses[0], 4);
    }
    resolve6(hostname, async (ipv6Error, ipv6Addresses) => {
      if (!ipv6Error && ipv6Addresses?.length) {
        if (options?.all) return callback(null, ipv6Addresses.map((address) => ({ address, family: 6 })));
        return callback(null, ipv6Addresses[0], 6);
      }
      try {
        const dohIpv4 = await queryDnsOverHttps(hostname, 'A');
        if (dohIpv4.length) {
          if (options?.all) return callback(null, dohIpv4.map((address) => ({ address, family: 4 })));
          return callback(null, dohIpv4[0], 4);
        }
      } catch (error) {
        // Continue to AAAA; retain the resolver detail if both record types fail.
        ipv4Error = new Error(`${ipv4Error?.code ?? 'A lookup failed'}; ${error.message}`);
      }
      try {
        const dohIpv6 = await queryDnsOverHttps(hostname, 'AAAA');
        if (dohIpv6.length) {
          if (options?.all) return callback(null, dohIpv6.map((address) => ({ address, family: 6 })));
          return callback(null, dohIpv6[0], 6);
        }
      } catch (error) {
        ipv6Error = new Error(`${ipv6Error?.code ?? 'AAAA lookup failed'}; ${error.message}`);
      }
      const error = new Error(
        `Alternate DNS lookup failed for ${hostname}: A=${ipv4Error?.message ?? ipv4Error?.code ?? 'no-record'}; AAAA=${ipv6Error?.message ?? ipv6Error?.code ?? 'no-record'}`,
      );
      error.code = ipv4Error?.code ?? ipv6Error?.code ?? 'ENOTFOUND';
      callback(error);
    });
  });
}

async function fetchWithAlternateDns(url, headers, redirectCount = 0) {
  if (redirectCount > 5) throw new Error('Too many redirects while using alternate DNS');
  const target = new URL(url);
  if (target.protocol !== 'https:') throw new Error('Alternate DNS fallback only permits HTTPS');
  return new Promise((resolve, reject) => {
    const request = https.request(target, {
      method: 'GET',
      headers,
      lookup: alternateDnsLookup,
      timeout: 30000,
    }, (incoming) => {
      const status = incoming.statusCode ?? 502;
      const location = incoming.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        incoming.resume();
        fetchWithAlternateDns(new URL(location, target).href, headers, redirectCount + 1).then(resolve, reject);
        return;
      }
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value === undefined) continue;
        responseHeaders.set(name, Array.isArray(value) ? value.join(', ') : String(value));
      }
      const body = [204, 205, 304].includes(status) ? null : Readable.toWeb(incoming);
      const response = new Response(body, {
        status,
        statusText: incoming.statusMessage ?? '',
        headers: responseHeaders,
      });
      Object.defineProperty(response, 'url', { value: target.href });
      resolve(response);
    });
    request.setTimeout(30000, () => request.destroy(new Error('HTTPS request timed out during alternate DNS fallback')));
    request.on('error', reject);
    request.end();
  });
}

async function fetchOfficialDocument(url, attempts = 3) {
  const errors = [];
  const headers = {
    accept: 'text/html,application/xhtml+xml,application/pdf,application/json;q=0.9,*/*;q=0.8',
    'user-agent': 'ComparadorInteligenteOfficialLegalResearch/1.0 (+weekly source verification)',
  };
  let alternateDnsAttempted = false;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fetch(url, {
        headers,
        signal: AbortSignal.timeout(30000),
        redirect: 'follow',
      });
    } catch (error) {
      errors.push(describeNetworkError(error));
      if (!alternateDnsAttempted && classifyDnsFailure(error) !== 'not_dns') {
        alternateDnsAttempted = true;
        console.warn(`[network] OS DNS failed for ${new URL(url).hostname}; retrying with Node DNS resolver while preserving HTTPS hostname`);
        try {
          return await fetchWithAlternateDns(url, headers);
        } catch (fallbackError) {
          errors.push('alternate_dns_fallback: ' + describeNetworkError(fallbackError));
          if (classifyDnsFailure(fallbackError) === 'no_dns_record') {
            const permanentError = new Error(
              'Official source hostname has no published A/AAAA records: ' + new URL(url).hostname + '. ' + describeNetworkError(fallbackError),
            );
            permanentError.code = 'DNS_NO_RECORD';
            throw permanentError;
          }
        }
      }
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 1200 * attempt));
    }
  }
  throw new Error('Official source fetch failed after ' + attempts + ' attempts: ' + [...new Set(errors)].join(' | '));
}

async function captureDocument(url, source, depth, index, browser, docRenderFailures, imageLimit = MAX_IMAGES_PER_DOCUMENT) {
  const checkedAt = new Date().toISOString();
  const response = await fetchOfficialDocument(url);
  if (!isAllowedOfficialHost(response.url, source.url, source.allowedHosts ?? [])) {
    await response.body?.cancel();
    throw new Error(`Redirected outside the registered official host allowlist: ${response.url}`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  const isPdf = /pdf/i.test(contentType) || /\.pdf(?:$|[?#])/i.test(response.url);
  const { bytes, truncated } = await readBoundedResponse(response, MAX_BYTES_PER_DOCUMENT);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const ext = extensionFor(contentType, response.url);
  const filename = `${safeName(source.id)}-${String(index).padStart(2, '0')}-${safeName(new URL(response.url).hostname)}.${ext}`;
  const snapshotPath = `${outputDir}/${filename}`;
  await writeFile(snapshotPath, bytes);
  let textContent = '';
  let renderedStateEvidence = [];
  let weekdayCapture = [];
  let navigationJourneyWarnings = [];
  let discoveredLinks = [];
  let rejectedLinks = [];
  let rejectedLinkCount = 0;
  let pdfTextExtraction = 'not_applicable';
  let pdfOcrStatus = 'not_needed';
  let pdfOcrPagesProcessed = 0;
  let pdfOcrTotalPages = null;
  let pdfOcrPagesRemaining = null;
  let pdfOcrPageLimitReached = false;
  let pdfOcrText = '';
  let imageOcrStatus = 'not_applicable';
  let imageEvidence = [];
  let imageReferencesDiscovered = 0;
  let imageReferencesSkippedByBudget = 0;
  if (isPdf) {
    try {
      const extracted = await execFileAsync('pdftotext', ['-layout', snapshotPath, '-'], { maxBuffer: 12_000_000 });
      textContent = extracted.stdout ?? '';
      pdfTextExtraction = textContent.trim() ? 'extracted' : 'empty';
    } catch { pdfTextExtraction = 'tool_unavailable_or_failed'; }
    // Always OCR PDF pages as well: text PDFs can contain scanned/image-only pages.
    const ocr = await runPdfOcr(snapshotPath, PDF_OCR_MAX_PAGES);
    pdfOcrStatus = ocr.status;
    pdfOcrPagesProcessed = ocr.pagesProcessed;
    pdfOcrTotalPages = ocr.totalPages ?? null;
    pdfOcrPagesRemaining = ocr.pagesRemaining ?? null;
    pdfOcrPageLimitReached = Boolean(ocr.pageLimitReached);
    pdfOcrText = ocr.text.trim();
  } else if (/html/i.test(contentType)) {
    let rawText = Buffer.from(bytes).toString('utf8');
    // Render JavaScript-driven storefronts and lazy-loaded catalogues. Keep raw HTML as fallback.
    let rendered = false;
    let page;
    const networkPayloads = [];
    try {
      page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      page.on('response', (networkResponse) => {
        const responseUrl = networkResponse.url();
        const responseType = networkResponse.headers()['content-type'] ?? '';
        if (!/(?:json|css)/i.test(responseType) || !isAllowedOfficialHost(responseUrl, source.url, [...(source.allowedHosts ?? []), ...(source.allowedImageHosts ?? [])])) return;
        if (networkPayloads.length >= 40) return;
        networkPayloads.push((async () => {
          try {
            const body = await Promise.race([
              networkResponse.text(),
              new Promise((resolve) => setTimeout(() => resolve(''), 2500)),
            ]);
            if (body.length <= 5_000_000) return body;
          } catch { /* Network payload may disappear or be unreadable. */ }
          return '';
        })());
      });
      const nav = await page.goto(response.url, { waitUntil: 'domcontentloaded', timeout: source.navigationProfile ? 15000 : 45000 });
      await page.waitForTimeout(PAGE_SETTLE_MS);
      for (let step = 0; step < RENDER_SCROLL_STEPS; step += 1) {
        await page.evaluate(() => window.scrollTo(0, Math.max(document.body?.scrollHeight ?? 0, document.documentElement?.scrollHeight ?? 0)));
        await page.waitForTimeout(RENDER_SCROLL_WAIT_MS);
      }
      await page.evaluate(() => window.scrollTo(0, 0));

      // Capture weekday/payment combinations, not just each filter in isolation.
      // Reload before every combination so toggles from a previous selection cannot leak
      // into another weekday (e.g. Thursday + Mercado Pago must be captured together).
      const interactiveSnapshots = [];
      const initialStateHtml = await page.content();

      // Site-specific journey: independently select each purchase mode and inspect
      // every visible legal disclosure. A reload prevents online/in-store filters mixing.
      if (source.navigationProfile) {
        const profile = source.navigationProfile;
        const purchaseModeSelectors = ['button', '[role="button"]', '[role="radio"]', '[role="option"]', 'label', 'a'];
        const clickJourneyLabel = async (label, selectors) => page.evaluate(({ target, selectorList }) => {
          const wanted = target.replace(/\s+/g, ' ').trim().toLocaleLowerCase('es-AR');
          const element = [...document.querySelectorAll(selectorList.join(','))].find((item) =>
            (item.innerText || item.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('es-AR') === wanted && item.getClientRects().length > 0);
          if (!element) return false;
          element.click();
          return true;
        }, { target: label, selectorList: selectors });
        for (const entryLabel of (profile.entryActionLabels ?? [])) {
          const entered = await clickJourneyLabel(entryLabel, purchaseModeSelectors);
          if (!entered) navigationJourneyWarnings.push('entry_action_not_found:' + entryLabel);
          else await page.waitForTimeout(Number(profile.settleMs ?? 350));
        }
        const availableModes = await page.evaluate(({ labels, selectors }) => {
          const wanted = new Set(labels.map((label) => label.trim().toLocaleLowerCase('es-AR')));
          return [...document.querySelectorAll(selectors.join(','))]
            .map((element) => (element.innerText || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
            .filter((label) => wanted.has(label.toLocaleLowerCase('es-AR')));
        }, { labels: profile.purchaseModeLabels ?? [], selectors: purchaseModeSelectors });
        const modeLabels = [...new Set(availableModes)];
        if (!modeLabels.length) {
          if ((profile.purchaseModeLabels ?? []).length) navigationJourneyWarnings.push('purchase_mode_options_not_found');
          modeLabels.push(null);
        }
        const clickExactVisible = async (label) => page.evaluate(({ target, selectors }) => {
          const wanted = target.replace(/\s+/g, ' ').trim().toLocaleLowerCase('es-AR');
          const match = [...document.querySelectorAll(selectors.join(','))].find((element) => {
            const text = (element.innerText || element.getAttribute('aria-label') || '')
              .replace(/\s+/g, ' ').trim().toLocaleLowerCase('es-AR');
            return text === wanted && element.getClientRects().length > 0;
          });
          if (!match) return false;
          match.click();
          return true;
        }, { target: label, selectors: purchaseModeSelectors });

        const captureAllLegalButton = async (contextLabel) => {
          const pattern = profile.allLegalButtonPattern;
          if (!pattern) return false;
          // Some legal pages inject their cards from a same-origin iframe after
          // DOMContentLoaded. Wait for real card content, not just the outer shell.
          let legalFrame = page.mainFrame();
          if (profile.waitForSelector) {
            const frames = page.frames();
            let matchedFrame = null;
            for (const frame of frames) {
              try {
                await frame.waitForFunction(
                  (selector) => document.querySelectorAll(selector).length > 0,
                  profile.waitForSelector,
                  { timeout: Math.min(5000, Number(profile.contentLoadTimeoutMs ?? 12000)) },
                );
                matchedFrame = frame;
                break;
              } catch {
                // The legal catalogue may be rendered inside a same-origin iframe.
              }
            }
            if (!matchedFrame) {
              navigationJourneyWarnings.push('legal_content_wait_timeout:' + contextLabel + ':frames=' + frames.length);
              return false;
            }
            legalFrame = matchedFrame;
          }
          const expectedLegalCount = await legalFrame.evaluate((sourcePattern) => {
            const matcher = new RegExp(sourcePattern, 'i');
            const element = [...document.querySelectorAll('button,[role="button"],a')]
              .find((item) => matcher.test((item.innerText || item.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
                && item.getClientRects().length > 0);
            const match = (element?.innerText || '').match(/\((\d+)\)/);
            return match ? Number(match[1]) : 0;
          }, pattern);
          const clicked = await legalFrame.evaluate((sourcePattern) => {
            const matcher = new RegExp(sourcePattern, 'i');
            const element = [...document.querySelectorAll('button,[role="button"],a')]
              .find((item) => matcher.test((item.innerText || item.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
                && item.getClientRects().length > 0);
            if (!element) return false;
            element.click();
            return true;
          }, pattern);
          if (!clicked) {
            navigationJourneyWarnings.push('all_legal_button_not_found:' + contextLabel);
            return false;
          }
          await page.waitForTimeout(Number(profile.settleMs ?? 350));
          for (let step = 0; step < Number(profile.legalListScrollSteps ?? 12); step += 1) {
            const before = await legalFrame.evaluate(() => document.documentElement?.scrollHeight ?? document.body?.scrollHeight ?? 0);
            await legalFrame.evaluate(() => window.scrollTo(0, Math.max(document.body?.scrollHeight ?? 0, document.documentElement?.scrollHeight ?? 0)));
            await page.waitForTimeout(Number(profile.legalListScrollWaitMs ?? 250));
            const after = await legalFrame.evaluate(() => document.documentElement?.scrollHeight ?? document.body?.scrollHeight ?? 0);
            if (after === before && step >= 2) break;
          }
          await legalFrame.evaluate(() => window.scrollTo(0, 0));
          const legalCardSelector = profile.legalCardSelector ?? '.legal-card';
          const legalCards = await legalFrame.evaluate((selector) => [...document.querySelectorAll(selector)]
            .filter((card) => card.getClientRects().length > 0)
            .map((card, index) => ({
              index,
              title: (card.querySelector('h1,h2,h3,h4,[class*="title"],strong')?.innerText || '')
                .replace(/\\s+/g, ' ').trim(),
              text: (card.innerText || '').replace(/\\s+/g, ' ').trim(),
              html: card.outerHTML,
            })), legalCardSelector);
          if (legalCards.length) {
            for (const card of legalCards) {
              interactiveSnapshots.push({
                label: 'legal_card:' + contextLabel + ':' + (card.index + 1) + ':' + (card.title || 'sin-titulo'),
                selectedWeekday: null,
                cardContext: card.text.slice(0, 5000),
                html: '<section data-captured-legal-card="true">' + card.html + '</section>',
              });
            }
            const expectedCount = expectedLegalCount;
            if (expectedCount > 0 && legalCards.length < expectedCount) {
              navigationJourneyWarnings.push('legal_cards_incomplete:' + legalCards.length + '_of_' + expectedCount + ':' + contextLabel);
            }
          } else {
            navigationJourneyWarnings.push('legal_cards_selector_returned_zero:' + legalCardSelector);
            interactiveSnapshots.push({
              label: 'all_legal_items:' + contextLabel,
              selectedWeekday: null,
              cardContext: 'Vista completa de legales; no se pudieron separar tarjetas',
              html: await legalFrame.content(),
            });
          }
          return legalCards.length > 0;
        };

        for (const modeLabel of modeLabels) {
          if (modeLabel) {
            try {
              await page.goto(response.url, {
                waitUntil: 'domcontentloaded',
                timeout: Math.max(5000, Number(profile.navigationTimeoutMs ?? 12000)),
              });
              await page.waitForTimeout(Number(profile.settleMs ?? 350));
              for (const entryLabel of (profile.entryActionLabels ?? [])) {
                const entered = await clickJourneyLabel(entryLabel, purchaseModeSelectors);
                if (!entered) navigationJourneyWarnings.push('entry_action_not_found_after_reload:' + entryLabel);
                else await page.waitForTimeout(Number(profile.settleMs ?? 350));
              }
              const selected = await clickExactVisible(modeLabel);
              if (!selected) {
                navigationJourneyWarnings.push('purchase_mode_not_selected:' + modeLabel);
                continue;
              }
              await page.waitForTimeout(Number(profile.settleMs ?? 350));
            } catch (error) {
              navigationJourneyWarnings.push('purchase_mode_failed:' + modeLabel + ':' + (error instanceof Error ? error.message : String(error)));
              continue;
            }
          }
          await captureAllLegalButton('purchase_mode:' + (modeLabel ?? 'default'));
          interactiveSnapshots.push({
            label: 'purchase_mode:' + (modeLabel ?? 'default'),
            selectedWeekday: null,
            html: await page.content(),
          });
          for (const tabLabel of (profile.tabLabels ?? [])) {
            try {
              await page.goto(response.url, {
                waitUntil: 'domcontentloaded',
                timeout: Math.max(5000, Number(profile.navigationTimeoutMs ?? 12000)),
              });
              await page.waitForTimeout(Number(profile.settleMs ?? 350));
              for (const entryLabel of (profile.entryActionLabels ?? [])) {
                const entered = await clickJourneyLabel(entryLabel, purchaseModeSelectors);
                if (!entered) navigationJourneyWarnings.push('entry_action_not_found_for_tab:' + entryLabel);
                else await page.waitForTimeout(Number(profile.settleMs ?? 350));
              }
              if (modeLabel) {
                const modeSelected = await clickExactVisible(modeLabel);
                if (!modeSelected) throw new Error('purchase mode not found: ' + modeLabel);
                await page.waitForTimeout(Number(profile.settleMs ?? 350));
              }
              const tabSelected = await clickJourneyLabel(tabLabel, purchaseModeSelectors);
              if (!tabSelected) {
                navigationJourneyWarnings.push('tab_not_found:' + tabLabel);
                continue;
              }
              await page.waitForTimeout(Number(profile.settleMs ?? 350));
              await captureAllLegalButton('tab:' + tabLabel);
              interactiveSnapshots.push({
                label: 'purchase_mode:' + (modeLabel ?? 'default') + '|tab:' + tabLabel,
                selectedWeekday: null,
                html: await page.content(),
              });
            } catch (error) {
              navigationJourneyWarnings.push('tab_capture_failed:' + tabLabel + ':' + (error instanceof Error ? error.message : String(error)));
            }
          }

  
        if (profile.selectAllLegalOptions) {
          const legalSelects = await page.evaluate((labelHints) => [...document.querySelectorAll('select')]
            .map((select, index) => ({
              index,
              label: select.getAttribute('aria-label') || select.labels?.[0]?.innerText || '',
              options: [...select.options].filter((option) => option.value && !/mostrar todos|seleccionar|elegir/i.test(option.text))
                .map((option) => ({ value: option.value, label: option.text.trim() })),
            }))
            .filter((item) => item.options.length && (!labelHints.length || labelHints.some((hint) =>
              item.label.toLocaleLowerCase('es-AR').includes(hint.toLocaleLowerCase('es-AR'))))),
          profile.legalSelectLabelHints ?? []);
          for (const selectInfo of legalSelects) {
            for (const option of selectInfo.options.slice(0, Number(profile.maxLegalActions ?? 80))) {
              try {
                await page.locator('select').nth(selectInfo.index).selectOption(option.value);
                await page.waitForTimeout(Number(profile.settleMs ?? 350));
                interactiveSnapshots.push({
                  label: 'legal_option:' + option.label,
                  selectedWeekday: null,
                  cardContext: 'Coto legal dropdown: ' + selectInfo.label,
                  html: await page.content(),
                });
              } catch (error) {
                navigationJourneyWarnings.push('legal_option_failed:' + option.label + ':' + (error instanceof Error ? error.message : String(error)));
              }
            }
          }
        }

        const legalActionLabels = (profile.legalActionLabels ?? ['Ver legales'])
            .map((label) => String(label).trim().toLocaleLowerCase('es-AR'));
          const legalControls = await page.evaluate((labels) => [...document.querySelectorAll('button,[role="button"],a[href="#"],a[href^="#"]')]
            .map((element, index) => ({
              index,
              label: (element.innerText || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim(),
              cardText: (element.closest('article,li,[class*="card"],[class*="promotion"],[class*="promo"]')?.innerText || '').slice(0, 1600),
            }))
            .filter((item) => labels.includes(item.label.toLocaleLowerCase('es-AR'))), legalActionLabels);
          const maxLegalActions = Math.max(0, Number(profile.maxLegalActions ?? 60));
          for (const control of legalControls.slice(0, maxLegalActions)) {
            try {
              const opened = await page.evaluate((index) => {
                const controls = [...document.querySelectorAll('button,[role="button"],a[href="#"],a[href^="#"]')];
                const element = controls[index];
                if (!element || !element.getClientRects().length) return false;
                element.click();
                return true;
              }, control.index);
              if (!opened) continue;
              await page.waitForTimeout(Number(profile.settleMs ?? 350));
              const legalHtml = await page.content();
              const dialogText = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')]
                .map((element) => element.innerText || '').join('\n').trim());
              interactiveSnapshots.push({
                label: 'legal:' + (control.label || 'ver-legales') + ':' + control.index,
                selectedWeekday: null,
                cardContext: control.cardText,
                dialogText,
                html: legalHtml,
              });
              await page.evaluate(() => {
                const close = [...document.querySelectorAll('button,[role="button"]')]
                  .find((element) => /^(cerrar|close|×|x)$/i.test((element.innerText || element.getAttribute('aria-label') || '').trim()));
                close?.click();
              });
              await page.waitForTimeout(150);
            } catch (error) {
              navigationJourneyWarnings.push('legal_capture_failed:' + control.index + ':' + (error instanceof Error ? error.message : String(error)));
            }
          }
        }
      }
      // Coto's legal catalogue is rendered inside a same-origin iframe. The
      // top-level document cannot query its cards, so inspect every accessible
      // child frame independently and preserve each legal card as evidence.
      if (source.navigationProfile?.embeddedFrameLegalCardSelector) {
        const matchingFrames = page.frames().filter((frame) => frame !== page.mainFrame()
          && frame.url() && !frame.url().startsWith('about:'));
        if (!matchingFrames.length) {
          navigationJourneyWarnings.push('embedded_legal_frame_not_found');
        }
        for (const frame of matchingFrames) {
          try {
            const frameUrl = frame.url();
            const selector = source.navigationProfile.embeddedFrameLegalCardSelector;
            try {
              await frame.waitForSelector(selector, {
                timeout: Number(source.navigationProfile.contentLoadTimeoutMs ?? 15000),
              });
            } catch {
              navigationJourneyWarnings.push('embedded_legal_cards_wait_timeout:' + frameUrl);
            }
            // Trigger lazy loading inside the frame, not only in the outer page.
            for (let step = 0; step < Number(source.navigationProfile.legalListScrollSteps ?? 20); step += 1) {
              const before = await frame.evaluate(() => document.documentElement?.scrollHeight ?? document.body?.scrollHeight ?? 0);
              await frame.evaluate(() => window.scrollTo(0, Math.max(document.body?.scrollHeight ?? 0, document.documentElement?.scrollHeight ?? 0)));
              await frame.waitForTimeout(Number(source.navigationProfile.legalListScrollWaitMs ?? 300));
              const after = await frame.evaluate(() => document.documentElement?.scrollHeight ?? document.body?.scrollHeight ?? 0);
              if (after === before && step >= 2) break;
            }
            const frameEvidence = await frame.evaluate((cardSelector) => ({
              title: document.title,
              text: document.body?.innerText ?? '',
              html: document.documentElement?.outerHTML ?? '',
              cards: [...document.querySelectorAll(cardSelector)].map((card, index) => ({
                index,
                title: (card.querySelector('h1,h2,h3,h4,[class*="title"],strong')?.innerText || '')
                  .replace(/\\s+/g, ' ').trim(),
                text: (card.innerText || '').replace(/\\s+/g, ' ').trim(),
                html: card.outerHTML,
              })),
              links: [...document.querySelectorAll('a[href]')].map((link) => ({
                label: (link.innerText || link.getAttribute('aria-label') || '').trim(),
                href: link.href,
              })),
            }), selector);
            if (frameEvidence.cards.length) {
              for (const card of frameEvidence.cards) {
                interactiveSnapshots.push({
                  label: 'embedded_legal_card:' + frame.url() + ':' + (card.index + 1) + ':' + (card.title || 'sin-titulo'),
                  selectedWeekday: null,
                  cardContext: card.text.slice(0, 5000),
                  html: '<section data-captured-embedded-legal-card="true">' + card.html + '</section>',
                });
              }
              if (frameEvidence.cards.length < 1) navigationJourneyWarnings.push('embedded_legal_cards_empty:' + frame.url());
            } else {
              interactiveSnapshots.push({
                label: 'embedded_legal_frame:' + frame.url(),
                selectedWeekday: null,
                cardContext: frameEvidence.text.slice(0, 5000),
                html: frameEvidence.html,
              });
              navigationJourneyWarnings.push('embedded_legal_frame_no_cards:' + frame.url());
            }
            // Preserve links discovered inside the iframe; the regular page
            // link extractor cannot see into a frame's document.
            for (const link of frameEvidence.links) {
              if (!link.href || !isAllowedOfficialHost(link.href, source.url, source.allowedHosts ?? [])) continue;
              discoveredLinks.push({ url: link.href, label: link.label });
            }
          } catch (error) {
            navigationJourneyWarnings.push('embedded_legal_frame_capture_failed:' + frame.url() + ':' +
              (error instanceof Error ? error.message : String(error)));
          }
        }
      }
      const weekdayLabels = await page.evaluate(() => {
        const weekday = /^(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)(?:\s+\d{1,2})?$/i;
        return [...document.querySelectorAll('button,[role="button"],[role="tab"],[role="radio"],label,a,[role="option"],[data-day]')]
          .filter((element) => element.getClientRects().length > 0)
          .map((element) => (element.innerText || element.getAttribute('aria-label') || element.getAttribute('title') || element.getAttribute('data-day') || '').replace(/\s+/g, ' ').trim())
          .filter((label) => weekday.test(label));
      });
      const dateFilterOptions = source.navigationProfile?.captureCalendarDates
        ? await page.evaluate(() => [...document.querySelectorAll('button,[role="button"],[role="option"],[role="radio"],[data-date]')]
          .map((element, index) => {
            const label = (element.getAttribute('data-date') || element.getAttribute('aria-label') ||
              element.getAttribute('title') || element.innerText || '').replace(/\s+/g, ' ').trim();
            const match = label.match(/(?:^|\b)(20\d{2})[-/](\d{1,2})[-/](\d{1,2})(?:\b|$)|(?:^|\b)([0-3]?\d)[/.-]([01]?\d)[/.-](20\d{2})(?:\b|$)/);
            const parts = match ? (match[1] ? [match[1], match[2], match[3]] : [match[6], match[5], match[4]]) : null;
            const isoDate = parts ? [parts[0], String(parts[1]).padStart(2, '0'), String(parts[2]).padStart(2, '0')].join('-') : null;
            return { index, label, isoDate, visible: element.getClientRects().length > 0 };
          }).filter((item) => item.visible && item.isoDate))
        : [];
      const paymentLabels = await page.evaluate(() => {
        const wanted = /^(mercado pago|mercadopago|qr|billetera|dinero en cuenta|tarjeta de cr[eé]dito|tarjeta de d[eé]bito)$/i;
        return [...document.querySelectorAll('button,[role="button"],[role="radio"],[role="checkbox"],label')]
          .map((element) => (element.innerText || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
          .filter((label) => wanted.test(label));
      });
      const configuredWeekdays = source.navigationProfile?.weekdayLabels ?? [];
      const weekdayTargets = configuredWeekdays.length ? configuredWeekdays : weekdayLabels;
      const uniqueWeekdays = [...new Map(weekdayTargets.map((label) => [
        String(label).toLocaleLowerCase('es-AR').normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
        label,
      ])).values()];
      const paymentPriority = (label) => /mercado pago|mercadopago/i.test(label) ? 0
        : /\bqr\b/i.test(label) ? 1
          : /dinero en cuenta/i.test(label) ? 2 : 3;
      const allUniquePayments = [...new Set(paymentLabels)]
        .sort((a, b) => paymentPriority(a) - paymentPriority(b));
      const maxPaymentFilters = Math.max(0, Number(process.env.MAX_PAYMENT_FILTERS ?? allUniquePayments.length));
      const uniquePayments = allUniquePayments.slice(0, maxPaymentFilters);
      const focusWeekday = String(process.env.FILTER_COMBINATION_WEEKDAY ?? '').trim().toLocaleLowerCase('es-AR');
      const filterNavigationTimeout = Math.max(5000, Number(process.env.FILTER_NAVIGATION_TIMEOUT_MS ?? 20000));
      const filterSettleMs = Math.max(0, Number(process.env.FILTER_SETTLE_MS ?? 400));
      const selectExactLabel = async (label, selectors) => page.evaluate(({ target, selectorList }) => {
        const wanted = target.replace(/\s+/g, ' ').trim().toLocaleLowerCase('es-AR');
        const element = [...document.querySelectorAll(selectorList.join(','))]
          .find((item) => item.getClientRects().length > 0 &&
            (item.innerText || item.getAttribute('aria-label') || item.getAttribute('title') || item.getAttribute('data-day') || '')
              .replace(/\s+/g, ' ').trim().toLocaleLowerCase('es-AR') === wanted);
        if (!element) return false;
        element.click();
        return true;
      }, { target: label, selectorList: selectors });
      const reloadAndSelect = async (weekdayLabel, paymentLabel) => {
        await page.goto(response.url, { waitUntil: 'domcontentloaded', timeout: filterNavigationTimeout });
        await page.waitForTimeout(filterSettleMs + 400);
        for (const entryLabel of (source.navigationProfile?.entryActionLabels ?? [])) {
          if (await selectExactLabel(entryLabel, ['button', '[role="button"]', 'a'])) {
            await page.waitForTimeout(filterSettleMs);
          }
        }
        if (weekdayLabel) {
          const selected = await selectExactLabel(weekdayLabel,
            ['button', '[role="button"]', '[role="tab"]', '[role="radio"]', 'label', 'a', '[role="option"]', '[data-day]']);
          if (!selected) return { ok: false, reason: 'weekday_filter_not_found' };
          await page.waitForTimeout(filterSettleMs);
        }
        if (paymentLabel) {
          const selected = await selectExactLabel(paymentLabel,
            ['button', '[role="button"]', '[role="radio"]', '[role="checkbox"]', 'label']);
          if (!selected) return { ok: false, reason: 'payment_filter_not_found' };
          await page.waitForTimeout(filterSettleMs);
        }
        return { ok: true, html: await page.content() };
      };
      if (dateFilterOptions.length) {
        for (const dateOption of [...new Map(dateFilterOptions.map((item) => [item.isoDate, item])).values()]) {
          try {
            await page.goto(response.url, { waitUntil: 'domcontentloaded', timeout: filterNavigationTimeout });
            await page.waitForTimeout(filterSettleMs + 300);
            for (const entryLabel of (source.navigationProfile?.entryActionLabels ?? [])) {
              await selectExactLabel(entryLabel, ['button', '[role="button"]', 'a']);
              await page.waitForTimeout(filterSettleMs);
            }
            const selected = await page.evaluate((targetDate) => {
              const elements = [...document.querySelectorAll('button,[role="button"],[role="option"],[role="radio"],[data-date]')];
              const element = elements.find((item) => {
                const value = item.getAttribute('data-date') || item.getAttribute('aria-label') ||
                  item.getAttribute('title') || item.innerText || '';
                return value.includes(targetDate) && item.getClientRects().length > 0;
              });
              element?.click();
              return Boolean(element);
            }, dateOption.isoDate);
            if (!selected) {
              navigationJourneyWarnings.push('calendar_date_not_selected:' + dateOption.isoDate);
              continue;
            }
            await page.waitForTimeout(filterSettleMs);
            const selectedWeekday = new Date(dateOption.isoDate + 'T12:00:00Z').getUTCDay() || 7;
            interactiveSnapshots.push({
              label: 'calendar_date:' + dateOption.isoDate,
              selectedDate: dateOption.isoDate,
              selectedWeekday,
              html: await page.content(),
            });
            for (const paymentLabel of uniquePayments) {
              try {
                await page.goto(response.url, { waitUntil: 'domcontentloaded', timeout: filterNavigationTimeout });
                await page.waitForTimeout(filterSettleMs + 300);
                for (const entryLabel of (source.navigationProfile?.entryActionLabels ?? [])) {
                  await selectExactLabel(entryLabel, ['button', '[role="button"]', 'a']);
                  await page.waitForTimeout(filterSettleMs);
                }
                const dateSelectedAgain = await page.evaluate((targetDate) => {
                  const element = [...document.querySelectorAll('button,[role="button"],[role="option"],[role="radio"],[data-date]')]
                    .find((item) => (item.getAttribute('data-date') || item.getAttribute('aria-label') ||
                      item.getAttribute('title') || item.innerText || '').includes(targetDate) && item.getClientRects().length > 0);
                  element?.click();
                  return Boolean(element);
                }, dateOption.isoDate);
                if (!dateSelectedAgain) throw new Error('calendar date could not be reselected');
                await page.waitForTimeout(filterSettleMs);
                const paymentSelected = await selectExactLabel(paymentLabel,
                  ['button', '[role="button"]', '[role="radio"]', '[role="checkbox"]', 'label']);
                if (!paymentSelected) throw new Error('payment filter not found: ' + paymentLabel);
                await page.waitForTimeout(filterSettleMs);
                interactiveSnapshots.push({
                  label: 'calendar_date:' + dateOption.isoDate + '|payment_filter:' + paymentLabel,
                  selectedDate: dateOption.isoDate,
                  selectedWeekday,
                  html: await page.content(),
                });
              } catch (error) {
                navigationJourneyWarnings.push('calendar_payment_capture_failed:' + dateOption.isoDate + ':' + paymentLabel + ':' + (error instanceof Error ? error.message : String(error)));
              }
            }
          } catch (error) {
            navigationJourneyWarnings.push('calendar_date_capture_failed:' + dateOption.isoDate + ':' + (error instanceof Error ? error.message : String(error)));
          }
        }
      } else if (source.navigationProfile?.captureCalendarDates) {
        navigationJourneyWarnings.push('calendar_dates_not_exposed_as_full_dates');
      }
      if (uniqueWeekdays.length) {
        for (const label of uniqueWeekdays) {
          const selectedWeekday = weekdayNumberFromLabel(label);
          try {
            const result = await reloadAndSelect(label, null);
            if (!result.ok) {
              weekdayCapture.push({ label, selectedWeekday, selected: false, reason: result.reason });
              navigationJourneyWarnings.push(result.reason + ':' + label);
              continue;
            }
            weekdayCapture.push({ label, selectedWeekday, selected: true });
            interactiveSnapshots.push({ label: 'weekday:' + label, selectedWeekday, html: result.html });
          } catch (error) {
            weekdayCapture.push({ label, selectedWeekday, selected: false, reason: 'navigation_failed' });
            navigationJourneyWarnings.push('weekday_navigation_failed:' + label + ':' + (error instanceof Error ? error.message : String(error)));
            continue;
          }
          const capturePaymentCombination = !focusWeekday ||
            label.toLocaleLowerCase('es-AR').startsWith(focusWeekday);
          if (capturePaymentCombination) {
            for (const paymentLabel of uniquePayments) {
              try {
                const result = await reloadAndSelect(label, paymentLabel);
                if (!result.ok) {
                  navigationJourneyWarnings.push(result.reason + ':' + label + ':' + paymentLabel);
                  continue;
                }
                interactiveSnapshots.push({
                  label: 'weekday:' + label + '|payment_filter:' + paymentLabel,
                  selectedWeekday,
                  html: result.html,
                });
              } catch (error) {
                navigationJourneyWarnings.push('weekday_payment_navigation_failed:' + label + ':' + paymentLabel + ':' + (error instanceof Error ? error.message : String(error)));
              }
            }
          }
        }
      } else {
        for (const paymentLabel of uniquePayments) {
          try {
            const result = await reloadAndSelect(null, paymentLabel);
            if (result.ok) interactiveSnapshots.push({ label: 'payment_filter:' + paymentLabel, selectedWeekday: null, html: result.html });
          } catch { /* Keep the initial page evidence if a filter is unstable. */ }
        }
      }
      if (!interactiveSnapshots.length) {
        interactiveSnapshots.push({ label: 'initial', selectedWeekday: null, html: initialStateHtml });
      }

      // Capture retailer filters such as Online / Sucursales when exposed as
      // accessible labels or buttons. Each state is kept as separate evidence.
      const channelLabels = await page.evaluate(() => {
        const wanted = new Set(['online', 'sucursales']);
        return [...document.querySelectorAll('label,button,[role="button"],[role="radio"],[role="checkbox"]')]
          .map((element) => (element.innerText || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim())
          .filter((label) => wanted.has(label.toLocaleLowerCase('es-AR')));
      });
      for (const label of [...new Set(channelLabels)]) {
        try {
          await page.evaluate((target) => {
            const element = [...document.querySelectorAll('label,button,[role="button"],[role="radio"],[role="checkbox"]')]
              .find((item) => (item.innerText || item.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('es-AR') === target.toLocaleLowerCase('es-AR'));
            element?.click();
          }, label);
          await page.waitForTimeout(500);
          interactiveSnapshots.push({ label: 'filter:' + label, selectedWeekday: null, html: await page.content() });
        } catch { /* Optional filter; record other captured states. */ }
      }
      renderedStateEvidence = interactiveSnapshots.length > 0
        ? interactiveSnapshots
        : [{ label: 'initial', selectedWeekday: null, html: initialStateHtml }];
      const renderedHtml = renderedStateEvidence.map((item) => item.html).join('\n');
      const payloadText = (await Promise.all(networkPayloads)).filter(Boolean).join('\n');
      if (nav?.ok()) {
        // Keep raw HTML, rendered DOM and same-origin JSON API payloads as evidence.
        rawText = [rawText, renderedHtml, payloadText].filter(Boolean).join('\n');
        rendered = true;
      }
    } catch (error) {
      docRenderFailures.push({ url: response.url, error: error instanceof Error ? error.message : String(error) });
    } finally { await page?.close().catch(() => {}); }
    const extractedLinks = extractOfficialLinks(rawText, response.url, source, LEGAL_LINK_PATTERN);
    discoveredLinks = extractedLinks.links;
    rejectedLinks = extractedLinks.rejectedLinks;
    rejectedLinkCount = extractedLinks.rejectedLinkCount;
    textContent = rawText.replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&').replace(/&quot;/gi, String.fromCharCode(34))
      .replace(/&#39;/gi, String.fromCharCode(39)).replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>').replace(/\s+/g, ' ').trim();

    const allImageRefs = extractImageReferences(rawText, response.url)
      .filter((item) => !/logo|sprite|favicon|social|payment-icon|icon-/i.test(item.url + ' ' + item.alt));
    const imageRefs = allImageRefs.slice(0, Math.max(0, imageLimit));
    imageReferencesDiscovered = allImageRefs.length;
    imageReferencesSkippedByBudget = Math.max(0, allImageRefs.length - imageRefs.length);
    for (let imageIndex = 0; imageIndex < imageRefs.length; imageIndex += 1) {
      const imageRef = imageRefs[imageIndex];
      try {
        if (!isAllowedOfficialHost(imageRef.url, source.url, [...(source.allowedHosts ?? []), ...(source.allowedImageHosts ?? [])])) continue;
        const imageResponse = await fetch(imageRef.url, {
          headers: { accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8', 'user-agent': 'ComparadorInteligenteOfficialLegalResearch/1.0' },
          signal: AbortSignal.timeout(15000), redirect: 'follow',
        });
        if (!imageResponse.ok || !isAllowedOfficialHost(imageResponse.url, source.url, [...(source.allowedHosts ?? []), ...(source.allowedImageHosts ?? [])])) {
          await imageResponse.body?.cancel();
          continue;
        }
        const imageType = imageResponse.headers.get('content-type') ?? '';
        if (!imageType.toLowerCase().startsWith('image/')) {
          await imageResponse.body?.cancel();
          continue;
        }
        const imageBody = await readBoundedResponse(imageResponse, 8_000_000);
        if (imageBody.truncated || !imageBody.bytes.length) continue;
        const ext = new URL(imageResponse.url).pathname.match(/\.(avif|webp|png|jpe?g|gif|bmp|tiff?)(?:$|$)/i)?.[1] ?? 'img';
        const imageName = safeName(source.id) + '-' + String(index).padStart(2, '0') + '-image-' + String(imageIndex + 1).padStart(2, '0') + '.' + ext;
        const imagePath = outputDir + '/' + imageName;
        await writeFile(imagePath, imageBody.bytes);
        const ocr = await runImageOcr(imagePath, imageType);
        const ocrTextPath = ocr.text.trim() ? imagePath + '.ocr.txt' : null;
        if (ocrTextPath) await writeFile(ocrTextPath, ocr.text, 'utf8');
        imageEvidence.push({
          url: imageRef.url, finalUrl: imageResponse.url, alt: imageRef.alt || null,
          contentType: imageType, bytesCaptured: imageBody.bytes.byteLength,
          snapshotPath: imageName, ocrStatus: ocr.status, ocrText: ocr.text || null,
          ocrTextSnapshotPath: ocrTextPath ? ocrTextPath.split('/').pop() : null,
          ocrError: ocr.error ?? null, ocrDiagnostics: ocr.diagnostics ?? null,
        });
      } catch (error) {
        imageEvidence.push({
          url: imageRef.url, alt: imageRef.alt || null, ocrStatus: 'capture_or_ocr_failed',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    // Banner OCR is auxiliary evidence only; it is never merged into legal text.
  } else if (/json/i.test(contentType)) {
    textContent = Buffer.from(bytes).toString('utf8');
    const extractedLinks = extractOfficialLinks(textContent, response.url, source, LEGAL_LINK_PATTERN);
    discoveredLinks = extractedLinks.links;
    rejectedLinks = extractedLinks.rejectedLinks;
    rejectedLinkCount = extractedLinks.rejectedLinkCount;
  } else if (/^image\//i.test(contentType) && !/image\/svg/i.test(contentType) && imageLimit > 0) {
    const ocr = await runImageOcr(snapshotPath, contentType);
    imageOcrStatus = ocr.status;
    const ocrTextPath = ocr.text.trim() ? snapshotPath + '.ocr.txt' : null;
    if (ocrTextPath) await writeFile(ocrTextPath, ocr.text, 'utf8');
    imageEvidence.push({
      url, finalUrl: response.url, alt: null, contentType,
      bytesCaptured: bytes.byteLength, snapshotPath: filename,
      ocrStatus: ocr.status, ocrText: ocr.text || null,
      ocrTextSnapshotPath: ocrTextPath ? ocrTextPath.split('/').pop() : null,
      ocrError: ocr.error ?? null, ocrDiagnostics: ocr.diagnostics ?? null,
    });
  } else if (!/image\//i.test(contentType)) {
    textContent = Buffer.from(bytes).toString('utf8');
  }
  const softError = detectSoftErrorPage(textContent);
  const textSnapshotPath = textContent.trim() ? snapshotPath + '.txt' : null;
  if (textSnapshotPath) await writeFile(textSnapshotPath, textContent, 'utf8');
  const pdfOcrTextPath = pdfOcrText ? snapshotPath + '.ocr.txt' : null;
  if (pdfOcrTextPath) await writeFile(pdfOcrTextPath, pdfOcrText, 'utf8');
  const deduplicatedStates = deduplicateRenderedEvidenceStates(renderedStateEvidence);
  const doc = {
    requestedUrl: url, finalUrl: response.url, checkedAt, httpStatus: response.status, ok: response.ok,
    contentType, bytesCaptured: bytes.byteLength, truncated, sha256: hash, snapshotPath: filename,
    documentType: isPdf ? 'pdf' : /image\//i.test(contentType) ? 'image' : /json/i.test(contentType) ? 'json' : 'html_or_text',
    legalTextExtracted: textContent.trim().length > 0,
    softErrorPage: softError.detected,
    softErrorReason: softError.reason,
    extractedText: textContent,
    pdfOcrText,
    pdfOcrStatus, pdfOcrPagesProcessed, pdfOcrTotalPages, pdfOcrPagesRemaining,
    pdfOcrPageLimitReached, pdfOcrTextLength: pdfOcrText.length,
    pdfOcrTextSnapshotPath: pdfOcrTextPath ? pdfOcrTextPath.split('/').pop() : null,
    imageOcrStatus,
    imageEvidence, imageOcrCompleted: imageEvidence.filter((item) => item.ocrStatus === 'completed').length,
    imageOcrPending: imageEvidence.filter((item) => item.ocrStatus !== 'completed').length,
    textSnapshotPath: textSnapshotPath ? textSnapshotPath.split('/').pop() : null,
    extractedTextSha256: textContent.trim() ? createHash('sha256').update(textContent, 'utf8').digest('hex') : null,
    pdfTextExtraction, textLength: textContent.length, depth,
    discoveredLinks: discoveredLinks.map(({ url: linkUrl, label }) => ({ url: linkUrl, label })),
    rejectedLinkCount, rejectedLinks,
    imageReferencesDiscovered,
    imageReferencesSkippedByBudget,
    renderedStateLabels: renderedStateEvidence.map((item) => item.label),
    weekdayCapture,
    navigationJourneyWarnings,
    renderedStateCount: renderedStateEvidence.length,
    duplicateRenderedStatesSuppressed: deduplicatedStates.suppressedDuplicateCount,
    weekdayStateInterpretationWarning: deduplicatedStates.suppressedDuplicateCount > 0
      ? 'Identical visible content was captured for multiple weekday selections; those states were interpreted once without assigning a weekday.'
      : null,
  };
  doc.captureQuality = documentQuality(doc);
  // Interpret each captured state and OCR asset independently. In particular,
  // do not merge the seven weekday carousel states into one false all-week offer.
  const evidenceParts = renderedStateEvidence.length > 0
    ? deduplicatedStates.states.map((item) => ({
        text: htmlToPlainText(item.html),
        label: item.label,
        selectedWeekday: item.selectedWeekday,
      }))
    : [{ text: textContent, label: 'document_text', selectedWeekday: null }];
  if (pdfOcrText.trim()) evidenceParts.push({ text: pdfOcrText, label: 'pdf_ocr', selectedWeekday: null });
  for (let imageIndex = 0; imageIndex < imageEvidence.length; imageIndex += 1) {
    const item = imageEvidence[imageIndex];
    if (item.ocrText?.trim()) evidenceParts.push({
      text: item.ocrText,
      label: 'image_ocr:' + (item.snapshotPath ?? imageIndex),
      selectedWeekday: null,
    });
  }
  const candidateMap = new Map();
  for (const part of evidenceParts) {
    for (const candidate of interpretPromotionText(part.text, {
      owner: source.owner,
      sourceId: source.id,
      sourceUrl: doc.finalUrl,
      observedAt: doc.checkedAt,
      evidencePart: part.label,
      selectedWeekday: part.selectedWeekday,
    })) {
      candidate.evidence = {
        requestedUrl: doc.requestedUrl,
        finalUrl: doc.finalUrl,
        sha256: doc.sha256,
        snapshotPath: doc.snapshotPath,
        contentType: doc.contentType,
        httpStatus: doc.httpStatus,
        captureQuality: doc.captureQuality,
        evidencePart: part.label,
      };
      const key = [candidate.mechanic, candidate.value, candidate.validFrom,
        candidate.validThrough, candidate.weekdays.join(','), candidate.paymentKeywords.join(','),
        candidate.paymentModes.join(','), candidate.minimumPurchaseArs, candidate.capStatus,
        candidate.capArs, candidate.benefitType, candidate.channel, candidate.stackingPolicy,
        candidate.exclusions.join(','), candidate.sourceExcerpt].join('|');
      if (!candidateMap.has(key)) candidateMap.set(key, candidate);
    }
  }
  doc.interpretedCandidates = [...candidateMap.values()];
  return doc;
}

await mkdir(outputDir, { recursive: true });
const registeredSources = weeklyRefreshPlan();
const requestedSourceIds = (process.env.SOURCE_IDS ?? '').split(',').map((item) => item.trim()).filter(Boolean);
const batchSources = registeredSources.slice(SOURCE_BATCH_INDEX * SOURCE_BATCH_SIZE, (SOURCE_BATCH_INDEX + 1) * SOURCE_BATCH_SIZE);
const sources = requestedSourceIds.length
  ? registeredSources.filter((source) => requestedSourceIds.includes(source.id))
  : batchSources;
if (requestedSourceIds.length && sources.length !== requestedSourceIds.length) {
  const found = new Set(sources.map((source) => source.id));
  const missing = requestedSourceIds.filter((id) => !found.has(id));
  throw new Error('SOURCE_IDS contiene fuentes no registradas: ' + missing.join(', '));
}
const docRenderFailures = [];
const browser = await chromium.launch({ headless: true, args: ['--disable-http2'] });
let results;
try {
results = await mapWithConcurrency(sources, SOURCE_CONCURRENCY, async (source) => {
  const sourceStartedAt = Date.now();
  const queue = [{ url: source.url, depth: 0, label: 'registered_official_source' }];
  const visited = new Set();
  const documents = [];
  const failures = [];
  let imageAssetsCaptured = 0;
  while (queue.length && documents.length + failures.length < MAX_PAGES_PER_SOURCE) {
    if (Date.now() - sourceStartedAt >= SOURCE_TIME_BUDGET_MS) {
      failures.push({ requestedUrl: source.url, depth: null, error: 'source_time_budget_exceeded', timedOut: true });
      break;
    }
    const item = queue.shift();
    if (visited.has(item.url)) continue;
    visited.add(item.url);
    try {
      const remainingImageBudget = Math.max(0, MAX_IMAGES_PER_SOURCE - imageAssetsCaptured);
      const doc = await captureDocument(item.url, source, item.depth, documents.length + failures.length + 1, browser, docRenderFailures, Math.min(MAX_IMAGES_PER_DOCUMENT, remainingImageBudget));
      imageAssetsCaptured += doc.imageEvidence?.length ?? 0;
      documents.push({ ...doc, linkLabel: item.label });
      if (doc.ok && !doc.softErrorPage && item.depth < MAX_DEPTH && !doc.truncated) {
        const currentUrl = normalizedCrawlUrl(doc.finalUrl ?? item.url);
        const prioritizedLinks = selectRelevantOfficialLinks(doc.discoveredLinks, MAX_LINKS_PER_PAGE);
        for (const link of prioritizedLinks) {
          const candidateUrl = normalizedCrawlUrl(link.url);
          if (!candidateUrl || candidateUrl === currentUrl || visited.has(candidateUrl)
            || queue.some((queued) => normalizedCrawlUrl(queued.url) === candidateUrl)) continue;
          if (queue.length + documents.length + failures.length >= MAX_PAGES_PER_SOURCE * 2) break;
          queue.push({ url: link.url, depth: item.depth + 1, label: link.label });
        }
      }
    } catch (error) {
      failures.push({ requestedUrl: item.url, depth: item.depth, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const legalCandidates = documents.filter((doc) => /legal|bases|condiciones|terminos|términos|pdf/i.test(doc.linkLabel + ' ' + doc.finalUrl));
  const interpretedCandidates = documents.flatMap((doc) => doc.interpretedCandidates ?? []);
  const weekdayCaptures = documents.flatMap((doc) => doc.weekdayCapture ?? []);
  const expectedWeekdayNumbers = (source.navigationProfile?.weekdayLabels ?? []).map(weekdayNumberFromLabel).filter(Number.isInteger);
  const capturedWeekdayNumbers = new Set(weekdayCaptures.filter((item) => item.selected).map((item) => item.selectedWeekday).filter(Number.isInteger));
  const weekdayAudit = [
    { label: 'Lunes', day: 1 }, { label: 'Martes', day: 2 }, { label: 'Miércoles', day: 3 },
    { label: 'Jueves', day: 4 }, { label: 'Viernes', day: 5 }, { label: 'Sábado', day: 6 }, { label: 'Domingo', day: 7 },
  ].map(({ label, day }) => {
    const promotionCount = interpretedCandidates.filter((candidate) => candidate.weekdays.includes(day)).length;
    const filterExpected = expectedWeekdayNumbers.includes(day);
    const filterCaptured = capturedWeekdayNumbers.has(day);
    return {
      label, day, filterExpected, filterCaptured, interpretedPromotionCount: promotionCount,
      status: promotionCount > 0 ? 'promotion_candidates_found'
        : filterCaptured ? 'day_view_captured_no_candidate'
          : filterExpected ? 'filter_not_captured' : 'no_day_specific_evidence',
    };
  });
  const capturedTextDocuments = documents.filter((doc) => doc.captureQuality === 'captured_text');
  const incompleteDocuments = documents.filter((doc) => doc.captureQuality !== 'captured_text');
  const hitPageCeiling = documents.length + failures.length >= MAX_PAGES_PER_SOURCE && queue.length > 0;
  const hitDepthCeiling = documents.some((doc) => doc.depth >= MAX_DEPTH
    && selectRelevantOfficialLinks(doc.discoveredLinks, MAX_LINKS_PER_PAGE).length > 0);
  const hitImageCeiling = documents.some((doc) => doc.imageReferencesSkippedByBudget > 0);
  const hitTimeBudget = failures.some((failure) => failure.error === 'source_time_budget_exceeded');
  const partialReasons = [
    ...(hitPageCeiling ? ['page_limit_reached'] : []),
    ...(hitDepthCeiling ? ['depth_limit_reached'] : []),
    ...(hitImageCeiling ? ['image_ocr_budget_reached'] : []),
    ...(hitTimeBudget ? ['source_time_budget_exceeded'] : []),
    ...(failures.length ? ['document_access_or_render_failures'] : []),
    ...(documents.some((doc) => doc.softErrorPage) ? ['source_returned_error_page'] : []),
  ];
  // HTTP 200 error templates are not evidence. Keep them in the artifact, but
  // never count them as successfully captured source content or crawl their links.
  const usableDocuments = documents.filter((doc) => !doc.softErrorPage);
  const hasSoftErrorDocuments = documents.some((doc) => doc.softErrorPage);
  // This status describes only the discovered-link crawl, never source-wide exhaustiveness.
  const captureStatus = usableDocuments.length > 0 && failures.length === 0 && !hitPageCeiling && !hitDepthCeiling && !hitImageCeiling && !hasSoftErrorDocuments
    ? 'crawl_completed_discovered_scope'
    : usableDocuments.length > 0 ? 'partial' : 'failed';
  const sourceResult = {
    ...source, checkedAt: new Date().toISOString(), elapsedMs: Date.now() - sourceStartedAt, pagesVisited: visited.size,
    weekdayAudit,
    weekdayCaptureAttempts: weekdayCaptures,
    discoveryCoverage: 'not_proven', exhaustivenessGuaranteed: false,
    documents, failures, hitPageCeiling, hitDepthCeiling, hitImageCeiling, hitTimeBudget, partialReasons, queuedButNotVisited: queue.length, interpretedCandidates, interpretedCandidateCount: interpretedCandidates.length, capturedTextDocuments: capturedTextDocuments.length,
    incompleteDocuments: incompleteDocuments.map((doc) => ({ url: doc.finalUrl, status: doc.captureQuality, httpStatus: doc.httpStatus, textLength: doc.textLength, softErrorReason: doc.softErrorReason ?? null })),
    softErrorDocuments: documents.filter((doc) => doc.softErrorPage).length,
    rejectedOffDomainLinks: documents.reduce((sum, doc) => sum + doc.rejectedLinkCount, 0),
    legalCandidates: legalCandidates.map(({ finalUrl, requestedUrl, contentType, snapshotPath, sha256, captureQuality }) => ({ finalUrl, requestedUrl, contentType, snapshotPath, sha256, captureQuality })),
    imageAssetsCaptured,
    imageOcrCompleted: documents.reduce((sum, doc) => sum + (doc.imageOcrCompleted ?? 0), 0),
    pdfOcrDocuments: documents.filter((doc) => doc.pdfOcrStatus === 'completed').length,
    captureStatus, reviewStatus: 'pending_structured_legal_review',
    activationPolicy: 'blocked_until_complete_legal_verified',
  };
  await writeFile(`${outputDir}/source-${safeName(source.id)}-result.json`, JSON.stringify(sourceResult, null, 2), 'utf8');
  return sourceResult;
});
} finally {
  await browser.close();
}
const crawlCompletedSources = results.filter((item) => item.captureStatus === 'crawl_completed_discovered_scope').length;
const partialSources = results.filter((item) => item.captureStatus === 'partial').length;
const failedSources = results.filter((item) => item.captureStatus === 'failed').length;
const imageAssetsCaptured = results.reduce((sum, item) => sum + (item.imageAssetsCaptured ?? 0), 0);
const imageOcrCompleted = results.reduce((sum, item) => sum + (item.imageOcrCompleted ?? 0), 0);
const pdfOcrDocuments = results.reduce((sum, item) => sum + (item.pdfOcrDocuments ?? 0), 0);
const report = {
  schemaVersion: 3, generatedAt: new Date().toISOString(), cadence: 'weekly',
  crawlPolicy: { maxDepth: MAX_DEPTH, maxPagesPerSource: MAX_PAGES_PER_SOURCE, sourceTimeBudgetMs: SOURCE_TIME_BUDGET_MS, sourceBatchIndex: SOURCE_BATCH_INDEX, sourceBatchSize: SOURCE_BATCH_SIZE, maxBytesPerDocument: MAX_BYTES_PER_DOCUMENT, sourceConcurrency: SOURCE_CONCURRENCY, maxImagesPerDocument: MAX_IMAGES_PER_DOCUMENT, maxImagesPerSource: MAX_IMAGES_PER_SOURCE, pdfOcrMaxPages: PDF_OCR_MAX_PAGES, javascriptRendering: true, renderFailures: docRenderFailures.length },
  captureStatus: crawlCompletedSources === results.length ? 'crawl_completed_discovered_scope' : 'partial',
  discoveryCoverage: 'not_proven',
  exhaustivenessGuaranteed: false,
  activationPolicy: 'No promotion is calculator-eligible from a source snapshot alone.',
  sourceCount: OFFICIAL_PROMOTION_SOURCES.length, sourceBatchIndex: SOURCE_BATCH_INDEX, sourceBatchSize: SOURCE_BATCH_SIZE, selectedSourceCount: sources.length, selectedSourceIds: sources.map((source) => source.id), crawlCompletedSources, partialSources, failedSources,
  imageAssetsCaptured, imageOcrCompleted, pdfOcrDocuments, renderFailures: docRenderFailures,
  weekdayCoverageBySource: results.map((item) => ({
    owner: item.owner, sourceId: item.id, weekdayAudit: item.weekdayAudit,
  })),
  results,
};
await writeFile(`${outputDir}/weekly-source-report.json`, JSON.stringify(report, null, 2), 'utf8');
const summary = [
  '# Captura semanal de fuentes oficiales',
  '',
  `**Estado de captura:** ${report.captureStatus.toUpperCase()}`,
  `**Recorrido de enlaces descubiertos completado:** ${crawlCompletedSources}/${results.length} · **Parciales:** ${partialSources} · **Fallidas:** ${failedSources}` ,
  '**Cobertura total de cada sitio:** NO DEMOSTRADA (no equivale a haber capturado todo lo publicado).',
  `**Documentos guardados:** ${results.reduce((sum, item) => sum + item.documents.length, 0)} · **Fallos de acceso:** ${results.reduce((sum, item) => sum + item.failures.length, 0)}` ,
  `**Imágenes OCR:** ${imageOcrCompleted}/${imageAssetsCaptured} · **PDF escaneados con OCR parcial:** ${pdfOcrDocuments}` ,
  `**Candidatos interpretados:** ${results.reduce((sum, item) => sum + (item.interpretedCandidateCount ?? 0), 0)} (todos pendientes de verificación legal)`,
  `**Fallos de renderizado JS:** ${docRenderFailures.length} (se conserva la captura HTTP original; detalle en weekly-source-report.json).`,
  `**Motivos de captura parcial:** ${results.reduce((sum, item) => sum + (item.partialReasons?.length ?? 0), 0)} incidencias clasificadas; revisar weekly-source-report.json por fuente.`,
  '',
  '| Fuente | Estado | Documentos | Texto útil | Fallos | Enlaces externos bloqueados |',
  '|---|---:|---:|---:|---:|---:|',
  ...results.map((item) => `| ${item.owner} (${item.id}) | ${item.captureStatus} | ${item.documents.length} | ${item.capturedTextDocuments} | ${item.failures.length} | ${item.partialReasons.join(', ') || '—'} |`),
  '',
  '## Comprobación de lunes a domingo por fuente',
  'P = se interpretaron candidatos para ese día · C = se capturó el filtro del día, sin candidato interpretado · F = el filtro configurado no pudo capturarse · — = no hay evidencia específica del día.',
  '',
  '| Fuente | Lunes | Martes | Miércoles | Jueves | Viernes | Sábado | Domingo |',
  '|---|---|---|---|---|---|---|---|',
  ...results.map((item) => `| ${item.owner} (${item.id}) | ${(item.weekdayAudit ?? []).map((day) => day.status === 'promotion_candidates_found' ? 'P' : day.status === 'day_view_captured_no_candidate' ? 'C' : day.status === 'filter_not_captured' ? 'F' : '—').join(' | ')} |`),
  '',
  'Esta matriz mide evidencia capturada e interpretada; no prueba que el sitio no publique otras promociones. La cobertura total de cada sitio sigue sin estar demostrada.',
  '',
  'Todas las promociones permanecen bloqueadas hasta verificar el texto legal completo y estructurar sus condiciones.',
].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
console.log(JSON.stringify({ generatedAt: report.generatedAt, sourceCount: report.sourceCount, captureStatus: report.captureStatus, crawlCompletedSources, partialSources, failedSources, documentsCaptured: results.reduce((sum, item) => sum + item.documents.length, 0), imageAssetsCaptured, imageOcrCompleted, pdfOcrDocuments, accessFailures: results.reduce((sum, item) => sum + item.failures.length, 0), renderFailureCount: docRenderFailures.length, renderFailures: docRenderFailures, pendingLegalReview: results.length }, null, 2));
// A page-render failure is non-fatal when its original HTTP response was saved.
// The report remains PARTIAL and promotions stay blocked pending legal review.
if (results.every((item) => item.documents.length === 0)) process.exitCode = 1;