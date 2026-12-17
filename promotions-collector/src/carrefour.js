import { chromium } from 'playwright';
import { parsePromotionScheduleText } from './schedule.js';
import { captureCarrefourLegalDocuments, discoverCarrefourLegalLinks } from './legal-document-capture.js';
import { buildInlineLegalDocument, preserveInlineLegalCardEvidence } from './carrefour-inline-legal.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || path.join(ROOT, 'output'));
const START_URL = process.env.CARREFOUR_PROMOTIONS_URL || 'https://www.carrefour.com.ar/promociones';
const MAX_SCROLL_STEPS = Number(process.env.MAX_SCROLL_STEPS || 45);
const MAX_PROMOTION_CANDIDATES = Number(process.env.MAX_PROMOTION_CANDIDATES || 0);
const STABLE_ROUNDS_REQUIRED = 4;
const WAIT_MS = Number(process.env.SCROLL_WAIT_MS || 650);
const ALLOWED_IMAGE_HOSTS = ['carrefour.com.ar', 'vtexassets.com', 'vteximg.com.br'];
const ALLOWED_CARREFOUR_HOSTS = new Set(['carrefour.com.ar', 'www.carrefour.com.ar', 'folletos.carrefour.com.ar']);

export function validateCarrefourPromotionsUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('La URL de promociones debe ser una dirección HTTPS válida de Carrefour Argentina.');
  }
  if (url.protocol !== 'https:' ||
      !ALLOWED_CARREFOUR_HOSTS.has(url.hostname.toLowerCase()) ||
      url.username || url.password) {
    throw new Error('Solo se permite recolectar desde Carrefour Argentina o su subdominio oficial de folletos.');
  }
  return url.toString();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const safeText = (value = '') => value.replace(/\s+/g, ' ').replace(/\s+([).,;:])/g, '$1').trim();

export function parseVisiblePromotionText(rawText = '') {
  const text = safeText(rawText);
  const mechanic = text.match(/\b(\d+)\s*x\s*(\d+)\b/i)?.[0]?.replace(/\s/g, '').toLowerCase() ?? null;
  const secondUnit = /segunda\s+unidad/i.test(text);
  const percentageMatches = [...text.matchAll(/(\d{1,2}(?:[.,]\d+)?)\s*%/g)]
    .map((match) => Number(match[1].replace(',', '.')) / 100)
    .filter((value) => value > 0 && value <= 1);
  const exclusions = [...text.matchAll(/no\s+incluye\s+([^.;]+)/gi)]
    .map((match) => match[1].replace(/[)\]]+$/g, '').trim())
    .filter(Boolean);
  const schedule = parsePromotionScheduleText(text);

  return {
    mechanic,
    secondUnitDiscount: secondUnit,
    explicitPercentages: [...new Set(percentageMatches)],
    exclusions,
    visibleDateText: schedule.visibleDateText,
    schedule,
    rawText: text,
  };
}

async function discoverZoneControls(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const controls = [...document.querySelectorAll('select,input,button,[role="button"],[role="combobox"],[aria-haspopup]')]
      .filter(visible)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        role: element.getAttribute('role'),
        label: (element.innerText || element.getAttribute('aria-label') || element.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 180),
        name: element.getAttribute('name'),
        id: element.id || null,
        options: element.tagName === 'SELECT'
          ? [...element.options].map((option) => option.textContent.trim()).filter(Boolean).slice(0, 300)
          : [],
      }))
      .filter((item) => item.label || item.options.length);
    return controls;
  });
}

