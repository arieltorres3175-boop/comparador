import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || path.join(ROOT, 'output'));
const START_URL = process.env.CARREFOUR_PROMOTIONS_URL || 'https://www.carrefour.com.ar/promociones';
const MAX_SCROLL_STEPS = Number(process.env.MAX_SCROLL_STEPS || 60);
const STABLE_ROUNDS_REQUIRED = 3;
const WAIT_MS = Number(process.env.SCROLL_WAIT_MS || 900);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseVisiblePromotionText(rawText = '') {
  const text = rawText.replace(/\s+/g, ' ').trim();
  const mechanic = text.match(/\b(\d+)\s*x\s*(\d+)\b/i)?.[0]?.replace(/\s/g, '').toLowerCase() ?? null;
  const secondUnit = /segunda\s+unidad/i.test(text);
  const percentageMatches = [...text.matchAll(/(\d{1,2}(?:[.,]\d+)?)\s*%/g)]
    .map((match) => Number(match[1].replace(',', '.')) / 100)
    .filter((value) => value > 0 && value <= 1);
  const exclusions = [...text.matchAll(/no\s+incluye\s+([^.;]+)/gi)]
    .map((match) => match[1].trim());
  const dateRange = text.match(/(?:del\s+)?\d{1,2}\s+de\s+[a-záéíóú]+\s+(?:al|hasta\s+el)\s+\d{1,2}\s+de\s+[a-záéíóú]+(?:\s+de\s+\d{4})?/i);

  return {
    mechanic,
    secondUnitDiscount: secondUnit,
    explicitPercentages: [...new Set(percentageMatches)],
    exclusions,
    visibleDateText: dateRange?.[0] ?? null,
    rawText: text,
  };
}

async function chooseVisibleZone(page, requestedZone) {
  if (!requestedZone) return { requested: null, selected: null, status: 'not_requested' };

  const selects = page.locator('select');
  const count = await selects.count();
  for (let index = 0; index < count; index += 1) {
    const select = selects.nth(index);
    const options = await select.locator('option').allTextContents();
    const match = options.find((label) => label.trim().toLocaleLowerCase('es-AR') === requestedZone.trim().toLocaleLowerCase('es-AR'))
      ?? options.find((label) => label.trim().toLocaleLowerCase('es-AR').includes(requestedZone.trim().toLocaleLowerCase('es-AR')));
    if (match) {
      await select.selectOption({ label: match.trim() });
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await sleep(1200);
      return { requested: requestedZone, selected: match.trim(), status: 'selected_native_select' };
    }
  }

  // Custom dropdowns are intentionally not guessed or clicked blindly.
  return { requested: requestedZone, selected: null, status: 'manual_selection_required' };
}

async function expandLegalSections(page) {
  const candidates = page.locator('button,[role="button"],[aria-expanded]');
  const count = Math.min(await candidates.count(), 150);
  let expanded = 0;
  for (let index = 0; index < count; index += 1) {
    const candidate = candidates.nth(index);
    const label = (await candidate.innerText().catch(() => '')).trim().toLocaleLowerCase('es-AR');
    if (!label.includes('ver legal')) continue;
    const state = await candidate.getAttribute('aria-expanded');
    if (state === 'true') continue;
    await candidate.click({ timeout: 1500 }).then(() => { expanded += 1; }).catch(() => {});
    await sleep(100);
  }
  return expanded;
}

async function scrollUntilStable(page) {
  let previousHeight = 0;
  let stableRounds = 0;
  let steps = 0;
  for (; steps < MAX_SCROLL_STEPS && stableRounds < STABLE_ROUNDS_REQUIRED; steps += 1) {
    const state = await page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      y: window.scrollY,
    }));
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
  return page.locator('img').evaluateAll((images) => {
    const records = [];
    for (const image of images) {
      const width = image.naturalWidth || image.width || 0;
      const height = image.naturalHeight || image.height || 0;
      if (width < 160 || height < 70) continue;

      let node = image.parentElement;
      let best = node;
      for (let depth = 0; node && depth < 8; depth += 1, node = node.parentElement) {
        const text = (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
        if (text.length > 20 && text.length < 3000) {
          best = node;
          if (/promo|benef|offer|card|banner|accordion/i.test(String(node.className || ''))) break;
        }
      }

      const anchor = image.closest('a') || best?.querySelector('a');
      const imageUrl = image.currentSrc || image.src || image.getAttribute('data-src') || null;
      const text = (best?.innerText || best?.textContent || '').replace(/\s+/g, ' ').trim();
      if (!imageUrl) continue;
      records.push({
        imageUrl,
        imageAlt: image.alt || null,
        imageWidth: width,
        imageHeight: height,
        visibleText: text,
        linkUrl: anchor?.href || null,
        cardClass: typeof best?.className === 'string' ? best.className : null,
      });
    }
    return records;
  });
}

