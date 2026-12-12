import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { interpretCotoLegalText } from './promotion-interpreter.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_COTO_PROMOTIONS_URL = 'https://www.coto.com.ar/descuentos';
const SOURCE_URL = process.env.COTO_PROMOTIONS_URL || DEFAULT_COTO_PROMOTIONS_URL;
const LEGAL_TERMS_URL = 'https://www.coto.com.ar/terminos-descuentos';
const FALLBACK_URLS = [LEGAL_TERMS_URL, 'https://www.coto.com.ar/legales/', 'https://www.coto.com.ar/legales/index.html'];
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const CHANNELS = ['Online', 'Sucursales'];

export function classifyCotoCapture({ expectedViews = 14, capturedViews = 0, homepageImages = 0, catalogImages = 0 } = {}) {
  const calendarStatus = capturedViews >= expectedViews ? 'complete' : capturedViews > 0 ? 'partial' : 'failed';
  const homepageStatus = homepageImages > 0 ? 'captured' : 'failed';
  const catalogStatus = catalogImages > 0 ? 'captured' : 'failed';
  const captureStatus = calendarStatus === 'complete' && homepageStatus === 'captured' && catalogStatus === 'captured'
    ? 'complete'
    : calendarStatus === 'failed' ? 'failed' : 'partial';
  return { captureStatus, calendarStatus, homepageStatus, catalogStatus };
}


export const COTO_OFFER_PRODUCTS_URL = 'https://www.coto.com.ar/productos/ofertas/todas-las-ofertas';
export const COTO_DISCOUNTS_URL = 'https://www.coto.com.ar/descuentos';
export const COTO_CATALOGS_URL = 'https://www.coto.com.ar/hoy/';

export function normalizeCotoProduct(product = {}) {
  const name = normalizeText(product.name || product.title || '');
  const priceText = normalizeText(product.priceText || product.price || '');
  const priceMatch = priceText.match(/(?:\$\s*)?([0-9][0-9.,]*)/);
  const imageUrl = product.imageUrl || product.image || null;
  const productUrl = product.productUrl || product.url || null;
  if (!name || !priceMatch) return null;
  const numericPrice = Number(priceMatch[1].replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(numericPrice) || numericPrice <= 0) return null;
  return {
    retailer: 'Coto', name, price: numericPrice, currency: 'ARS',
    displayedPrice: priceText, imageUrl, productUrl,
    sku: product.sku || product.id || null,
    observedAt: new Date().toISOString(),
    sourceUrl: COTO_OFFER_PRODUCTS_URL,
    evidenceType: 'retailer_product_listing',
    calculatorEligible: false,
  };
}

export function parseCotoOfferPage({ products = [], httpStatus = 0, title = '', pageText = '' } = {}) {
  const identityVerified = /coto/i.test(title + ' ' + pageText);
  const blocked = /web page blocked|no pudimos completar tu solicitud|access denied|captcha|request blocked/i.test(pageText);
  const normalized = blocked ? [] : products.map(normalizeCotoProduct).filter(Boolean);
  const unique = [...new Map(normalized.map(item => [item.sku || item.productUrl || item.name, item])).values()];
  return {
    captureStatus: httpStatus >= 200 && httpStatus < 300 && identityVerified && !blocked
      ? unique.length ? 'captured' : 'partial' : 'failed',
    productCount: unique.length,
    products: unique,
    failure: blocked ? 'official_offer_page_blocked' : !identityVerified ? 'official_retailer_identity_not_verified' : !unique.length ? 'no_product_cards_extracted' : null,
  };
}