async function chooseVisibleZone(page, requestedZone) {
  const controlsBefore = await discoverZoneControls(page);
  if (!requestedZone) return { requested: null, selected: null, status: 'not_requested', controls: controlsBefore };

  const normalizedRequest = requestedZone.trim().toLocaleLowerCase('es-AR');
  const selects = page.locator('select');
  const count = await selects.count();
  for (let index = 0; index < count; index += 1) {
    const select = selects.nth(index);
    const options = await select.locator('option').allTextContents();
    const match = options.find((label) => label.trim().toLocaleLowerCase('es-AR') === normalizedRequest)
      ?? options.find((label) => label.trim().toLocaleLowerCase('es-AR').includes(normalizedRequest));
    if (match) {
      await select.selectOption({ label: match.trim() });
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await sleep(1800);
      return { requested: requestedZone, selected: match.trim(), status: 'selected_native_select', controls: await discoverZoneControls(page) };
    }
  }

  // Some storefronts implement the zone selector as a custom accessible combobox.
  const customControls = page.locator('[role="combobox"],button[aria-haspopup="listbox"],[aria-haspopup="listbox"]');
  const customCount = Math.min(await customControls.count(), 30);
  for (let index = 0; index < customCount; index += 1) {
    const control = customControls.nth(index);
    const label = safeText(await control.innerText().catch(() => '')).toLocaleLowerCase('es-AR');
    const aria = (await control.getAttribute('aria-label').catch(() => '') || '').toLocaleLowerCase('es-AR');
    if (!/zona|localidad|seleccionar/.test(label + ' ' + aria)) continue;
    await control.click({ timeout: 2500 }).catch(() => {});
    await sleep(300);
    const options = page.locator('[role="option"],[role="listbox"] button,li,button');
    const optionCount = Math.min(await options.count(), 400);
    for (let optionIndex = 0; optionIndex < optionCount; optionIndex++) {
      const option = options.nth(optionIndex);
      const optionText = safeText(await option.innerText().catch(() => ''));
      const normalizedOption = optionText.toLocaleLowerCase('es-AR');
      if (!optionText || !(normalizedOption === normalizedRequest || normalizedOption.includes(normalizedRequest))) continue;
      await option.click({ timeout: 2500 }).catch(() => {});
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await sleep(1800);
      const selectedLabel = safeText(await control.innerText().catch(() => ''));
      if (selectedLabel.toLocaleLowerCase('es-AR').includes(normalizedRequest)) {
        return { requested: requestedZone, selected: selectedLabel, status: 'selected_custom_combobox', controls: await discoverZoneControls(page) };
      }
      break;
    }
  }

  const postalCode = String(process.env.CARREFOUR_POSTAL_CODE ?? '').replace(/\D/g, '').slice(0, 8);
  if (postalCode.length >= 4) {
    // Carrefour's regionalizer renders its sign-in overlay without role="dialog".
    // Dismiss that exact overlay before opening the delivery-location flow.
    const loginOverlay = page.locator(
      '.carrefourar-regionalizer-1-x-containerModal .carrefourar-regionalizer-1-x-modalLogin'
    );
    const loginClose = loginOverlay.locator(
      'button.carrefourar-regionalizer-1-x-handlerCloseLoginContent'
    ).first();
    if (await loginOverlay.isVisible().catch(() => false) &&
        await loginClose.isVisible().catch(() => false)) {
      await loginClose.click({ timeout: 4000 }).catch(() => {});
      await loginOverlay.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
      await sleep(350);
    }

    const deliveryTrigger = page.locator(
      'button.carrefourar-regionalizer-1-x-buttonOpenModal'
    ).first();
    const initialTriggerText = safeText(await deliveryTrigger.innerText().catch(() => ''));
    if (await deliveryTrigger.count() && await deliveryTrigger.isVisible().catch(() => false)) {
      await deliveryTrigger.click({ timeout: 5000 }).catch(() => {});
      await sleep(650);
    }

    if (await loginOverlay.isVisible().catch(() => false) &&
        await loginClose.isVisible().catch(() => false)) {
      await loginClose.click({ timeout: 3000 }).catch(() => {});
      await loginOverlay.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => {});
    }

    // Scope all subsequent controls to Carrefour's visible regionalizer modal;
    // this prevents filling the site's unrelated product-search/login inputs.
    const regionalizer = page.locator('.carrefourar-regionalizer-1-x-containerModal:visible').last();
    const deliveryMethod = regionalizer.getByRole('button', {
      name: /env[ií]o a domicilio|entrega a domicilio|delivery/i,
    }).first();
    if (await deliveryMethod.count() && await deliveryMethod.isVisible().catch(() => false)) {
      await deliveryMethod.click({ timeout: 4000 }).catch(() => {});
      await sleep(500);
    }

    const visibleInputs = regionalizer.locator('input:visible');
    const inputCount = Math.min(await visibleInputs.count(), 30);
    let postalInput = null;
    for (let index = 0; index < inputCount; index += 1) {
      const candidate = visibleInputs.nth(index);
      const descriptor = [
        await candidate.getAttribute('placeholder').catch(() => ''),
        await candidate.getAttribute('aria-label').catch(() => ''),
        await candidate.getAttribute('name').catch(() => ''),
        await candidate.getAttribute('id').catch(() => ''),
      ].join(' ').toLocaleLowerCase('es-AR');
      if (/c[oó]digo postal|\bcp\b|ubicaci[oó]n|localidad|direcci[oó]n/.test(descriptor)) {
        postalInput = candidate;
        break;
      }
    }
    if (postalInput) {
      await postalInput.fill(postalCode, { timeout: 4000 }).catch(() => {});
      await sleep(700);
      const suggestion = regionalizer.getByText(
        new RegExp(postalCode + '|villa\\s+santos?\\s+tesei|villa\\s+tesei', 'i')
      ).last();
      if (await suggestion.count() && await suggestion.isVisible().catch(() => false)) {
        await suggestion.click({ timeout: 3000 }).catch(() => {});
        await sleep(500);
      }
      const continueButton = regionalizer.getByRole('button', {
        name: /^(continuar|confirmar|guardar|aplicar)$/i,
      }).first();
      if (await continueButton.count() && await continueButton.isVisible().catch(() => false)) {
        await continueButton.click({ timeout: 4000 }).catch(() => {});
        await page.waitForLoadState('domcontentloaded').catch(() => {});
        await sleep(1800);
      }
      const confirmationText = safeText(await page.locator('body').innerText().catch(() => '')).toLocaleLowerCase('es-AR');
      const triggerText = safeText(await deliveryTrigger.innerText().catch(() => '')).toLocaleLowerCase('es-AR');
      const triggerClass = await deliveryTrigger.getAttribute('class').catch(() => '') || '';
      const rejected = /no est[aá] incluido en nuestra [áa]rea de cobertura|no hay productos disponibles para el c[oó]digo postal|c[oó]digo postal inv[aá]lido/.test(confirmationText);
      const locationVisible = triggerText.includes(postalCode) ||
        /villa\s+santos?\s+tesei|villa\s+tesei/.test(triggerText);
      const selectedState = /hasStoreSelected/.test(triggerClass) ||
        (triggerText !== initialTriggerText.toLocaleLowerCase('es-AR') && locationVisible);
      const modalClosed = !(await page.locator(
        '.carrefourar-regionalizer-1-x-containerModal:visible'
      ).count());
      // A typed value or autocomplete suggestion is not confirmation. Require
      // Carrefour's selected-store state and a visible location label.
      if (!rejected && modalClosed && selectedState && locationVisible) {
        return {
          requested: requestedZone, selected: requestedZone, postalCode,
          status: 'selected_postal_code_confirmed',
          confirmation: triggerText.slice(0, 240),
          controls: await discoverZoneControls(page),
        };
      }
    }
  }

  return { requested: requestedZone, selected: null, status: 'manual_selection_required', controls: await discoverZoneControls(page) };
}