async function downloadEvidenceImage(request, imageUrl, destination) {
  try {
    const url = new URL(imageUrl);
    if (!['carrefour.com.ar', 'www.carrefour.com.ar'].includes(url.hostname)) {
      return { saved: false, reason: 'external_image_host_not_downloaded' };
    }
    const response = await request.get(url.toString(), { timeout: 12000 });
    if (!response.ok()) return { saved: false, reason: `http_${response.status()}` };
    const body = await response.body();
    await writeFile(destination, body);
    return { saved: true, bytes: body.length };
  } catch (error) {
    return { saved: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

export async function collectCarrefourPromotions(options = {}) {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'es-AR' });
  const warnings = [];
  try {
    const response = await page.goto(options.url || START_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (!response?.ok()) throw new Error(`Carrefour respondió con estado ${response?.status() ?? 'desconocido'}`);

    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    const zone = await chooseVisibleZone(page, options.zone ?? process.env.CARREFOUR_ZONE);
    if (zone.status === 'manual_selection_required') {
      warnings.push('La zona solicitada no pudo seleccionarse automáticamente; la captura corresponde a la zona que dejó seleccionada el sitio.');
    }

    const scroll = await scrollUntilStable(page);
    if (!scroll.stable) warnings.push('La página no alcanzó estabilidad antes del límite de desplazamientos; revisar si quedaron banners sin cargar.');

    const legalSectionsExpanded = await expandLegalSections(page);
    await sleep(500);
    const cards = await collectCards(page);
    const unique = new Map();
    for (const card of cards) {
      const key = card.imageUrl;
      if (!unique.has(key)) unique.set(key, card);
      else if (card.visibleText.length > unique.get(key).visibleText.length) unique.set(key, card);
    }

    const timestamp = new Date().toISOString();
    const evidenceDir = path.join(OUTPUT_DIR, 'evidence');
    await mkdir(evidenceDir, { recursive: true });
    const records = [];
    let index = 0;
    for (const card of unique.values()) {
      index += 1;
      const parsed = parseVisiblePromotionText(card.visibleText);
      const extension = new URL(card.imageUrl).pathname.match(/\.(png|jpe?g|webp)(?:$|\?)/i)?.[1] ?? 'img';
      const imageFile = `carrefour-${String(index).padStart(3, '0')}.${extension}`;
      const imageEvidence = await downloadEvidenceImage(page.request, card.imageUrl, path.join(evidenceDir, imageFile));
      records.push({
        id: `carrefour-${index}`,
        retailer: 'Carrefour',
        sourcePage: options.url || START_URL,
        observedAt: timestamp,
        locationContext: zone,
        visibleText: parsed,
        image: {
          url: card.imageUrl,
          alt: card.imageAlt,
          localEvidenceFile: imageEvidence.saved ? `evidence/${imageFile}` : null,
          download: imageEvidence,
          dimensions: { width: card.imageWidth, height: card.imageHeight },
        },
        legalUrl: card.linkUrl,
        verificationStatus: 'pending_review',
        extractionStatus: parsed.rawText ? 'html_text_extracted' : 'image_ocr_required',
        ocrStatus: 'not_run',
        warnings: parsed.rawText ? [] : ['El banner no expone texto HTML; requiere OCR y verificación humana.'],
      });
    }

    const report = {
      schemaVersion: 1,
      retailer: 'Carrefour',
      sourceUrl: options.url || START_URL,
      collectedAt: timestamp,
      pageTitle: await page.title(),
      locationContext: zone,
      scroll,
      legalSectionsExpanded,
      detectedImageCount: cards.length,
      uniquePromotionCandidates: records.length,
      warnings,
      promotions: records,
    };

    await page.screenshot({ path: path.join(OUTPUT_DIR, 'carrefour-full-page.png'), fullPage: true, animations: 'disabled' }).catch(() => {});
    await writeFile(path.join(OUTPUT_DIR, 'carrefour-promotions.json'), JSON.stringify(report, null, 2));
    await writeFile(path.join(OUTPUT_DIR, 'carrefour-page.html'), await page.content());
    return report;
  } finally {
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  collectCarrefourPromotions({ zone: process.env.CARREFOUR_ZONE })
    .then((report) => {
      console.log(JSON.stringify({
        retailer: report.retailer,
        uniquePromotionCandidates: report.uniquePromotionCandidates,
        detectedImageCount: report.detectedImageCount,
        locationContext: report.locationContext,
        warnings: report.warnings,
        output: OUTPUT_DIR,
      }, null, 2));
      if (report.uniquePromotionCandidates === 0) process.exitCode = 2;
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
