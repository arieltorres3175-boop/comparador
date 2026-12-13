import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = 'https://www.coto.com.ar';
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const ROUTES = ['/legales/', '/legales/index.html'];
const normalizeText = value => String(value || '').replace(/\\s+/g, ' ').trim();

async function inspectDocument(frame) {
  return frame.evaluate(() => {
    const body = document.body;
    const text = body?.innerText || '';
    const html = body?.innerHTML || '';
    const selectors = [
      '.atg_store_company_content', '[class*="legal"]', '[class*="Legal"]',
      '[class*="termino"]', '[class*="Termino"]', 'article', 'section'
    ];
    const containers = [];
    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        const nodeText = (node.innerText || '').trim();
        if (nodeText.length >= 120 && nodeText.length <= 30000) {
          containers.push({ selector, text: nodeText, html: node.outerHTML });
        }
      }
    }

    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,[class*="title"],[class*="titulo"],strong,b'))
      .map(node => {
        const title = (node.innerText || '').replace(/\\s+/g, ' ').trim();
        if (!title || title.length > 220) return null;
        const upper = title === title.toLocaleUpperCase('es-AR');
        const relevant = /banco|mercado pago|modo|descuento|promoci[oó]n|tarjeta|comunidad|productos excluidos|personal pay|super app/i.test(title);
        if (!upper && !relevant) return null;
        let parent = node;
        for (let depth = 0; depth < 5 && parent.parentElement; depth++) {
          const candidate = parent.innerText || '';
          if (candidate.trim().length >= title.length + 80 && candidate.trim().length <= 30000) break;
          parent = parent.parentElement;
        }
        return { title, text: (parent.innerText || '').trim(), html: parent.outerHTML };
      }).filter(Boolean);

    const uniqueHeadings = [];
    const seen = new Set();
    for (const item of headings) {
      const key = item.title + '|' + item.text.slice(0, 180);
      if (!seen.has(key)) { seen.add(key); uniqueHeadings.push(item); }
    }
    return { text, html, containers, headings: uniqueHeadings, title: document.title, url: location.href };
  });
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    viewport: { width: 1365, height: 900 },
  });
  const pageErrors = [];
  const candidates = [];
  const warmup = {};
  for (const route of ROUTES) {
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(60000);
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 500)));
    try {
      const response = await page.goto(BASE_URL + route, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => {
        const text = document.body?.innerText || '';
        return text.length > 1000 || /Cargando promociones/i.test(text);
      }, { timeout: 20000 }).catch(() => {});
      // The legal list is rendered asynchronously; allow the first-party page scripts to finish.
      await page.waitForTimeout(7000);
      const frames = page.frames();
      for (const frame of frames) {
        try {
          const data = await inspectDocument(frame);
          const text = normalizeText(data.text);
          if (text.length > 1000) candidates.push({
            ...data, text, navigationHttpStatus: response?.status() ?? null,
            route, frameUrl: frame.url(), frameName: frame.name(),
          });
        } catch {}
      }
      warmup[route] = {
        status: response?.status() ?? null,
        finalUrl: page.url(),
        pageTitle: await page.title().catch(() => ''),
        frameUrls: frames.map(frame => frame.url()),
      };
      if (route === '/legales/') {
        await page.screenshot({ path: path.join(OUTPUT_DIR, 'coto-legal-page.png'), fullPage: true }).catch(() => {});
      }
    } catch (error) {
      warmup[route] = { error: String(error).slice(0, 500) };
    }
    await page.close();
  }

  candidates.sort((a, b) => b.text.length - a.text.length);
  const best = candidates[0] || null;
  const text = best?.text || '';
  const cards = best?.headings || [];
  const valid = text.length > 1000 && /LEGALES COTO|TÉRMINOS Y CONDICIONES|TERMINOS Y CONDICIONES/i.test(text);
  const result = {
    retailer: 'Coto',
    sourceUrl: BASE_URL + '/legales/',
    canonicalAlternativeUrl: BASE_URL + '/legales/index.html',
    capturedAt: new Date().toISOString(),
    warmup,
    pageErrors,
    captureMethod: best ? 'official_legal_page_full_body_and_heading_fallback' : null,
    selectedRoute: best?.route ?? null,
    selectedFrameUrl: best?.frameUrl ?? null,
    selectedPageTitle: best?.title ?? '',
    status: valid ? 'captured' : 'incomplete',
    textLength: text.length,
    legalCardCount: cards.length,
    text,
    html: best?.html || '',
    cards,
    candidateDocuments: candidates.map(item => ({
      route: item.route, frameUrl: item.frameUrl, textLength: item.text.length,
      headingCount: item.headings.length, title: item.title,
    })),
    method: 'Lectura de la página pública oficial de legales y sus documentos del mismo origen. Se captura el texto completo del cuerpo y encabezados; no depende de un selector único ni de mostrar un iframe oculto. No usa proxy ni evade controles de acceso.',
  };
  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeFile(path.join(OUTPUT_DIR, 'coto-legal-browser.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({
    status: result.status, selectedRoute: result.selectedRoute,
    selectedFrameUrl: result.selectedFrameUrl, textLength: result.textLength,
    legalCardCount: result.legalCardCount, candidateDocuments: result.candidateDocuments,
    warmup, pageErrors,
  }, null, 2));
  if (!valid || cards.length === 0) process.exitCode = 1;
} finally {
  await browser.close();
}