async function expandLegalSections(page) {
  const candidates = page.locator('button,[role="button"],[aria-expanded],a');
  const count = Math.min(await candidates.count(), 250);
  const expanded = [];
  for (let index = 0; index < count; index += 1) {
    const candidate = candidates.nth(index);
    const label = safeText(await candidate.innerText().catch(() => '')).toLocaleLowerCase('es-AR');
    if (!/ver legal|bases y condiciones|términos y condiciones|ver condiciones/.test(label)) continue;
    const href = await candidate.getAttribute('href').catch(() => null);
    const state = await candidate.getAttribute('aria-expanded').catch(() => null);
    if (state !== 'true' && !href) {
      await candidate.click({ timeout: 1800 }).catch(() => {});
      await sleep(120);
    }
    const evidence = await candidate.evaluate((element) => {
      let node = element;
      let best = element.parentElement;
      for (let depth = 0; node && depth < 7; depth += 1, node = node.parentElement) {
        const text = (node.innerText || '').replace(/\s+/g, ' ').trim();
        if (text.length > 0 && text.length < 8000) best = node;
        if (text.length > 8000) break;
      }
      return {
        trigger: (element.innerText || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim(),
        href: element.href || null,
        legalText: (best?.innerText || '').replace(/\s+/g, ' ').trim(),
      };
    }).catch(() => null);
    if (evidence) expanded.push(evidence);
  }
  return expanded;
}

async function scrollUntilStable(page) {
  let previousHeight = 0;
  let stableRounds = 0;
  let steps = 0;
  for (; steps < MAX_SCROLL_STEPS && stableRounds < STABLE_ROUNDS_REQUIRED; steps += 1) {
    const state = await page.evaluate(() => ({ height: document.documentElement.scrollHeight }));
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await sleep(WAIT_MS);
    const nextHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    if (nextHeight <= previousHeight && nextHeight === state.height) stableRounds += 1;
    else stableRounds = 0;
    previousHeight = nextHeight;
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  return { steps, stable: stableRounds >= STABLE_ROUNDS_REQUIRED, finalDocumentHeight: previousHeight };
}

async function collectCards(page) {
  return page.evaluate(() => {
    const records = [];
    const inlineImages = new Set();
    // VTEX offline-promotion cards contain their own expanded legal text.
    const cardBoxes = [...document.querySelectorAll('div[class*="offline-promotions-0-x-cardBox"]')];
    for (const card of cardBoxes) {
      const images = [...card.querySelectorAll('img')];
      for (const item of images) inlineImages.add(item);
      const image = images.find((item) => {
        const width = Number(item.naturalWidth || item.width || item.getAttribute('width') || 0);
        const height = Number(item.naturalHeight || item.height || item.getAttribute('height') || 0);
        return width >= 140 && height >= 60;
      }) || images[0];
      const rawImageUrl = image?.currentSrc || image?.getAttribute('src') || image?.getAttribute('data-src') || image?.src || null;
      const imageUrl = rawImageUrl ? new URL(rawImageUrl, location.href).toString() : null;
      if (!imageUrl || !/^https?:/i.test(imageUrl)) continue;
      // Read the expanded legal body directly; innerText can omit VTEX accordion text.
      const legalNode = card.querySelector('div[class*="legalContent"]');
      const footer = card.querySelector('div[class*="cardFooterContainer"]');
      const legalText = (legalNode?.textContent || footer?.textContent || '')
        .replace(/^\s*Ver\s+legal\s*/i, '').replace(/\s+/g, ' ').trim();
      const cardText = (card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim();
      const title = cardText.split(/Ver\s+legal/i)[0].trim();
      const hasInlineLegal = legalText.length >= 80 &&
        /promoci[oó]n\s+v[aá]lid[ao]|bases\s+y\s+condiciones|t[eé]rminos\s+y\s+condiciones/i.test(legalText);
      records.push({
        imageUrl, imageAlt: image.alt || null,
        imageWidth: image.naturalWidth || image.width || 0,
        imageHeight: image.naturalHeight || image.height || 0,
        visibleText: [title, legalText].filter(Boolean).join(' '),
        linkUrl: image.closest('a')?.href || null, legalUrl: null,
        inlineLegalText: hasInlineLegal ? legalText : null,
        inlineLegalTitle: title || null, inlineLegalCardKey: imageUrl,
        cardClass: 'valtech-carrefourar-offline-promotions-0-x-cardBox',
      });
    }

    const genericRecords = [];
    for (const image of document.querySelectorAll('img')) {
      if (inlineImages.has(image)) continue;
      const width = image.naturalWidth || image.width || 0;
      const height = image.naturalHeight || image.height || 0;
      if (width < 140 || height < 60) continue;
      const aspectRatio = width / height;
      let node = image.closest('article,[role="article"],li') || image.parentElement;
      let best = node;
      for (let depth = 0; node && depth < 7; depth += 1, node = node.parentElement) {
        const text = (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
        const hasLegal = /ver legal|bases y condiciones|términos y condiciones/i.test(text);
        if (text.length > 12 && text.length < 5000) best = node;
        if (hasLegal || /promo|benef|offer|card|banner|accordion/i.test(String(node.className || ''))) break;
      }
      const anchors = [...(best?.querySelectorAll('a') || [])];
      const imageAnchor = image.closest('a') || best?.querySelector('a');
      const legalAnchor = anchors.find((item) => /ver legal|bases y condiciones|términos y condiciones|ver condiciones|legales/i
        .test((item.innerText || item.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()));
      const imageUrl = image.currentSrc || image.src || image.getAttribute('data-src') || null;
      const text = (best?.innerText || best?.textContent || '').replace(/\s+/g, ' ').trim();
      const promotionSignal = /(?:\b\d{1,2}\s*%|\b[234]x[234]\b|descuento|\bdto\b|\boff\b|reintegro|cuotas|sin interés|segunda unidad|hasta el|válid[oa] hasta|envío gratis|gratis|promoción)/i.test(text);
      if (aspectRatio >= 0.86 && aspectRatio <= 1.28 && !promotionSignal) continue;
      if (/lorem ipsum|title web/i.test(text) && !promotionSignal) continue;
      if (!imageUrl || !/^https?:/i.test(imageUrl)) continue;
      genericRecords.push({
        imageUrl, imageAlt: image.alt || null, imageWidth: width, imageHeight: height,
        visibleText: text, linkUrl: imageAnchor?.href || null, legalUrl: legalAnchor?.href || null,
        cardClass: typeof best?.className === 'string' ? best.className : null,
      });
    }
    return [...records, ...genericRecords];
  });
}
function isAllowedImageHost(hostname) {
  return ALLOWED_IMAGE_HOSTS.some((suffix) => hostname === suffix || hostname.endsWith('.' + suffix));
}

async function downloadEvidenceImage(request, imageUrl, destination) {
  try {
    const url = new URL(imageUrl);
    if (url.protocol !== 'https:' || !isAllowedImageHost(url.hostname)) {
      return { saved: false, reason: 'image_host_not_in_public_retailer_allowlist' };
    }
    const response = await request.get(url.toString(), { timeout: 15000 });
    if (!response.ok()) return { saved: false, reason: `http_${response.status()}` };
    const body = await response.body();
    if (body.length > 12 * 1024 * 1024) return { saved: false, reason: 'image_exceeds_12mb_limit' };
    await writeFile(destination, body);
    return { saved: true, bytes: body.length, contentType: response.headers()['content-type'] ?? null };
  } catch (error) {
    return { saved: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

async function runOcr(imagePath) {
  try {
    const { stdout } = await execFileAsync('tesseract', [imagePath, 'stdout', '-l', 'spa+eng', '--psm', '11'], { timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
    return { status: stdout.trim() ? 'completed' : 'empty_result', text: safeText(stdout) };
  } catch (error) {
    return { status: 'unavailable_or_failed', text: '', error: error instanceof Error ? error.message : String(error) };
  }
}

async function traverseCarousels(page) {
  const captured = new Map();
  const legalEvidence = [];
  const visitedStates = new Set();
  let controlsVisited = 0;
  let interactions = 0;

  const captureCurrentState = async () => {
    const legal = await expandLegalSections(page);
    legalEvidence.push(...legal);
    const cards = await collectCards(page);
    for (const card of cards) {
      const key = card.imageUrl + '|' + card.visibleText;
      if (!captured.has(key)) captured.set(key, card);
    }
    const state = cards.map((card) => card.imageUrl + ':' + card.visibleText.slice(0, 240))
      .sort().join('||');
    if (state) visitedStates.add(state);
    return state;
  };

  const belongsToCarousel = (control) => control.evaluate((element) => Boolean(
    element.closest('[aria-roledescription="carousel"], [class*="carousel"], [class*="slider"], [class*="swiper"], [class*="slick"]')
  )).catch(() => false);
  const nextSelector = [
    'button[aria-label*="next" i]', 'button[aria-label*="siguiente" i]',
    'a[aria-label*="next" i]', 'a[aria-label*="siguiente" i]',
    'button[title*="next" i]', '.swiper-button-next', '.slick-next',
    '[data-testid*="carousel-next"]',
  ].join(',');
  const nextControls = page.locator(nextSelector);
  const nextCount = Math.min(await nextControls.count(), 20);

  for (let index = 0; index < nextCount && interactions < 80; index += 1) {
    const control = nextControls.nth(index);
    if (!(await control.isVisible().catch(() => false)) || !(await belongsToCarousel(control))) continue;
    controlsVisited += 1;
    let currentState = await captureCurrentState();
    const localStates = new Set(currentState ? [currentState] : []);
    for (let step = 0; step < 20 && interactions < 80; step += 1) {
      const ariaDisabled = await control.getAttribute('aria-disabled').catch(() => null);
      const disabledAttr = await control.getAttribute('disabled').catch(() => null);
      const className = await control.getAttribute('class').catch(() => '') ?? '';
      if (ariaDisabled === 'true' || disabledAttr !== null || /swiper-button-disabled|slick-disabled/.test(className)) break;
      await control.scrollIntoViewIfNeeded().catch(() => {});
      const clicked = await control.click({ timeout: 1800 }).then(() => true).catch(() => false);
      if (!clicked) break;
      interactions += 1;
      await sleep(250);
      const nextState = await captureCurrentState();
      if (!nextState || nextState === currentState || localStates.has(nextState)) break;
      localStates.add(nextState);
      currentState = nextState;
    }
  }

  const dotSelector = [
    '.swiper-pagination-bullet', '.slick-dots button',
    '[role="tab"][aria-label*="slide" i]', 'button[aria-label*="slide" i]',
  ].join(',');
  const dots = page.locator(dotSelector);
  const dotCount = Math.min(await dots.count(), 40);
  for (let index = 0; index < dotCount && interactions < 100; index += 1) {
    const dot = dots.nth(index);
    if (!(await dot.isVisible().catch(() => false)) || !(await belongsToCarousel(dot))) continue;
    const ariaDisabled = await dot.getAttribute('aria-disabled').catch(() => null);
    if (ariaDisabled === 'true') continue;
    await dot.scrollIntoViewIfNeeded().catch(() => {});
    const clicked = await dot.click({ timeout: 1800 }).then(() => true).catch(() => false);
    if (!clicked) continue;
    interactions += 1;
    await sleep(180);
    await captureCurrentState();
  }

  const uniqueLegal = new Map();
  for (const item of legalEvidence) {
    const key = [item.href, item.trigger, item.legalText].join('|');
    if (!uniqueLegal.has(key)) uniqueLegal.set(key, item);
  }
  return {
    cards: [...captured.values()],
    legalEvidence: [...uniqueLegal.values()],
    controlsVisited,
    interactions,
    slidesCaptured: visitedStates.size,
  };
}

export function summarizePageSchedule(records = [], observedAt = new Date()) {
  const timestamp = (observedAt instanceof Date ? observedAt : new Date(observedAt)).toISOString();
  const today = timestamp.slice(0, 10);
  const schedules = records.map((record) => record?.visibleText?.schedule).filter(Boolean);
  const hasExpiredBanner = schedules.some((item) => item.validThrough && item.validThrough < today);
  // A page can mix dated promotions and banners without a visible expiry.
  // Keep the earliest safe recheck so an undated banner is not left stale
  // until a different, longer promotion expires.
  const candidates = schedules.filter((item) =>
    item.nextCheckAt && (!item.validThrough || item.validThrough >= today));
  const selected = candidates.sort((a, b) => a.nextCheckAt.localeCompare(b.nextCheckAt))[0] ?? null;
  const fallback = parsePromotionScheduleText('', new Date(timestamp));
  return {
    nextCheckAt: selected?.nextCheckAt ?? fallback.nextCheckAt,
    validThrough: selected?.validThrough ?? null,
    checkReason: selected?.nextCheckReason ??
      (hasExpiredBanner ? 'expired_banner_weekly_safety_recheck' : fallback.nextCheckReason),
    recurrences: schedules.flatMap((item) => item.recurrence ?? []),
  };
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index], index);
    }
  }));
  return results;
}

async function collectCarrefourPromotionsPage(options = {}) {
  const outputDir = path.resolve(options.outputDir || OUTPUT_DIR);
  await mkdir(outputDir, { recursive: true });
  const ownsBrowser = !options.browser;
  const browser = options.browser ?? await chromium.launch({ headless: true });
  const ownsContext = !options.context;
  const context = options.context ?? await browser.newContext({ viewport: { width: 1440, height: 1100 }, locale: 'es-AR' });
  const page = await context.newPage();
  const warnings = [];
  try {
    const sourceUrl = validateCarrefourPromotionsUrl(options.url || START_URL);
    const response = await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (!response?.ok()) throw new Error(`Carrefour respondió con estado ${response?.status() ?? 'desconocido'}`);
    // Refuse redirects away from the retailer before collecting page content.
    validateCarrefourPromotionsUrl(page.url());

    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    const zone = await chooseVisibleZone(page, options.zone ?? process.env.CARREFOUR_ZONE);
    if (zone.status === 'manual_selection_required') warnings.push('La zona solicitada no pudo seleccionarse automáticamente; no se atribuyen las promociones a esa zona.');
    if (zone.status === 'not_requested') warnings.push('La página se recolectó sin zona solicitada; no se interpreta como cobertura nacional.');

    const scroll = await scrollUntilStable(page);
    if (!scroll.stable) warnings.push('La página no alcanzó estabilidad antes del límite de desplazamientos.');
    const carousel = await traverseCarousels(page);
    const legalEvidence = [...carousel.legalEvidence, ...await expandLegalSections(page)];
    await sleep(300);
    const cards = [...carousel.cards, ...await collectCards(page)];
    const unique = new Map();
    for (const card of cards) {
      const key = card.imageUrl;
      if (!unique.has(key)) unique.set(key, card);
      else if (card.visibleText && !unique.get(key).visibleText.includes(card.visibleText)) {
        unique.get(key).visibleText = [unique.get(key).visibleText, card.visibleText].filter(Boolean).join(' | ');
      }
    }

    const timestamp = new Date().toISOString();
    const evidenceDir = path.join(outputDir, 'evidence');
    await mkdir(evidenceDir, { recursive: true });
    const candidateCards = [...unique.values()];
    const cardsToProcess = MAX_PROMOTION_CANDIDATES > 0
      ? candidateCards.slice(0, MAX_PROMOTION_CANDIDATES)
      : candidateCards;
    let records = await mapWithConcurrency(cardsToProcess, 5, async (card, position) => {
      const index = position + 1;
      const parsed = parseVisiblePromotionText(card.visibleText);
      const extension = new URL(card.imageUrl).pathname.match(/\.(png|jpe?g|webp)(?:$|\?)/i)?.[1] ?? 'img';
      const imageFile = `carrefour-${String(index).padStart(3, '0')}.${extension}`;
      const imagePath = path.join(evidenceDir, imageFile);
      const imageEvidence = await downloadEvidenceImage(page.request, card.imageUrl, imagePath);
      const ocr = imageEvidence.saved ? await runOcr(imagePath) : { status: 'not_run', text: '' };
      const combinedText = [parsed.rawText, ocr.text].filter(Boolean).join(' ').trim();
      const extracted = parseVisiblePromotionText(combinedText);
      return {
        id: `carrefour-${index}`,
        retailer: 'Carrefour',
        sourcePage: sourceUrl,
        observedAt: timestamp,
        locationContext: zone,
        visibleText: extracted,
        htmlText: parsed.rawText,
        // Preserve the card-local legal payload through OCR/enrichment so it can
        // be associated with this exact promotion after link discovery.
        inlineLegalText: card.inlineLegalText || null,
        inlineLegalTitle: card.inlineLegalTitle || null,
        inlineLegalCardKey: card.inlineLegalCardKey || null,
        ocrText: ocr.text || null,
        image: {
          url: card.imageUrl,
          alt: card.imageAlt,
          localEvidenceFile: imageEvidence.saved ? `evidence/${imageFile}` : null,
          download: imageEvidence,
          dimensions: { width: card.imageWidth, height: card.imageHeight },
        },
        legalUrl: card.legalUrl,
        verificationStatus: 'pending_review',
        extractionStatus: parsed.rawText && ocr.status === 'completed' ? 'html_and_ocr' : parsed.rawText ? 'html_text_extracted' : ocr.status === 'completed' ? 'ocr_text_extracted' : 'image_ocr_pending',
        ocrStatus: ocr.status,
        warnings: !combinedText ? ['No se pudo extraer texto del banner; requiere revisión manual.'] : [],
      };
    });
    records = records.map((promotion, index) => preserveInlineLegalCardEvidence(promotion, cardsToProcess[index]));

    const legalDiscovery = await discoverCarrefourLegalLinks({ browser, promotions: records });
    records = legalDiscovery.promotions;
    const legalCapture = await captureCarrefourLegalDocuments({ browser, request: page.request, promotions: records, outputDir });
    records = legalCapture.promotions;
    const inlineDocuments = records.flatMap((promotion) => {
      const document = buildInlineLegalDocument({
        id: promotion.id + '-inline-legal', promotionId: promotion.id,
        legalText: promotion.inlineLegalText, cardTitle: promotion.inlineLegalTitle,
        sourceUrl, artifact: 'carrefour-page.html', capturedAt: timestamp,
      });
      return document ? [document] : [];
    });
    const inlineByPromotion = new Map(inlineDocuments.map((document) => [document.promotionId, document]));
    records = records.map((promotion) => {
      const document = inlineByPromotion.get(promotion.id);
      if (!document) return promotion;
      return {
        ...promotion,
        legalDocument: {
          id: document.id, status: document.status, requestedUrl: null, finalUrl: null,
          fullText: document.fullText, pageCount: 1, artifact: document.artifact,
          capturedAt: document.capturedAt, warnings: [], interpretation: document.interpretation,
        },
        legalInterpretationStatus: document.interpretationStatus,
      };
    });
    legalCapture.documents.push(...inlineDocuments);
    await writeFile(path.join(outputDir, 'legal-documents', 'manifest.json'), JSON.stringify(legalCapture.documents, null, 2));

    const report = {
      schemaVersion: 3,
      retailer: 'Carrefour',
      sectionKey: options.sectionKey ?? 'promociones',
      sourceUrl,
      collectedAt: timestamp,
      pageTitle: await page.title(),
      locationContext: zone,
      requestedZone: options.zone ?? process.env.CARREFOUR_ZONE ?? null,
      collectionStatus: 'completed',
      scroll,
      legalEvidence,
      legalLinkDiscoveries: legalDiscovery.discoveries,
      legalDocuments: legalCapture.documents,
      legalCaptureSummary: {
        total: legalCapture.documents.length,
        captured: legalCapture.documents.filter((item) => ['captured_text', 'captured_inline_text'].includes(item.status)).length,
        pending: legalCapture.documents.filter((item) => !['captured_text', 'captured_inline_text'].includes(item.status)).length,
        inlineCardAssociations: records.filter((item) => item.legalDocument?.status === 'captured_inline_text').length,
        inlineCardLegalMissing: records.filter((item) => item.inlineLegalCardKey && item.legalDocument?.status !== 'captured_inline_text').length,
      },
      carouselTraversal: {
        controlsVisited: carousel.controlsVisited,
        interactions: carousel.interactions,
        slidesCaptured: carousel.slidesCaptured,
      },
      zoneControlsDiscovered: zone.controls,
      detectedImageCount: cards.length,
      candidateLimit: MAX_PROMOTION_CANDIDATES > 0 ? MAX_PROMOTION_CANDIDATES : null,
      uniquePromotionCandidates: records.length,
      pageSchedule: summarizePageSchedule(records, timestamp),
      warnings,
      promotions: records,
    };

    await page.screenshot({ path: path.join(outputDir, 'carrefour-full-page.png'), fullPage: true, animations: 'disabled' }).catch(() => {});
    await writeFile(path.join(outputDir, 'carrefour-promotions.json'), JSON.stringify(report, null, 2));
    await writeFile(path.join(outputDir, 'carrefour-page.html'), await page.content());
    return report;
  } finally {
    await page.close().catch(() => {});
    if (ownsContext) await context.close().catch(() => {});
    if (ownsBrowser) await browser.close().catch(() => {});
  }
}

export function defaultCarrefourSections() {
  return [
    { section_key: 'inicio', url: 'https://www.carrefour.com.ar/' },
    { section_key: 'promociones', url: 'https://www.carrefour.com.ar/promociones' },
    { section_key: 'ofertas', url: 'https://www.carrefour.com.ar/ofertas/' },
    { section_key: 'folletos', url: 'https://www.carrefour.com.ar/folletos-new' },
    { section_key: 'folletos_archivo', url: 'https://folletos.carrefour.com.ar/' },
    { section_key: 'descuentos_online', url: 'https://www.carrefour.com.ar/exclusivos-online/' },
  ];
}

export async function collectCarrefourPromotions(options = {}) {
  const outputDir = path.resolve(options.outputDir || OUTPUT_DIR);
  await mkdir(outputDir, { recursive: true });
  const requestedSections = Array.isArray(options.sections) && options.sections.length
    ? options.sections
    : [{ section_key: options.sectionKey ?? 'promociones', url: options.url || START_URL, zone: options.zone }];
  const reports = [];
  // Reuse one browser context for every Carrefour section. VTEX stores delivery
  // location in cookies/local storage; isolated browsers silently lose the
  // selected postal code between sections.
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, locale: 'es-AR' });
  for (const section of requestedSections) {
    const sectionKey = String(section.section_key ?? section.sectionKey ?? '').trim();
    if (!/^[a-z0-9_-]{1,80}$/.test(sectionKey)) throw new Error('Cada sección requiere section_key válido.');
    const requestedZone = section.zone ?? options.zone ?? null;
    let url = null;
    try {
      url = validateCarrefourPromotionsUrl(section.url);
      const report = await collectCarrefourPromotionsPage({
        ...options,
        browser,
        context,
        url,
        sectionKey,
        zone: requestedZone,
        outputDir: path.join(
          outputDir,
          sectionKey + '-' + String(requestedZone ?? 'sin-zona')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60),
        ),
      });
      reports.push(report);
    } catch (error) {
      const fallback = parsePromotionScheduleText('', new Date());
      reports.push({
        schemaVersion: 3,
        retailer: 'Carrefour',
        sectionKey,
        sourceUrl: url,
        collectedAt: new Date().toISOString(),
        requestedZone,
        collectionStatus: 'failed',
        locationContext: { status: 'collection_failed', selected: null, requested: requestedZone, controls: [] },
        detectedImageCount: 0,
        uniquePromotionCandidates: 0,
        legalEvidence: [],
        carouselTraversal: { controlsVisited: 0, interactions: 0, slidesCaptured: 0 },
        pageSchedule: {
          nextCheckAt: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
          validThrough: null,
          checkReason: 'collection_failed_retry',
          recurrences: [],
        },
        warnings: [error instanceof Error ? error.message : String(error)],
        promotions: [],
      });
    }
  }

  await context.close().catch(() => {});
  await browser.close().catch(() => {});

  const promotions = reports.flatMap((section) => section.promotions.map((item) => ({
    ...item,
    sectionKey: section.sectionKey,
    sourcePage: section.sourceUrl,
  })));
  const schedules = reports.map((section) => section.pageSchedule).filter(Boolean);
  const report = {
    schemaVersion: 3,
    retailer: 'Carrefour',
    collectedAt: new Date().toISOString(),
    sourceUrl: reports[0]?.sourceUrl ?? null,
    sourceUrls: reports.map((section) => section.sourceUrl),
    sections: reports,
    promotions,
    uniquePromotionCandidates: promotions.length,
    detectedImageCount: reports.reduce((sum, section) => sum + section.detectedImageCount, 0),
    locationContext: reports[0]?.locationContext ?? null,
    legalEvidence: reports.flatMap((section) => section.legalEvidence),
    legalLinkDiscoveries: reports.flatMap((section) => section.legalLinkDiscoveries ?? []),
    legalDocuments: reports.flatMap((section) => section.legalDocuments ?? []),
    legalCaptureSummary: {
      total: reports.reduce((sum, section) => sum + (section.legalCaptureSummary?.total ?? 0), 0),
      captured: reports.reduce((sum, section) => sum + (section.legalCaptureSummary?.captured ?? 0), 0),
      pending: reports.reduce((sum, section) => sum + (section.legalCaptureSummary?.pending ?? 0), 0),
    },
    warnings: reports.flatMap((section) => section.warnings),
    failedSections: reports.filter((section) => section.collectionStatus === 'failed').map((section) => section.sectionKey),
    pageSchedule: schedules.length ? {
      nextCheckAt: schedules.map((item) => item.nextCheckAt).sort()[0],
      checkReason: 'per_section_schedule',
    } : null,
  };
  await writeFile(path.join(outputDir, 'carrefour-promotions.json'), JSON.stringify(report, null, 2));
  return report;
}


if (import.meta.url === `file://${process.argv[1]}`) {
  const sections = process.env.CARREFOUR_SECTIONS_BASE64
    ? JSON.parse(Buffer.from(process.env.CARREFOUR_SECTIONS_BASE64, 'base64').toString('utf8'))
    : null;
  collectCarrefourPromotions({
    zone: process.env.CARREFOUR_ZONE,
    url: process.env.CARREFOUR_PROMOTIONS_URL,
    sections,
  })
    .then((report) => {
      console.log(JSON.stringify({
        retailer: report.retailer,
        uniquePromotionCandidates: report.uniquePromotionCandidates,
        detectedImageCount: report.detectedImageCount,
        locationContext: report.locationContext,
        legalEvidenceBlocks: report.legalEvidence.length,
        sections: report.sections.map((section) => ({ sectionKey: section.sectionKey, status: section.collectionStatus, candidates: section.uniquePromotionCandidates, carouselSlides: section.carouselTraversal?.slidesCaptured ?? 0 })),
        warnings: report.warnings,
        output: OUTPUT_DIR,
      }, null, 2));
      if (report.sections.every((section) => section.collectionStatus === 'failed')) process.exitCode = 1;
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
