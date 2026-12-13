import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE_URL = 'https://www.coto.com.ar';
const PROMOTIONS_URL = BASE_URL + '/rest/model/atg/actors/cProfileActor/getPromocionesMulticanal?enviroment=ag';
const IMAGE_BASE = 'https://static.cotodigital3.com.ar/sitios/cdigi/static/content/images/nuevositio/bancos/';
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'output');
const DAYS = [
  { name: 'Domingo', id: 1 }, { name: 'Lunes', id: 2 }, { name: 'Martes', id: 3 },
  { name: 'Miércoles', id: 4 }, { name: 'Jueves', id: 5 }, { name: 'Viernes', id: 6 },
  { name: 'Sábado', id: 7 },
];
const CHANNELS = [
  { key: 'promocionesDigitales', name: 'Online', isDigital: true },
  { key: 'promocionesSucursalesFisicas', name: 'Sucursales', isDigital: false },
];

export function normalizeText(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

function parseISODate(value, fieldName) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) throw new Error(fieldName + ' debe tener formato AAAA-MM-DD');
  const date = new Date(value + 'T00:00:00.000Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error(fieldName + ' no es una fecha válida: ' + value);
  return date;
}

export function buildDateSchedule(from, to) {
  const start = parseISODate(from, 'COTO_DATE_FROM');
  const end = parseISODate(to, 'COTO_DATE_TO');
  if (end < start) throw new Error('COTO_DATE_TO no puede ser anterior a COTO_DATE_FROM');
  const days = [];
  for (let timestamp = start.getTime(); timestamp <= end.getTime(); timestamp += 86400000) {
    const date = new Date(timestamp);
    const weekdayId = date.getUTCDay() + 1;
    const day = DAYS.find(item => item.id === weekdayId);
    days.push({ selectedDate: date.toISOString().slice(0, 10), day: day.name, weekdayId });
    if (days.length > 7) throw new Error('Coto muestra una ventana semanal: cada ejecución debe cubrir como máximo siete días');
  }
  return days;
}

function htmlToText(html = '') {
  return String(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ').trim();
}

function promotionDays(promotion) {
  return Array.isArray(promotion?.dias) ? promotion.dias.map(day => ({
    id: Number(day.id), name: normalizeText(day.descripcion),
  })).filter(day => Number.isInteger(day.id) && day.id >= 1 && day.id <= 7) : [];
}

export function groupPromotionsByDayAndChannel(payload, schedule) {
  const result = [];
  for (const entry of schedule) {
    for (const channel of CHANNELS) {
      const source = payload?.result?.[channel.key] ?? [];
      const cards = source.filter(promotion =>
        promotionDays(promotion).some(day => day.id === entry.weekdayId)
      ).map(promotion => ({
        retailer: 'Coto',
        promotionId: String(promotion.id ?? ''),
        date: entry.selectedDate,
        day: entry.day,
        weekdayId: entry.weekdayId,
        channel: channel.name,
        isDigital: channel.isDigital,
        title: normalizeText(promotion.textoDescuento),
        description: normalizeText(promotion.descripcion),
        conditionsSummary: normalizeText(promotion.observacion),
        daysValidity: normalizeText(promotion.diasVigencia),
        days: promotionDays(promotion),
        bankId: promotion.banco ?? null,
        paymentFormId: promotion.formaPago ?? null,
        iconFile: promotion.icono ?? null,
        imageUrl: promotion.icono ? new URL(promotion.icono, IMAGE_BASE).href : null,
        legalLabel: normalizeText(promotion.labelTerminos),
        legalUrlFromCard: promotion.urlTerminos ?? null,
        legalReference: BASE_URL + '/terminos-descuentos',
        legalMatchStatus: 'pending_matching_against_official_terms',
        sourceRecord: promotion,
        calculatorEligible: false,
      }));
      result.push({
        selectedDate: entry.selectedDate, day: entry.day, weekdayId: entry.weekdayId,
        channel: channel.name, cardCount: cards.length, cards,
        status: 'captured_from_official_coto_service',
      });
    }
  }
  return result;
}

async function fetchText(url) {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(45000) });
  const body = await response.text();
  return { url, finalUrl: response.url, httpStatus: response.status, contentType: response.headers.get('content-type'), body };
}

async function savePromotionImages(cards) {
  const unique = [...new Map(cards.filter(card => card.imageUrl).map(card => [card.imageUrl, card])).values()];
  const results = new Map();
  const imageDir = path.join(OUTPUT_DIR, 'images');
  await mkdir(imageDir, { recursive: true });
  for (const card of unique) {
    try {
      const response = await fetch(card.imageUrl, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.startsWith('image/')) throw new Error('Respuesta no es imagen: ' + contentType);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!bytes.length) throw new Error('Imagen vacía');
      const safeName = path.basename(new URL(card.imageUrl).pathname).replace(/[^a-zA-Z0-9._-]/g, '_');
      await writeFile(path.join(imageDir, safeName), bytes);
      results.set(card.imageUrl, { status: 'captured', contentType, bytes: bytes.length, localPath: 'images/' + safeName });
    } catch (error) {
      results.set(card.imageUrl, { status: 'failed', error: String(error).slice(0, 400) });
    }
  }
  return cards.map(card => ({ ...card, imageCapture: card.imageUrl ? results.get(card.imageUrl) : { status: 'missing_icon' } }));
}

