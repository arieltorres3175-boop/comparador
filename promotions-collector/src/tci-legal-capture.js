import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SOURCE_URL = 'https://www.tarjetatci.com.ar/legales.html';
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const normalize = value => String(value || '').replace(/\\s+/g, ' ').trim();

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    viewport: { width: 1365, height: 1800 },
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(60000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error).slice(0, 500)));
  const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);

  const captured = await page.evaluate(() => {
    const normalize = value => String(value || '').replace(/\\s+/g, ' ').trim();
    const bodyText = document.body?.innerText || '';
    const options = Array.from(document.querySelectorAll('select')).map(select =>
      Array.from(select.options).map(option => ({ value: option.value, label: normalize(option.textContent) }))
    );
    const categoryLabels = Array.from(document.querySelectorAll('button,a,[role="tab"],.nav-link'))
      .map(node => normalize(node.innerText || node.textContent)).filter(Boolean);
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,b,[class*="title"],[class*="titulo"]'))
      .map(node => {
        const title = normalize(node.innerText || node.textContent);
        if (!title || title.length > 240) return null;
        const upper = title === title.toLocaleUpperCase('es-AR');
        const relevant = /PROMO|DESCUENTO|CUOTAS|BENEFICIO|BANCO|MERCADO PAGO|MODO|VISA|MASTERCARD|TARJETA/i.test(title);
        if (!upper && !relevant) return null;
        let best = node;
        let parent = node;
        for (let depth = 0; depth < 6 && parent.parentElement; depth++) {
          const candidate = parent.innerText || '';
          if (candidate.trim().length >= title.length + 60 && candidate.trim().length <= 18000) {
            best = parent;
            if (candidate.trim().length > title.length + 120) break;
          }
          parent = parent.parentElement;
        }
        return { title, text: normalize(best.innerText), html: best.outerHTML };
      }).filter(item => item && item.text.length > item.title.length + 40);
    const unique = [];
    const seen = new Set();
    for (const item of headings) {
      const key = item.title + '|' + item.text.slice(0, 160);
      if (!seen.has(key)) { seen.add(key); unique.push(item); }
    }
    return {
      title: document.title, url: location.href, bodyText,
      bodyHtml: document.body?.innerHTML || '',
      options, categoryLabels, legalEntries: unique,
    };
  });

  await mkdir(OUTPUT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(OUTPUT_DIR, 'tci-legales-full-page.png'), fullPage: true }).catch(() => {});
  const text = normalize(captured.bodyText);
  const entries = captured.legalEntries;
  const valid = response?.ok() && text.length > 1500 &&
    /INFORMACIÓN LEGAL DE TARJETA COTO TCI/i.test(text) &&
    /PROMO|DESCUENTO|CUOTAS/i.test(text);
  const result = {
    retailer: 'Coto',
    source: 'Tarjeta Coto Inteligente (TCI)',
    sourceUrl: SOURCE_URL,
    capturedAt: new Date().toISOString(),
    httpStatus: response?.status() ?? null,
    finalUrl: page.url(),
    pageTitle: captured.title,
    status: valid && entries.length > 0 ? 'captured_candidate' : 'incomplete',
    textLength: text.length,
    legalEntryCount: entries.length,
    categoryOptions: captured.options,
    categoryLabels: captured.categoryLabels,
    text,
    html: captured.bodyHtml,
    legalEntries: entries,
    pageErrors,
    interpretation: 'Documentos legales de la tarjeta TCI. Se mantienen separados de las promociones bancarias generales de Coto. No se habilitan descuentos automáticamente: requieren interpretación y validación de vigencia, días, canal, exclusiones, topes y acumulación.',
  };
  await writeFile(path.join(OUTPUT_DIR, 'tci-legales.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({
    status: result.status, httpStatus: result.httpStatus,
    textLength: result.textLength, legalEntryCount: result.legalEntryCount,
    categoryOptionCount: result.categoryOptions.reduce((n, list) => n + list.length, 0),
    pageErrors,
  }, null, 2));
  if (result.status !== 'captured_candidate') process.exitCode = 1;
  await page.close();
} finally {
  await browser.close();
}