export function normalizeText(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

function normalizeLegalText(value = '') {
  return String(value).replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function isCompleteCotoLegalText(value = '') {
  const text = normalizeLegalText(value);
  const hasTermsHeading = /T[eé]rminos y Condiciones de Descuentos/i.test(text);
  const hasLegalIdentity = /LEGALES COTO|COTO C\.I\.C\.S\.A\.|coto\.com\.ar/i.test(text);
  const hasDatedOffer = /(?:DESCUENTOS? V[AÁ]LIDOS? EN LA REP[ÚU]BLICA ARGENTINA|OFERTAS V[AÁ]LIDAS? EN LA REP[ÚU]BLICA ARGENTINA)/i.test(text);
  const hasActualTerms = /\b\d{1,3}\s*%|\b\d{1,2}\s+cuotas?\b/i.test(text);
  const blocked = /cargando promociones|no pudimos completar tu solicitud|access denied|request blocked|captcha|ups!?/i.test(text);
  return hasTermsHeading && hasLegalIdentity && hasDatedOffer && hasActualTerms && !blocked && text.length >= 500;
}

export function extractLegalReferences(links = []) {
  return links.filter(link => /legal|bases|condiciones|terminos|términos|promocion|promoción/i.test(link.text + ' ' + link.href))
    .map(link => ({ label: normalizeText(link.text), url: link.href }))
    .filter((item, index, all) => item.url && all.findIndex(other => other.url === item.url) === index);
}

export function parseCotoFallbackText({ text = '', httpStatus = 0, retrievalUrl = null, officialUrl = LEGAL_TERMS_URL }) {
  const normalized = normalizeLegalText(text);
  const blocked = /no pudimos completar tu solicitud|error al obtener el menu|access denied|request blocked|captcha|ups!?/i.test(normalized);
  const hasRetailerLegalContent = isCompleteCotoLegalText(normalized);
  if (httpStatus < 200 || httpStatus >= 300 || normalized.length < 250 || blocked || !hasRetailerLegalContent) {
    return {
      captureStatus: 'failed', documents: [], interpretedCandidates: [],
      legalReferences: [], failure: 'fallback_page_unavailable_or_not_useful',
    };
  }
  const sha256 = createHash('sha256').update(normalized).digest('hex');
  const document = {
    requestedUrl: officialUrl, finalUrl: officialUrl, retrieval: 'jina-reader',
    retrievalUrl, httpStatus, title: 'Coto - legales y promociones', text: normalized,
    sha256, contentType: 'text/markdown', captureQuality: 'captured_text',
    quality: { status: 'captured', reason: null },
  };
  const legalReferences = [...normalized.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)]
    .map((match) => ({ label: normalizeText(match[1]), url: match[2] }))
    .filter((item) => /legal|bases|condiciones|termin|promoc/i.test(item.label + ' ' + item.url));
  const interpretedCandidates = interpretCotoLegalText(normalized, {
    retailer: 'Coto', sourceId: 'coto-retailer-legal', sourceUrl: officialUrl,
    observedAt: new Date().toISOString(), evidencePart: 'jina_reader',
  }).map((candidate) => ({
    ...candidate,
    evidence: {
      requestedUrl: officialUrl, finalUrl: officialUrl, sha256,
      httpStatus, captureQuality: 'captured_text', evidencePart: 'jina_reader',
    },
  }));
  return {
    captureStatus: 'partial', documents: [document],
    interpretedCandidates, legalReferences, failure: null,
  };
}

async function captureCotoFallback() {
  const attempts = [];
  for (const officialUrl of FALLBACK_URLS) {
    for (const scheme of ['https://']) {
      const readerUrl = 'https://r.jina.ai/' + scheme + officialUrl.replace(/^https?:\/\//, '');
      try {
        const response = await fetch(readerUrl, {
          headers: { Accept: 'text/plain', 'X-Respond-With': 'markdown', 'X-Timeout': '90', 'X-No-Cache': 'true' },
          signal: AbortSignal.timeout(30_000),
        });
        const text = await response.text();
        attempts.push({ officialUrl, retrievalUrl: readerUrl, httpStatus: response.status, textLength: text.length });
        const parsed = parseCotoFallbackText({ text, httpStatus: response.status, retrievalUrl: readerUrl, officialUrl });
        if (parsed.documents.length) return { ...parsed, attempts };
      } catch (error) {
        attempts.push({ officialUrl, retrievalUrl: readerUrl, httpStatus: 0, error: String(error).slice(0, 300) });
      }
    }
  }
  return {
    captureStatus: 'failed', documents: [], interpretedCandidates: [], legalReferences: [],
    failure: 'all_official_coto_reader_fallbacks_unavailable_or_unverified', attempts,
  };
}

async function readView(page) {
  await page.waitForTimeout(1200);
  return page.evaluate(() => {
    const visible = element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const links = [...document.querySelectorAll('a[href]')].map(a => ({
      href: a.href, text: (a.innerText || a.getAttribute('aria-label') || '').trim()
    }));
    const cards = [...document.querySelectorAll('article, [class*="card"], [class*="promo"], [class*="benefit"], [class*="descuento"]')]
      .filter(visible).map(el => (el.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim())
      .filter(text => text.length >= 25)
      .filter((text, i, all) => !all.some((other, j) => j !== i && other.length > text.length && other.includes(text)));
    const hiddenLegal = [...document.querySelectorAll('[id*="legal" i], [class*="legal" i], [id*="promo" i], [class*="promo" i], details, [aria-hidden="true"]')]
      .map(el => (el.innerText || el.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim())
      .filter(text => text.length > 100 && /mercado\s*pago|beneficio\s+v[aá]lido|promoci[oó]n\s+v[aá]lida/i.test(text));
    return {
      title: document.title || '',
      pageText: [...new Set([(document.body?.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim(), ...hiddenLegal])]
        .filter(Boolean).join(' '),
      cards: [...new Set(cards)].slice(0, 300),
      links,
      canonical: document.querySelector('link[rel="canonical"]')?.href || null
    };
  });
}

async function inspectCalendarFrame(frame) {
  return frame.evaluate(() => {
    const normalize = value => String(value || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();
    const bodyText = document.body?.innerText || '';
    const normalizedText = normalize(bodyText);
    const days = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
    const channels = ['online', 'sucursales'];
    const controls = [...document.querySelectorAll('button,[role="button"],[role="tab"],a,label,input,select')]
      .filter(el => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      })
      .map(el => ({
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') || '',
        text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().slice(0, 120),
        ariaLabel: el.getAttribute('aria-label') || '',
        ariaSelected: el.getAttribute('aria-selected') || '',
        ariaPressed: el.getAttribute('aria-pressed') || '',
        className: typeof el.className === 'string' ? el.className.slice(0, 160) : '',
      })).filter(item => item.text || item.ariaLabel);
    return {
      url: location.href,
      title: document.title || '',
      dayMatches: days.filter(day => normalizedText.includes(day)),
      channelMatches: channels.filter(channel => normalizedText.includes(channel)),
      controls: controls.slice(0, 100),
      textSample: bodyText.replace(/\\s+/g, ' ').trim().slice(0, 1600),
    };
  });
}

async function findCalendarContext(page) {
  const inspected = [];
  for (const frame of page.frames()) {
    try {
      const details = await inspectCalendarFrame(frame);
      const score = details.dayMatches.length + details.channelMatches.length * 3;
      inspected.push({ frame, details, score });
    } catch (error) {
      inspected.push({ frame, details: { url: frame.url(), inspectionError: String(error).slice(0, 240) }, score: -1 });
    }
  }
  inspected.sort((a, b) => b.score - a.score);
  const selected = inspected.find(item => item.score > 0) || inspected.find(item => item.frame === page.mainFrame());
  return {
    context: selected?.frame || page,
    diagnostics: inspected.map(({ details, score }) => ({ ...details, score })),
  };
}

async function clickLabel(page, label) {
  const pattern = CHANNELS.includes(label)
    ? new RegExp('^' + label + '$', 'i')
    : new RegExp('^' + label + '(?:\\s|$)', 'i');
  for (const role of ['button', 'tab', 'link']) {
    const candidates = page.getByRole(role, { name: pattern });
    const count = Math.min(await candidates.count(), 30);
    for (let i = 0; i < count; i++) {
      const item = candidates.nth(i);
      if (!await item.isVisible().catch(() => false)) continue;
      try {
        await item.click({ timeout: 3000 });
        await page.waitForTimeout(700);
        return true;
      } catch {}
    }
  }
  const candidates = page.getByText(pattern);
  const count = Math.min(await candidates.count(), 30);
  for (let i = 0; i < count; i++) {
    const item = candidates.nth(i);
    if (!await item.isVisible().catch(() => false)) continue;
    try {
      await item.click({ timeout: 3000 });
      await page.waitForTimeout(700);
      return true;
    } catch {}
  }
  return false;
}

export async function captureCotoHomepage(page, outputDir = OUTPUT_DIR, sourceUrl = 'https://www.coto.com.ar/') {
  await mkdir(outputDir, { recursive: true });
  const snapshots = [];
  const viewSnapshots = [];
  const seen = new Set();
  const capture = async (kind, index) => {
    await page.waitForTimeout(900);
    const items = await page.evaluate(() => {
      const visible = el => {
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        return r.width > 160 && r.height > 55 && s.display !== 'none' && s.visibility !== 'hidden';
      };
      const imageItems = [...document.images].filter(visible).map(img => {
        let node = img;
        for (let i = 0; i < 5 && node && node !== document.body; i++, node = node.parentElement) {
          const text = (node.innerText || '').replace(/\\s+/g, ' ').trim();
          if (text.length > 12 && text.length < 1400) {
            const link = img.closest('a[href]') || node.closest('a[href]');
            return { text, imageUrl: img.currentSrc || img.src || img.getAttribute('data-src'),
              alt: img.alt || '', href: link?.href || null, width: img.naturalWidth || img.width,
              height: img.naturalHeight || img.height };
          }
        }
        return { text: img.alt || '', imageUrl: img.currentSrc || img.src || '', alt: img.alt || '',
          href: img.closest('a[href]')?.href || null, width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height };
      }).filter(x => x.imageUrl && x.width >= 250 && x.height >= 60);
      const banners = [...document.querySelectorAll('[class*="banner" i], [class*="carousel" i], [class*="slider" i], [class*="swiper" i], [class*="slick" i]')]
        .filter(visible).map(el => ({ text: (el.innerText || '').replace(/\\s+/g, ' ').trim(),
          imageUrls: [...el.querySelectorAll('img')].map(img => img.currentSrc || img.src).filter(Boolean),
          background: getComputedStyle(el).backgroundImage }))
        .filter(x => x.text || x.imageUrls.length || x.background !== 'none');
      return { title: document.title, url: location.href, images: imageItems, banners };
    });
    for (const item of items.images) {
      const key = [item.imageUrl, item.text].join('|');
      if (!seen.has(key)) { seen.add(key); snapshots.push({ kind, index, ...item, sourceUrl: page.url(), captureType: 'img', calculatorEligible: false }); }
    }
    // Some fixed homepage promotions are CSS background banners rather than
    // <img> elements. Preserve those URLs too; otherwise a visually present
    // promotion silently disappears from the evidence set.
    for (const banner of items.banners) {
      const backgroundUrls = [...String(banner.background || '').matchAll(/url\(["']?(.*?)["']?\)/g)].map(match => match[1]);
      const urls = [...new Set([...(banner.imageUrls || []), ...backgroundUrls])];
      for (const imageUrl of urls) {
        const key = [imageUrl, banner.text].join('|');
        if (!seen.has(key)) {
          seen.add(key);
          snapshots.push({ kind, index, text: banner.text, imageUrl, alt: '', href: null,
            width: null, height: null, sourceUrl: page.url(), captureType: 'banner',
            calculatorEligible: false });
        }
      }
    }
    const screenshot = path.join(outputDir, `coto-${sourceUrl.includes('/catalogos/') ? 'catalogos' : 'home'}-${kind}-${String(index).padStart(2,'0')}.png`);
    await page.screenshot({ path: screenshot, fullPage: true, animations: 'disabled' }).catch(() => {});
    viewSnapshots.push({ kind, index, url: page.url(), imageCount: items.images.length,
      bannerCount: items.banners.length, screenshot });
    return { ...items, screenshot };
  };

  await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(10000);
  const initial = await capture('initial', 0);
  // Catalog viewer: identify the largest horizontally scrollable gallery and
  // traverse it in both directions, capturing each distinct visible catalogue.
  const gallery = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('body *')].filter(el => {
      const s = getComputedStyle(el), r = el.getBoundingClientRect();
      return r.width > 260 && r.height > 180 && el.scrollWidth > el.clientWidth + 80 &&
        /(auto|scroll)/.test(s.overflowX) && el.querySelector('img');
    }).sort((a,b) => (b.scrollWidth-b.clientWidth) - (a.scrollWidth-a.clientWidth));
    const el = nodes[0];
    if (!el) return null;
    el.setAttribute('data-coto-catalog-gallery','true');
    return { width:el.clientWidth, scrollWidth:el.scrollWidth, max:el.scrollWidth-el.clientWidth };
  });
  if (gallery) {
    const maxSteps = Math.min(40, Math.ceil(gallery.max / Math.max(200, gallery.width * .65)));
    for (let i=1; i<=maxSteps; i++) {
      await page.locator('[data-coto-catalog-gallery="true"]').evaluate(el => {
        el.scrollLeft = Math.min(el.scrollWidth-el.clientWidth, el.scrollLeft + el.clientWidth*.65);
      });
      await capture('catalog-right',i);
    }
    for (let i=maxSteps-1; i>=0; i--) {
      await page.locator('[data-coto-catalog-gallery="true"]').evaluate((el,step) => {
        el.scrollLeft = Math.max(0, Math.min(el.scrollWidth-el.clientWidth, step*el.clientWidth*.65));
      },i);
      await capture('catalog-left',i);
    }
  } else {
    // Fallback for carousel libraries controlled by next/previous buttons.
    const nextSel='button[aria-label*="siguiente" i],button[aria-label*="next" i],[class*="swiper-button-next"],[class*="slick-next"],[class*="carousel-control-next"]';
    for(let i=1;i<=20;i++){
      const next=page.locator(nextSel).filter({visible:true}).first();
      if(!await next.count().catch(()=>0)) break;
      await next.click({timeout:2000}).catch(()=>{});
      await capture('catalog-next',i);
    }
    const prevSel='button[aria-label*="anterior" i],button[aria-label*="previous" i],[class*="swiper-button-prev"],[class*="slick-prev"],[class*="carousel-control-prev"]';
    for(let i=1;i<=20;i++){
      const prev=page.locator(prevSel).filter({visible:true}).first();
      if(!await prev.count().catch(()=>0)) break;
      await prev.click({timeout:2000}).catch(()=>{});
      await capture('catalog-prev',i);
    }
  }
  // Scroll through the entire landing page to discover fixed promotional strips and cards.
  const scrollCount = await page.evaluate(() => Math.min(24, Math.ceil(document.body.scrollHeight / Math.max(500, innerHeight * .75))));
  for (let i = 1; i <= scrollCount; i++) {
    await page.evaluate(({ i, scrollCount }) => window.scrollTo(0, (document.body.scrollHeight - innerHeight) * i / Math.max(1, scrollCount)), { i, scrollCount });
    const snap = await capture('section', i);
    if (i === scrollCount) await page.evaluate(() => window.scrollTo(0, 0));
  }
  const unique = [...new Map(snapshots.map(x => [[x.imageUrl, x.text].join('|'), x])).values()];
  const report = { retailer: 'Coto', sourceUrl, capturedAt: new Date().toISOString(),
    imagePromotionCount: unique.length, promotions: unique, snapshots: viewSnapshots,
    captureStatus: unique.length ? 'partial' : 'failed', calculatorEligible: false };
  await writeFile(path.join(outputDir, sourceUrl.includes('/catalogos/') ? 'coto-catalogos-promotions.json' : 'coto-homepage-promotions.json'), JSON.stringify(report, null, 2));
  return report;
}


export async function captureCotoOfferProducts(page, outputDir = OUTPUT_DIR, sourceUrl = COTO_OFFER_PRODUCTS_URL) {
  await mkdir(outputDir, { recursive: true });
  const response = await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(9000);
  const raw = await page.evaluate(() => {
    const title = document.title || '';
    const pageText = (document.body?.innerText || '').slice(0, 12000);
    const selectors = '[data-product-id], [data-sku], article, [class*="product-card" i], [class*="product-item" i], [class*="producto" i]';
    const cards = [...document.querySelectorAll(selectors)].map(el => {
      const text = (el.innerText || el.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, ' ').trim();
      const nameNode = el.querySelector('[class*="name" i], [class*="title" i], h2, h3, h4, a[title]');
      const priceNode = el.querySelector('[class*="price" i], [class*="precio" i], [data-price]');
      const img = el.querySelector('img');
      const link = el.matches('a[href]') ? el : el.querySelector('a[href]');
      const priceText = (priceNode?.innerText || priceNode?.getAttribute('data-price') || (text.match(/\$\s*[0-9][0-9.,]*/) || [])[0] || '').trim();
      const name = (nameNode?.innerText || nameNode?.getAttribute('title') || text.split(/(?:\$|Precio por|Agregar|Ver planes)/i)[0] || '').trim();
      return { name, priceText, imageUrl: img?.currentSrc || img?.src || img?.getAttribute('data-src') || null,
        productUrl: link?.href || null, sku: el.getAttribute('data-product-id') || el.getAttribute('data-sku') || null };
    }).filter(x => x.name && x.priceText);
    return { title, pageText, cards };
  });
  const parsed = parseCotoOfferPage({ products: raw.cards, httpStatus: response?.status() ?? 0, title: raw.title, pageText: raw.pageText });
  const report = { retailer: 'Coto', sourceUrl, capturedAt: new Date().toISOString(), ...parsed, calculatorEligible: false };
  await writeFile(path.join(outputDir, 'coto-offer-products.json'), JSON.stringify(report, null, 2));
  return report;
}

export async function collectCotoPromotions() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'es-AR' });
  const page = await context.newPage();
  const navigationErrors = [];
  const results = [];
  let calendarFrameDiagnostics = [];
  let calendarFrameUrl = null;
  let homepageCapture = null;
  let catalogCapture = null;
  let offerProductsCapture = null;
  try {
    const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(12000);
    const initial = await readView(page);
    if ((response?.status() ?? 0) < 200 || (response?.status() ?? 0) >= 400) {
      navigationErrors.push('coto_discounts_page_http_' + (response?.status() ?? 0));
    } else if (!/coto/i.test(initial.title) && !/descuentos/i.test(initial.pageText)) {
      navigationErrors.push('coto_discounts_page_identity_not_verified');
    } else {
      // The calendar can be rendered inside a same-origin or cross-origin iframe.
      // Playwright can inspect each frame independently; selecting the frame first
      // prevents silently querying only the top-level shell.
      const calendar = await findCalendarContext(page);
      const calendarPage = calendar.context;
      calendarFrameDiagnostics = calendar.diagnostics;
      calendarFrameUrl = calendar.diagnostics.find(item => item.score === Math.max(...calendar.diagnostics.map(entry => entry.score)))?.url || page.url();
      // Capture each weekday and purchase channel independently. A missing control
      // is recorded as unselected rather than reported as a successful click.
      for (const day of DAYS) {
        const daySelected = await clickLabel(calendarPage, day);
        for (const channel of CHANNELS) {
          const channelSelected = await clickLabel(calendarPage, channel);
          await page.waitForTimeout(500);
          const snapshot = await readView(calendarPage);
          const cardText = snapshot.cards.join('\n\n');
          const usefulCards = snapshot.cards.filter(text =>
            /descuento|reintegro|cuotas?|sin inter[eé]s|mercado\s*pago|banco|tarjeta/i.test(text)
          );
          const links = extractLegalReferences(snapshot.links);
          results.push({
            retailer: 'Coto', sourceUrl: SOURCE_URL,
            observedAt: new Date().toISOString(), day,
            channel, daySelected, channelSelected, calendarFrameUrl,
            title: snapshot.title, pageText: snapshot.pageText,
            cards: usefulCards, cardText,
            legalReferences: links,
            containsMercadoPago: /mercado\s*pago/i.test(snapshot.pageText + ' ' + cardText),
            status: usefulCards.length ? 'captured_candidate' : 'insufficient_content',
            calculatorEligible: false,
          });
        }
      }
    }
  } catch (error) {
    navigationErrors.push(String(error).slice(0, 1000));
  } finally {
    await context.close();
    await browser.close();
  }
  let homeBrowser;
  try {
    homeBrowser = await chromium.launch({ headless: true });
    const homeContext = await homeBrowser.newContext({ locale: 'es-AR' });
    const homePage = await homeContext.newPage();
    // Capture the three official Coto surfaces independently: live products/prices,
    // discount calendar, and flyer catalogue. A failure in one must not hide the others.
    offerProductsCapture = await captureCotoOfferProducts(homePage, OUTPUT_DIR, COTO_OFFER_PRODUCTS_URL);
    homepageCapture = await captureCotoHomepage(homePage, OUTPUT_DIR, 'https://www.coto.com.ar/?locale=es_AR');
    await homePage.goto(COTO_CATALOGS_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await homePage.waitForTimeout(8000);
    catalogCapture = await captureCotoHomepage(homePage, OUTPUT_DIR, COTO_CATALOGS_URL);
    await homeContext.close();
  } catch (error) { navigationErrors.push('homepage_or_catalog_capture: ' + String(error).slice(0, 500)); }
  finally { if (homeBrowser) await homeBrowser.close(); }

  const capturedViews = results.filter(result => result.status === 'captured_candidate').length;
  const promotionCandidates = results.reduce((sum, result) => sum + result.cards.length, 0);
  const legalReferences = [...new Map(results.flatMap(result => result.legalReferences)
    .map(item => [item.url, item])).values()];

  // If Coto blocks the interactive discounts page, use the retailer's own
  // published legal index as a separately labelled fallback. This does not
  // pretend that weekday/channel carousel views were captured.
  const fallback = capturedViews === 0 ? await captureCotoFallback() : {
    captureStatus: 'not_needed', documents: [], interpretedCandidates: [], legalReferences: [], attempts: [],
  };
  const report = {
    retailer: 'Coto', sourceUrl: SOURCE_URL, capturedAt: new Date().toISOString(),
    homepageCapture,
    catalogCapture,
    offerProductsCapture,
    expectedViews: DAYS.length * CHANNELS.length,
    calendarFrameUrl, calendarFrameDiagnostics,
    selectedViews: results.filter(result => result.daySelected && result.channelSelected).length,
    capturedViews,
    calendarPromotionCandidates: promotionCandidates,
    fallbackPromotionCandidates: fallback.interpretedCandidates.length,
    promotionCandidates: promotionCandidates + fallback.interpretedCandidates.length,
    legalReferences: [...new Map([...legalReferences, ...fallback.legalReferences].map(item => [item.url, item])).values()],
    calculatorEligible: false,
    ...classifyCotoCapture({
      expectedViews: DAYS.length * CHANNELS.length,
      capturedViews,
      homepageImages: homepageCapture?.imagePromotionCount ?? 0,
      catalogImages: catalogCapture?.imagePromotionCount ?? 0,
    }),
    // Legal fallback text is useful evidence, but it cannot turn a failed
    // weekday calendar or missing flyer images into a successful flyer capture.
    calendarCaptureStatus: capturedViews >= DAYS.length * CHANNELS.length ? 'complete' : capturedViews > 0 ? 'partial' : 'failed',
    documents: fallback.documents,
    interpretedCandidates: fallback.interpretedCandidates,
    fallbackCaptureStatus: fallback.captureStatus,
    fallbackAttempts: fallback.attempts,
    fallbackLegalReferences: fallback.legalReferences,
    fallbackFailure: fallback.failure ?? null,
    failures: navigationErrors.map(error => ({ error })),
    results, navigationErrors,
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions-result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    capturedViews: report.capturedViews, expectedViews: report.expectedViews,
    promotionCandidates: report.promotionCandidates, legalReferences: report.legalReferences.length,
    navigationErrors: report.navigationErrors.length, captureStatus: report.captureStatus,
  }, null, 2));
  if (report.captureStatus !== 'complete') process.exitCode = 1;
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  collectCotoPromotions().catch(error => { console.error(error); process.exitCode = 1; });
}
, 'i')
    : new RegExp('^' + label + '(?:\\\\s|$)', 'i');
  for (const role of ['button', 'tab', 'link']) {
    const candidates = page.getByRole(role, { name: pattern });
    const count = Math.min(await candidates.count(), 30);
    for (let i = 0; i < count; i++) {
      const item = candidates.nth(i);
      if (!await item.isVisible().catch(() => false)) continue;
      try {
        await item.click({ timeout: 3000 });
        await page.waitForTimeout(700);
        return true;
      } catch {}
    }
  }
  const candidates = page.getByText(pattern);
  const count = Math.min(await candidates.count(), 30);
  for (let i = 0; i < count; i++) {
    const item = candidates.nth(i);
    if (!await item.isVisible().catch(() => false)) continue;
    try {
      await item.click({ timeout: 3000 });
      await page.waitForTimeout(700);
      return true;
    } catch {}
  }
  return false;
}


