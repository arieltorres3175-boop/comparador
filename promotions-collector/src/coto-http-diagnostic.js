import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const base = 'https://www.coto.com.ar';
const paths = ['/', '/sitios/c2', '/rest/model/atg/actors/cProfileActor/getPromocionesMulticanal?enviroment=ag', '/legales/', '/legales/index.html'];
const outDir = path.resolve(process.env.OUTPUT_DIR || 'official-source-evidence/coto-http-diagnostic');

function cleanHtml(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, ' ').trim();
}
function collectScripts(html) {
  return [...new Set([...html.matchAll(/<script\b([^>]*)>/gi)]
    .map(match => match[1].match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1])
    .filter(Boolean).map(src => new URL(src, base).href))];
}
function collectImages(html) {
  return [...new Map([...html.matchAll(/<img\b([^>]*)>/gi)].map(match => {
    const src = match[1].match(/\b(?:src|data-src)\s*=\s*["']([^"']+)["']/i)?.[1];
    const alt = match[1].match(/\balt\s*=\s*["']([^"']*)["']/i)?.[1] || '';
    return src ? [new URL(src, base).href, { src: new URL(src, base).href, alt }] : null;
  }).filter(Boolean)).values()];
}
await mkdir(outDir, { recursive: true });
const results = [];
for (const route of paths) {
  const url = new URL(route, base).href;
  const record = { url, fetchedAt: new Date().toISOString() };
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
    const html = await response.text();
    const text = cleanHtml(html);
    record.status = response.status;
    record.finalUrl = response.url;
    record.contentType = response.headers.get('content-type');
    record.htmlBytes = Buffer.byteLength(html);
    record.title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, '').trim() || '';
    record.textSample = text.slice(0, 1200);
    record.softError = /no pudimos completar tu solicitud|intentá nuevamente|access denied|temporarily unavailable/i.test(text);
    if ((record.contentType || '').includes('json') || /^[\\s]*[\\[{]/.test(html)) {
      try {
        const payload = JSON.parse(html);
        const result = payload?.result ?? payload;
        record.jsonKeys = Object.keys(result || {});
        record.digitalPromotionCount = result?.promocionesDigitales?.length ?? null;
        record.storePromotionCount = result?.promocionesSucursalesFisicas?.length ?? null;
        record.sampleDigitalPromotion = result?.promocionesDigitales?.[0] ?? null;
        record.sampleStorePromotion = result?.promocionesSucursalesFisicas?.[0] ?? null;
      } catch { record.jsonParseError = 'La respuesta parece JSON pero no pudo interpretarse'; }
    }
    record.images = collectImages(html);
    record.scripts = collectScripts(html);
    record.scriptAssets = [];
    if (route === '/' || route === '/sitios/c2') {
      for (const scriptUrl of record.scripts.slice(0, 20)) {
        try {
          const assetResponse = await fetch(scriptUrl, { redirect: 'follow', signal: AbortSignal.timeout(20000) });
          const asset = await assetResponse.text();
          const apiReferences = [...new Set(asset.match(/(?:https?:\/\/[^"' \s]+)?\/(?:api|graphql|rest|promociones|descuentos)[^"' \s<>]*/gi) || [])].slice(0, 60);
          record.scriptAssets.push({
            url: scriptUrl, status: assetResponse.status, bytes: Buffer.byteLength(asset),
            apiReferences, promotionRelated: /promoci[oó]n|descuento|legal|carousel|swiper/i.test(asset)
          });
          await writeFile(path.join(outDir, 'asset-' + record.scriptAssets.length + '.js'), asset);
        } catch (error) {
          record.scriptAssets.push({ url: scriptUrl, error: String(error).slice(0, 300) });
        }
      }
    }
    await writeFile(path.join(outDir, route === '/' ? 'home.html' : route.replace(/[/?=&]/g, '_') + '.html'), html);
  } catch (error) {
    record.error = String(error).slice(0, 1000);
  }
  results.push(record);
}
const report = {
  retailer: 'Coto',
  method: 'Plain HTTP GET to public official URLs; no browser impersonation, proxy rotation, CAPTCHA bypass or access-control evasion',
  fetchedAt: new Date().toISOString(),
  routes: results,
  usableRoutes: results.filter(item => item.status >= 200 && item.status < 300 && !item.softError && item.htmlBytes > 1000).length
};
await writeFile(path.join(outDir, 'coto-http-diagnostic.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  usableRoutes: report.usableRoutes,
  routes: results.map(({url,status,finalUrl,htmlBytes,softError,scripts,scriptAssets,images,error}) =>
    ({url,status,finalUrl,htmlBytes,softError,scripts:scripts?.length,scriptAssets:scriptAssets?.length,images:images?.length,apiReferences:scriptAssets?.flatMap(x=>x.apiReferences||[]).length,error}))
}, null, 2));
if (report.usableRoutes === 0) process.exitCode = 1;