export async function collectCotoPromotions() {
  const argentinaToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
  const from = process.env.COTO_DATE_FROM || argentinaToday;
  const defaultEnd = new Date(from + 'T00:00:00.000Z');
  defaultEnd.setUTCDate(defaultEnd.getUTCDate() + 6);
  const to = process.env.COTO_DATE_TO || defaultEnd.toISOString().slice(0, 10);
  const schedule = buildDateSchedule(from, to);
  await mkdir(OUTPUT_DIR, { recursive: true });

  const apiResponse = await fetchText(PROMOTIONS_URL);
  if (apiResponse.httpStatus !== 200) throw new Error('Servicio oficial de promociones de Coto respondió HTTP ' + apiResponse.httpStatus);
  let payload;
  try { payload = JSON.parse(apiResponse.body); }
  catch { throw new Error('El servicio oficial de Coto no devolvió JSON válido'); }
  if (String(payload?.codigoError) !== '0' || !Array.isArray(payload?.result?.promocionesDigitales) ||
      !Array.isArray(payload?.result?.promocionesSucursalesFisicas)) {
    throw new Error('La respuesta oficial de Coto no contiene las dos listas de promociones esperadas');
  }

  const rawDigital = payload.result.promocionesDigitales;
  const rawStores = payload.result.promocionesSucursalesFisicas;
  const snapshots = groupPromotionsByDayAndChannel(payload, schedule);
  const allCards = snapshots.flatMap(snapshot => snapshot.cards);
  const capturedCards = await savePromotionImages(allCards);
  let cursor = 0;
  for (const snapshot of snapshots) {
    snapshot.cards = capturedCards.slice(cursor, cursor + snapshot.cards.length);
    cursor += snapshot.cards.length;
  }

  let legalDocuments = [];
  const legalCapturePath = path.join(OUTPUT_DIR, 'coto-legal-browser.json');
  try {
    const browserCapture = JSON.parse(await readFile(legalCapturePath, 'utf8'));
    const legalText = normalizeText(browserCapture.text || '');
    const legalCards = Array.isArray(browserCapture.cards) ? browserCapture.cards : [];
    const valid = browserCapture.status === 'captured' && legalText.length > 1000 && legalCards.length > 0;
    legalDocuments = [{
      url: browserCapture.iframeUrl || BASE_URL + '/terminos-descuentos',
      parentUrl: BASE_URL + '/legales/',
      httpStatus: browserCapture.navigationHttpStatus,
      text: legalText,
      textLength: legalText.length,
      html: browserCapture.html || '',
      cards: legalCards,
      legalCardCount: legalCards.length,
      status: valid ? 'captured_candidate' : 'insufficient_content',
      capturedAt: browserCapture.capturedAt || new Date().toISOString(),
      captureMethod: 'official_page_iframe_dom',
    }];
  } catch (error) {
    legalDocuments = [{
      url: BASE_URL + '/terminos-descuentos',
      parentUrl: BASE_URL + '/legales/',
      status: 'navigation_error',
      error: 'No se pudo leer coto-legal-browser.json: ' + String(error).slice(0, 400),
    }];
  }

  const cardsWithImage = capturedCards.filter(card => card.imageCapture?.status === 'captured').length;
  const cardsMissingImage = capturedCards.length - cardsWithImage;
  const legalCaptured = legalDocuments.filter(doc => doc.status === 'captured_candidate').length;
  const report = {
    schemaVersion: 2, retailer: 'Coto', collectionMethod: 'official_multichannel_promotions_service',
    sourceUrl: PROMOTIONS_URL, capturedAt: new Date().toISOString(),
    dateFrom: from, dateTo: to, dateSchedule: schedule,
    rawDigitalPromotionCount: rawDigital.length,
    rawStorePromotionCount: rawStores.length,
    rawPromotionCount: rawDigital.length + rawStores.length,
    expectedViews: schedule.length * CHANNELS.length,
    capturedViews: snapshots.length,
    promotionCardsByDateAndChannel: snapshots.reduce((sum, item) => sum + item.cardCount, 0),
    uniquePromotionCards: new Set(capturedCards.map(card => card.channel + ':' + card.promotionId)).size,
    cardsWithImage, cardsMissingImage, legalDocumentsCaptured: legalCaptured,
    legalAssociation: 'Coto API records do not provide an individual legal URL. The official /legales/ page loads the complete terms inside a same-origin iframe; the captured legal cards are retained separately for matching and verification.',
    legalDocuments, snapshots,
    calculatorEligible: false,
  };

  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions-raw.json'), JSON.stringify(payload, null, 2));
  await writeFile(path.join(OUTPUT_DIR, 'coto-promotions.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(OUTPUT_DIR, 'coto-terms-text.json'), JSON.stringify(legalDocuments, null, 2));

  console.log(JSON.stringify({
    dateFrom: from, dateTo: to,
    officialApiHttpStatus: apiResponse.httpStatus,
    rawDigitalPromotionCount: rawDigital.length,
    rawStorePromotionCount: rawStores.length,
    expectedViews: report.expectedViews, capturedViews: report.capturedViews,
    promotionCardsByDateAndChannel: report.promotionCardsByDateAndChannel,
    uniquePromotionCards: report.uniquePromotionCards,
    cardsWithImage, cardsMissingImage, legalDocumentsCaptured: legalCaptured,
  }, null, 2));

  if (report.capturedViews !== report.expectedViews || report.rawPromotionCount === 0 ||
      cardsMissingImage > 0 || legalCaptured === 0 || (legalDocuments[0]?.legalCardCount ?? 0) === 0) process.exitCode = 1;
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  collectCotoPromotions().catch(error => { console.error(error); process.exitCode = 1; });
}