export async function captureCotoHomepage(page, outputDir = OUTPUT_DIR, sourceUrl = 'https://www.coto.com.ar/') {
  await mkdir(outputDir, { recursive: true });
  const snapshots = [];
  const viewSnapshots = [];
  const seen = new Set();
  const capture = async (kind, index) => {
    await page.waitForTimeout(900);
    const items = await page.evaluate(() => {
      const visible = el => {
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        return r.width > 160 && r.height > 55 && s.display !== 'none' && s.visibility !== 'hidden';
      };
      const imageItems = [...document.images].filter(visible).map(img => {
        let node = img;
        for (let i = 0; i < 5 && node && node !== document.body; i++, node = node.parentElement) {
          const text = (node.innerText || '').replace(/\\s+/g, ' ').trim();
          if (text.length > 12 && text.length < 1400) {
            const link = img.closest('a[href]') || node.closest('a[href]');
            return { text, imageUrl: img.currentSrc || img.src || img.getAttribute('data-src'),
              alt: img.alt || '', href: link?.href || null, width: img.naturalWidth || img.width,
              height: img.naturalHeight || img.height };
          }
        }
        return { text: img.alt || '', imageUrl: img.currentSrc || img.src || '', alt: img.alt || '',
          href: img.closest('a[href]')?.href || null, width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height };
      }).filter(x => x.imageUrl && x.width >= 250 && x.height >= 60);
      const banners = [...document.querySelectorAll('[class*="banner" i], [class*="carousel" i], [class*="slider" i], [class*="swiper" i], [class*="slick" i]')]
        .filter(visible).map(el => ({ text: (el.innerText || '').replace(/\\s+/g, ' ').trim(),
          imageUrls: [...el.querySelectorAll('img')].map(img => img.currentSrc || img.src).filter(Boolean),
          background: getComputedStyle(el).backgroundImage }))
        .filter(x => x.text || x.imageUrls.length || x.background !== 'none');
      return { title: document.title, url: location.href, images: imageItems, banners };
    });
    for (const item of items.images) {
      const key = [item.imageUrl, item.text].join('|');
      if (!seen.has(key)) { seen.add(key); snapshots.push({ kind, index, ...item, sourceUrl: page.url(), captureType: 'img', calculatorEligible: false }); }
    }
    // Some fixed homepage promotions are CSS background banners rather than
    // <img> elements. Preserve those URLs too; otherwise a visually present
    // promotion silently disappears from the evidence set.
    for (const banner of items.banners) {
      const backgroundUrls = [...String(banner.background || '').matchAll(/url\(["']?(.*?)["']?\)/g)].map(match => match[1]);
      const urls = [...new Set([...(banner.imageUrls || []), ...backgroundUrls])];
      for (const imageUrl of urls) {
        const key = [imageUrl, banner.text].join('|');
        if (!seen.has(key)) {
          seen.add(key);
          snapshots.push({ kind, index, text: banner.text, imageUrl, alt: '', href: null,
            width: null, height: null, sourceUrl: page.url(), captureType: 'banner',
            calculatorEligible: false });
        }
      }
    }
    const screenshot = path.join(outputDir, `coto-${sourceUrl.includes('/catalogos/') ? 'catalogos' : 'home'}-${kind}-${String(index).padStart(2,'0')}.png`);
    await page.screenshot({ path: screenshot, fullPage: true, animations: 'disabled' }).catch(() => {});
    viewSnapshots.push({ kind, index, url: page.url(), imageCount: items.images.length,
      bannerCount: items.banners.length, screenshot });
    return { ...items, screenshot };
  };

  await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(10000);
  const initial = await capture('initial', 0);
  // Catalog viewer: identify the largest horizontally scrollable gallery and
  // traverse it in both directions, capturing each distinct visible catalogue.
  const gallery = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('body *')].filter(el => {
      const s = getComputedStyle(el), r = el.getBoundingClientRect();
      return r.width > 260 && r.height > 180 && el.scrollWidth > el.clientWidth + 80 &&
        /(auto|scroll)/.test(s.overflowX) && el.querySelector('img');
    }).sort((a,b) => (b.scrollWidth-b.clientWidth) - (a.scrollWidth-a.clientWidth));
    const el = nodes[0];
    if (!el) return null;
    el.setAttribute('data-coto-catalog-gallery','true');
    return { width:el.clientWidth, scrollWidth:el.scrollWidth, max:el.scrollWidth-el.clientWidth };
  });
  if (gallery) {
    const maxSteps = Math.min(40, Math.ceil(gallery.max / Math.max(200, gallery.width * .65)));
    for (let i=1; i<=maxSteps; i++) {
      await page.locator('[data-coto-catalog-gallery="true"]').evaluate(el => {
        el.scrollLeft = Math.min(el.scrollWidth-el.clientWidth, el.scrollLeft + el.clientWidth*.65);
      });
      await capture('catalog-right',i);
    }
    for (let i=maxSteps-1; i>=0; i--) {
      await page.locator('[data-coto-catalog-gallery="true"]').evaluate((el,step) => {
        el.scrollLeft = Math.max(0, Math.min(el.scrollWidth-el.clientWidth, step*el.clientWidth*.65));
      },i);
      await capture('catalog-left',i);
    }
  } else {
    // Fallback for carousel libraries controlled by next/previous buttons.
    const nextSel='button[aria-label*="siguiente" i],button[aria-label*="next" i],[class*="swiper-button-next"],[class*="slick-next"],[class*="carousel-control-next"]';
    for(let i=1;i<=20;i++){
      const next=page.locator(nextSel).filter({visible:true}).first();
      if(!await next.count().catch(()=>0)) break;
      await next.click({timeout:2000}).catch(()=>{});
      await capture('catalog-next',i);
    }
    const prevSel='button[aria-label*="anterior" i],button[aria-label*="previous" i],[class*="swiper-button-prev"],[class*="slick-prev"],[class*="carousel-control-prev"]';
    for(let i=1;i<=20;i++){
      const prev=page.locator(prevSel).filter({visible:true}).first();
      if(!await prev.count().catch(()=>0)) break;
      await prev.click({timeout:2000}).catch(()=>{});
      await capture('catalog-prev',i);
    }
  }
  // Scroll through the entire landing page to discover fixed promotional strips and cards.
  const scrollCount = await page.evaluate(() => Math.min(24, Math.ceil(document.body.scrollHeight / Math.max(500, innerHeight * .75))));
  for (let i = 1; i <= scrollCount; i++) {
    await page.evaluate(({ i, scrollCount }) => window.scrollTo(0, (document.body.scrollHeight - innerHeight) * i / Math.max(1, scrollCount)), { i, scrollCount });
    const snap = await capture('section', i);
    if (i === scrollCount) await page.evaluate(() => window.scrollTo(0, 0));
  }
  const unique = [...new Map(snapshots.map(x => [[x.imageUrl, x.text].join('|'), x])).values()];
  const report = { retailer: 'Coto', sourceUrl, capturedAt: new Date().toISOString(),
    imagePromotionCount: unique.length, promotions: unique, snapshots: viewSnapshots,
    captureStatus: unique.length ? 'partial' : 'failed', calculatorEligible: false };
  await writeFile(path.join(outputDir, sourceUrl.includes('/catalogos/') ? 'coto-catalogos-promotions.json' : 'coto-homepage-promotions.json'), JSON.stringify(report, null, 2));
  return report;
}


export async function captureCotoOfferProducts(page, outputDir = OUTPUT_DIR, sourceUrl = COTO_OFFER_PRODUCTS_URL) {
  await mkdir(outputDir, { recursive: true });
  const response = await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(9000);
  const raw = await page.evaluate(() => {
    const title = document.title || '';
    const pageText = (document.body?.innerText || '').slice(0, 12000);
    const selectors = '[data-product-id], [data-sku], article, [class*="product-card" i], [class*="product-item" i], [class*="producto" i]';
    const cards = [...document.querySelectorAll(selectors)].map(el => {
      const text = (el.innerText || el.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, ' ').trim();
      const nameNode = el.querySelector('[class*="name" i], [class*="title" i], h2, h3, h4, a[title]');
      const priceNode = el.querySelector('[class*="price" i], [class*="precio" i], [data-price]');
      const img = el.querySelector('img');
      const link = el.matches('a[href]') ? el : el.querySelector('a[href]');
      const priceText = (priceNode?.innerText || priceNode?.getAttribute('data-price') || (text.match(/\$\s*[0-9][0-9.,]*/) || [])[0] || '').trim();
      const name = (nameNode?.innerText || nameNode?.getAttribute('title') || text.split(/(?:\$|Precio por|Agregar|Ver planes)/i)[0] || '').trim();
      return { name, priceText, imageUrl: img?.currentSrc || img?.src || img?.getAttribute('data-src') || null,
        productUrl: link?.href || null, sku: el.getAttribute('data-product-id') || el.getAttribute('data-sku') || null };
    }).filter(x => x.name && x.priceText);
    return { title, pageText, cards };
  });
  const parsed = parseCotoOfferPage({ products: raw.cards, httpStatus: response?.status() ?? 0, title: raw.title, pageText: raw.pageText });
  const report = { retailer: 'Coto', sourceUrl, capturedAt: new Date().toISOString(), ...parsed, calculatorEligible: false };
  await writeFile(path.join(outputDir, 'coto-offer-products.json'), JSON.stringify(report, null, 2));
  return report;
}

export async function collectCotoPromotions() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'es-AR' });
  const page = await context.newPage();
  const navigationErrors = [];
  const results = [];
  let homepageCapture = null;
  let catalogCapture = null;
  let offerProductsCapture = null;
  try {
    const response = await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(12000);
    const initial = await readView(page);
    if ((response?.status() ?? 0) < 200 || (response?.status() ?? 0) >= 400) {
      navigationErrors.push('coto_discounts_page_http_' + (response?.status() ?? 0));
    } else if (!/coto/i.test(initial.title) && !/descuentos/i.test(initial.pageText)) {
      navigationErrors.push('coto_discounts_page_identity_not_verified');
    } else {
      // The live Coto discounts carousel is a separate route from /legales/.
      // Capture each weekday and each purchase channel independently; do not
      // mistake the legal index for the promotional calendar.
      for (const day of DAYS) {
        const daySelected = await clickLabel(page, day);
        for (const channel of CHANNELS) {
          const channelSelected = await clickLabel(page, channel);
          await page.waitForTimeout(500);
          const snapshot = await readView(page);
          const cardText = snapshot.cards.join('\n\n');
          const usefulCards = snapshot.cards.filter(text =>
            /descuento|reintegro|cuotas?|sin inter[eé]s|mercado\s*pago|banco|tarjeta/i.test(text)
          );
          const links = extractLegalReferences(snapshot.links);
          results.push({
            retailer: 'Coto', sourceUrl: SOURCE_URL,
            observedAt: new Date().toISOString(), day,
            channel, daySelected, channelSelected,
            title: snapshot.title, pageText: snapshot.pageText,
            cards: usefulCards, cardText,
            legalReferences: links,
            containsMercadoPago: /mercado\s*pago/i.test(snapshot.pageText + ' ' + cardText),
            status: usefulCards.length ? 'captured_candidate' : 'insufficient_content',
            calculatorEligible: false,
          });
        }
      }
    }
  } catch (error) {
    navigationErrors.push(String(error).slice(0, 1000));
  } finally {
    await context.close();
    await browser.close();
  }
  let homeBrowser;
  try {
    homeBrowser = await chromium.launch({ headless: true });
    const homeContext = await homeBrowser.newContext({ locale: 'es-AR' });
    const homePage = await homeContext.newPage();
    // Capture the three official Coto surfaces independently: live products/prices,
    // discount calendar, and flyer catalogue. A failure in one must not hide the others.
    offerProductsCapture = await captureCotoOfferProducts(homePage, OUTPUT_DIR, COTO_OFFER_PRODUCTS_URL);
    homepageCapture = await captureCotoHomepage(homePage, OUTPUT_DIR, 'https://www.coto.com.ar/?locale=es_AR');
    await homePage.goto(COTO_CATALOGS_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await homePage.waitForTimeout(8000);
    catalogCapture = await captureCotoHomepage(homePage, OUTPUT_DIR, COTO_CATALOGS_URL);
    await homeContext.close();
  } catch (error) { navigationErrors.push('homepage_or_catalog_capture: ' + String(error).slice(0, 500)); }
  finally { if (homeBrowser) await homeBrowser.close(); }

  const capturedViews = results.filter(result => result.status === 'captured_candidate').length;
  const promotionCandidates = results.reduce((sum, result) => sum + result.cards.length, 0);
  const legalReferences = [...new Map(results.flatMap(result => result.legalReferences)
    .map(item => [item.url, item])).values()];

  // If Coto blocks the interactive discounts page, use the retailer's own
  // published legal index as a separately labelled fallback. This does not
  // pretend that weekday/channel carousel views were captured.
  const fallback = capturedViews === 0 ? await captureCotoFallback() : {
    captureStatus: 'not_needed', documents: [], interpretedCandidates: [], legalReferences: [], attempts: [],
  };
  const report = {
    retailer: 'Coto', sourceUrl: SOURCE_URL, capturedAt: new Date().toISOString(),
    homepageCapture,
    catalogCapture,
    offerProductsCapture,
    expectedViews: DAYS.length * CHANNELS.length,
    selectedViews: results.filter(result => result.daySelected && result.channelSelected).length,
    capturedViews,
    calendarPromotionCandidates: promotionCandidates,
    fallbackPromotionCandidates: fallback.interpretedCandidates.length,
    promotionCandidates: promotionCandidates + fallback.interpretedCandidates.length,
    legalReferences: [...new Map([...legalReferences, ...fallback.legalReferences].map(item => [item.url, item])).values()],
    calculatorEligible: false,
    ...classifyCotoCapture({
      expectedViews: DAYS.length * CHANNELS.length,
      capturedViews,
      homepageImages: homepageCapture?.imagePromotionCount ?? 0,
      catalogImages: catalogCapture?.imagePromotionCount ?? 0,
    }),
    // Legal fallback text is useful evidence, but it cannot turn a failed
    // weekday calendar or missing flyer images into a successful flyer capture.
    calendarCaptureStatus: capturedViews >= DAYS.length * CHANNELS.length ? 'complete' : capturedViews > 0 ? 'partial' : 'failed',
    documents: fallback.documents,
    interpretedCandidates: fallback.interpretedCandidates,
    fallbackCaptureStatus: fallback.captureStatus,
    fallbackAttempts: fallback.attempts,
    fallbackLegalReferences: fallback.legalReferences,
    fallbackFailure: fallback.failure ?? null,
    failures: navigationErrors.map(error => ({ error })),
    results, navigationErrors,
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions-result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    capturedViews: report.capturedViews, expectedViews: report.expectedViews,
    promotionCandidates: report.promotionCandidates, legalReferences: report.legalReferences.length,
    navigationErrors: report.navigationErrors.length, captureStatus: report.captureStatus,
  }, null, 2));
  if (report.captureStatus !== 'complete') process.exitCode = 1;
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  collectCotoPromotions().catch(error => { console.error(error); process.exitCode = 1; });
}
