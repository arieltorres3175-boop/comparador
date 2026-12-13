import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildCatalogOfferCandidate } from './catalog-offer-parser.js';

const execFileAsync = promisify(execFile);
const SOURCE_URLS = (process.env.CATALOG_SOURCE_URLS || 'https://www.coto.com.ar/catalogos/index.asp,https://www.coto.com.ar/').split(',').map(v => v.trim()).filter(Boolean);
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output/catalogs');
const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
const imageLike = value => /\.(?:jpe?g|png|webp|avif)(?:[?#]|$)/i.test(value || '');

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
  const context = await browser.newContext({
    locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires',
    viewport: { width: 1440, height: 1200 },
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
  });
  const networkAssets = new Map();
  const networkEvidence = [];
  context.on('response', async response => {
    try {
      const headers = response.headers();
      const type = headers['content-type'] || '';
      const url = response.url();
      if (type.startsWith('image/')) networkAssets.set(url, { url, contentType: type, discoveredBy: 'network-response' });
      if (/json|javascript|html/i.test(type) && networkEvidence.length < 150) {
        const body = await response.text().catch(() => '');
        const matches = body.match(/https?:[^"'\\s<>]+|(?:\\/[^"'\\s<>]+\\.(?:jpg|jpeg|png|webp|avif)(?:\\?[^"'\\s<>]*)?)/gi) || [];
        for (const raw of matches) {
          let absolute;
          try { absolute = new URL(raw.replace(/\\\\u0026/g, '&'), url).href; } catch { continue; }
          if (imageLike(absolute)) networkAssets.set(absolute, { url: absolute, contentType: null, discoveredBy: 'network-document' });
        }
        networkEvidence.push({ url, status: response.status(), contentType: type, bytes: body.length });
      }
    } catch {}
  });

  const pageResults = [];
  for (const sourceUrl of SOURCE_URLS) {
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(60000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 400)));
    const response = await page.goto(sourceUrl, { waitUntil: 'domcontentloaded' }).catch(() => null);
    await page.waitForLoadState('networkidle', { timeout: 18000 }).catch(() => {});
    await page.waitForTimeout(3500);
    for (let i = 0; i < 6; i++) {
      await page.evaluate(() => window.scrollBy(0, Math.max(500, window.innerHeight * 0.8))).catch(() => {});
      await page.waitForTimeout(250);
    }
    const discovered = await page.evaluate(() => {
      const abs = value => { try { return new URL(value, location.href).href; } catch { return null; } };
      const urls = [];
      const add = (raw, source, alt = '', contextText = '') => {
        if (!raw) return;
        const url = abs(raw.trim());
        if (url && !url.startsWith('data:')) urls.push({ url, source, alt, contextText: contextText.slice(0, 500) });
      };
      for (const node of document.querySelectorAll('img,picture source')) {
        const raw = node.currentSrc || node.src || node.getAttribute('data-src') || node.getAttribute('data-lazy-src') || node.getAttribute('data-original') || node.getAttribute('srcset')?.split(',').map(x => x.trim().split(/\\s+/)[0]).join(' ');
        add(raw, 'dom-image', node.getAttribute('alt') || node.getAttribute('title') || '', node.parentElement?.innerText || '');
      }
      for (const node of document.querySelectorAll('a[href]')) {
        const href = node.href;
        const txt = (node.innerText || node.title || '').replace(/\\s+/g, ' ').trim();
        if (/catalog|folleto|revista|oferta|promo/i.test(href + ' ' + txt)) add(href, 'catalog-link', txt, node.parentElement?.innerText || '');
      }
      for (const node of document.querySelectorAll('[style*="background"],[data-bg],[data-background]')) {
        const style = node.getAttribute('style') || '';
        const match = style.match(/url\\(['"]?([^'")]+)['"]?\\)/i);
        add(match?.[1] || node.getAttribute('data-bg') || node.getAttribute('data-background'), 'css-background', '', node.parentElement?.innerText || '');
      }
      for (const frame of document.querySelectorAll('iframe[src]')) add(frame.src, 'iframe', '', '');
      return {
        title: document.title, finalUrl: location.href,
        bodyText: (document.body?.innerText || '').slice(0, 15000),
        urls, htmlImageHints: (document.documentElement?.innerHTML || '').match(/[^"'\\s<>]+\\.(?:jpg|jpeg|png|webp|avif)(?:\\?[^"'\\s<>]*)?/gi) || [],
      };
    });
    for (const hint of discovered.htmlImageHints) {
      try {
        const url = new URL(hint.replace(/&amp;/g, '&'), page.url()).href;
        if (imageLike(url)) networkAssets.set(url, { url, contentType: null, discoveredBy: 'html-source' });
      } catch {}
    }
    for (const item of discovered.urls) {
      if (imageLike(item.url)) networkAssets.set(item.url, { ...item, discoveredBy: item.source });
    }
    pageResults.push({
      sourceUrl, status: response?.status() ?? null, title: discovered.title,
      finalUrl: discovered.finalUrl, bodyText: discovered.bodyText,
      discoveredDomUrlCount: discovered.urls.length, pageErrors,
    });
    await page.close();
  }

  await mkdir(path.join(OUTPUT_DIR, 'images'), { recursive: true });
  const captures = [];
  let pageNumber = 0;
  for (const item of [...networkAssets.values()]) {
    try {
      const imageResponse = await context.request.get(item.url, { timeout: 30000 });
      if (!imageResponse.ok()) continue;
      const contentType = imageResponse.headers()['content-type'] || '';
      if (!contentType.startsWith('image/')) continue;
      const bytes = await imageResponse.body();
      if (!bytes.length || bytes.length < 2500) continue;
      const hash = crypto.createHash('sha256').update(bytes).digest('hex');
      const extension = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : contentType.includes('avif') ? 'avif' : 'jpg';
      const fileName = hash + '.' + extension;
      const localPath = path.join(OUTPUT_DIR, 'images', fileName);
      await writeFile(localPath, bytes);
      const ocr = await ocrImage(localPath);
      pageNumber++;
      const candidate = buildCatalogOfferCandidate({
        retailer: 'Coto', catalogId: 'coto-catalog-index', pageNumber,
        imageUrl: item.url, imageSha256: hash, ocrText: ocr.text,
        observedAt: new Date().toISOString(),
      });
      captures.push({
        retailer: 'Coto', catalogId: 'coto-catalog-index', pageNumber,
        imageUrl: item.url, discoveredBy: item.discoveredBy || item.source,
        alt: item.alt || '', nearbyText: item.contextText || '',
        imageSha256: hash, localPath: 'images/' + fileName, bytes: bytes.length,
        contentType, ocrStatus: ocr.status, ocrText: ocr.text,
        offerCandidate: candidate,
      });
    } catch (error) {
      captures.push({ imageUrl: item.url, status: 'download_failed', error: String(error).slice(0, 300) });
    }
  }

  const result = {
    retailer: 'Coto', sourceUrls: SOURCE_URLS, capturedAt: new Date().toISOString(),
    pages: pageResults, networkEvidence,
    discoveredImageUrlCount: networkAssets.size,
    capturedImageCount: captures.filter(item => item.imageSha256).length,
    ocrCompletedCount: captures.filter(item => item.ocrStatus === 'completed').length,
    candidates: captures,
    policy: 'Se conservan imágenes originales y OCR como evidencia. La coincidencia con producto, vigencia, alcance y condiciones se valida antes de aplicar cualquier descuento. Las fuentes oficiales son prioritarias; las fuentes externas sólo pueden utilizarse como descubrimiento y deben quedar identificadas.',
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-catalog-capture.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({
    status: result.capturedImageCount > 0 && result.ocrCompletedCount > 0 ? 'captured_candidate' : 'incomplete',
    pages: pageResults.map(p => ({ url: p.sourceUrl, httpStatus: p.status, finalUrl: p.finalUrl, discoveredDomUrlCount: p.discoveredDomUrlCount })),
    discoveredImageUrlCount: result.discoveredImageUrlCount,
    capturedImageCount: result.capturedImageCount, ocrCompletedCount: result.ocrCompletedCount,
  }, null, 2));
  if (result.capturedImageCount === 0 || result.ocrCompletedCount === 0) process.exitCode = 1;
} finally {
  await browser.close();
}
