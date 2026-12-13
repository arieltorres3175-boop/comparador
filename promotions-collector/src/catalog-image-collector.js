import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import crypto from 'node:crypto';

const execFileAsync = promisify(execFile);
const SOURCE_URL = process.env.CATALOG_SOURCE_URL || 'https://www.coto.com.ar/catalogos/index.asp';
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output/catalogs');
const normalize = value => String(value || '').replace(/\\s+/g, ' ').trim();

export function inferCatalogSignals(text) {
  const value = normalize(text);
  const percent = [...value.matchAll(/(\\d{1,3})\\s*%\\s*(?:DE\\s*)?(?:DESCUENTO|OFF|DTO)?/gi)]
    .map(match => Number(match[1])).filter(number => number > 0 && number <= 100);
  const prices = [...value.matchAll(/(?:\\$\\s*)?(\\d{1,3}(?:[.\\s]\\d{3})*(?:,\\d{2})?)/g)]
    .map(match => match[1]).filter(Boolean);
  const brands = [...new Set((value.match(/\\b(?:LA SEREN[IÍ]SIMA|SANCOR|SER|ARMON[IÍ]A|DANONE|YOGUR[IÍ]SIMO|ILOLAY|TREGAR|MILKA|COCA[- ]COLA|QUILMES)\\b/gi) || [])
    .map(item => item.toLocaleUpperCase('es-AR'))];
  const normalized = value.toLocaleLowerCase('es-AR');
  const quantityMechanics = [...normalized.matchAll(/\\b(2\\s*x\\s*1|3\\s*x\\s*2|segunda unidad|segunda al|llevando\\s+\\d+)\\b/gi)]
    .map(match => match[0]);
  return { discountPercentCandidates: [...new Set(percent)], priceCandidates: [...new Set(prices)], brandCandidates: brands, quantityMechanicCandidates: [...new Set(quantityMechanics)] };
}

export function buildCatalogOfferCandidate({ retailer, catalogId, pageNumber, imageUrl, imageSha256, ocrText, observedAt }) {
  const signals = inferCatalogSignals(ocrText);
  return {
    schemaVersion: 1,
    retailer,
    sourceType: 'catalog_image',
    sourceCatalogId: catalogId,
    sourcePage: pageNumber,
    sourceImageUrl: imageUrl,
    sourceImageSha256: imageSha256,
    observedAt,
    rawOcrText: normalize(ocrText),
    ...signals,
    productMatchStatus: 'needs_product_resolution',
    legalStatus: 'needs_legal_validation',
    calculatorEligible: false,
  };
}

async function ocrImage(filePath) {
  try {
    const { stdout } = await execFileAsync('tesseract', [filePath, 'stdout', '-l', 'spa+eng', '--psm', '11'], { maxBuffer: 20 * 1024 * 1024 });
    return { status: 'completed', text: stdout };
  } catch (error) {
    return { status: 'unavailable_or_failed', text: '', error: String(error.stderr || error.message).slice(0, 500) };
  }
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires', viewport: { width: 1440, height: 1200 } });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(60000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error).slice(0, 400)));
  const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(5000);
  // Scroll progressively so lazy-loaded catalog covers become available.
  for (let i = 0; i < 8; i++) {
    await page.evaluate(() => window.scrollBy(0, Math.max(500, window.innerHeight * 0.8)));
    await page.waitForTimeout(350);
  }
  const discovered = await page.evaluate(() => {
    const abs = value => { try { return new URL(value, location.href).href; } catch { return null; } };
    const candidates = Array.from(document.querySelectorAll('img, picture source, a[href]')).map((node, index) => {
      const isImage = node.tagName.toLowerCase() !== 'a';
      const raw = isImage ? (node.currentSrc || node.src || node.getAttribute('data-src') || node.getAttribute('data-lazy-src') || node.getAttribute('srcset')?.split(',')[0]?.trim().split(' ')[0]) : node.getAttribute('href');
      const url = abs(raw);
      const alt = (node.getAttribute('alt') || node.getAttribute('title') || '').trim();
      const parentText = (node.parentElement?.innerText || node.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 700);
      if (!url || !/\\.(?:jpe?g|png|webp)(?:[?#]|$)/i.test(url)) return null;
      if (!isImage && !/catalog|folleto|revista|oferta|promo/i.test(url + ' ' + alt + ' ' + parentText)) return null;
      return { url, alt, parentText, tag: node.tagName.toLowerCase(), index };
    }).filter(Boolean);
    const unique = new Map();
    for (const item of candidates) if (!unique.has(item.url)) unique.set(item.url, item);
    return { title: document.title, finalUrl: location.href, bodyText: (document.body?.innerText || '').slice(0, 10000), candidates: [...unique.values()] };
  });

  await mkdir(path.join(OUTPUT_DIR, 'images'), { recursive: true });
  const captures = [];
  let pageNumber = 0;
  for (const item of discovered.candidates) {
    try {
      const imageResponse = await context.request.get(item.url, { timeout: 30000 });
      if (!imageResponse.ok()) continue;
      const contentType = imageResponse.headers()['content-type'] || '';
      if (!contentType.startsWith('image/')) continue;
      const bytes = await imageResponse.body();
      if (!bytes.length || bytes.length < 5000) continue;
      const hash = crypto.createHash('sha256').update(bytes).digest('hex');
      const extension = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
      const fileName = hash + '.' + extension;
      const localPath = path.join(OUTPUT_DIR, 'images', fileName);
      await writeFile(localPath, bytes);
      const ocr = await ocrImage(localPath);
      pageNumber++;
      captures.push({
        retailer: 'Coto', catalogId: 'coto-catalog-index',
        pageNumber, imageUrl: item.url, alt: item.alt, nearbyText: item.parentText,
        imageSha256: hash, localPath: 'images/' + fileName, bytes: bytes.length,
        contentType, ocrStatus: ocr.status, ocrText: ocr.text,
        offerCandidate: buildCatalogOfferCandidate({
          retailer: 'Coto', catalogId: 'coto-catalog-index', pageNumber,
          imageUrl: item.url, imageSha256: hash, ocrText: ocr.text, observedAt: new Date().toISOString(),
        }),
      });
    } catch (error) {
      captures.push({ imageUrl: item.url, status: 'download_failed', error: String(error).slice(0, 300) });
    }
  }

  const result = {
    retailer: 'Coto', sourceUrl: SOURCE_URL, capturedAt: new Date().toISOString(),
    httpStatus: response?.status() ?? null, finalUrl: discovered.finalUrl, pageTitle: discovered.title,
    indexText: discovered.bodyText, discoveredImageCount: discovered.candidates.length,
    capturedImageCount: captures.filter(item => item.imageSha256).length,
    ocrCompletedCount: captures.filter(item => item.ocrStatus === 'completed').length,
    candidates: captures, pageErrors,
    policy: 'Las imágenes y OCR son evidencia de origen. Ninguna oferta se aplica al precio sin identificar producto/presentación, validar vigencia y revisar condiciones legales. Los candidatos ambiguos permanecen pendientes.',
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-catalog-capture.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({
    status: result.capturedImageCount > 0 && result.ocrCompletedCount > 0 ? 'captured_candidate' : 'incomplete',
    httpStatus: result.httpStatus, discoveredImageCount: result.discoveredImageCount,
    capturedImageCount: result.capturedImageCount, ocrCompletedCount: result.ocrCompletedCount,
    pageErrors,
  }, null, 2));
  if (result.capturedImageCount === 0 || result.ocrCompletedCount === 0) process.exitCode = 1;
  await page.close();
} finally {
  await browser.close();
}
