import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const base = 'https://www.coto.com.ar';
const paths = ['/', '/sitios/c2', '/legales/', '/legales/index.html'];
const outDir = path.resolve(process.env.OUTPUT_DIR || 'official-source-evidence/coto-http-diagnostic');

function cleanHtml(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, ' ').trim();
}

function collectLinks(html) {
  const found = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = match[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    const text = cleanHtml(match[2]);
    if (href && /legal|condicion|termin|consulte|bases/i.test(href + ' ' + text)) {
      found.push({ text: text.slice(0, 240), href: new URL(href, base).href });
    }
  }
  return [...new Map(found.map(item => [item.href, item])).values()];
}

function collectScripts(html) {
  const found = [];
  for (const match of html.matchAll(/<script\\b([^>]*)>/gi)) {
    const src = match[1].match(/\\bsrc\\s*=\\s*["']([^"']+)["']/i)?.[1];
    if (src) found.push(new URL(src, base).href);
  }
  return [...new Set(found)];
}

function collectImages(html) {
  const found = [];
  for (const match of html.matchAll(/<img\b([^>]*)>/gi)) {
    const attrs = match[1];
    const src = attrs.match(/\b(?:src|data-src)\s*=\s*["']([^"']+)["']/i)?.[1];
    const alt = attrs.match(/\balt\s*=\s*["']([^"']*)["']/i)?.[1] || '';
    if (src) found.push({ src: new URL(src, base).href, alt: alt.slice(0, 200) });
  }
  return [...new Map(found.map(item => [item.src, item])).values()];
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
    record.legalLinks = collectLinks(html);
    record.images = collectImages(html);
    record.promotionTextMatches = (text.match(/\b(?:\d{1,2}\s*%\s*de\s*descuento|cuotas?\s*sin\s*inter[eé]s|mercado\s*pago)\b/gi) || []).length;
    await writeFile(path.join(outDir, route === '/' ? 'home.html' : route.replaceAll('/', '_') + '.html'), html);
  } catch (error) {
    record.error = String(error).slice(0, 1000);
  }
  results.push(record);
}
const report = {
  retailer: 'Coto',
  method: 'plain HTTP GET using Node fetch; no browser impersonation, proxy rotation, CAPTCHA bypass or access-control evasion',
  fetchedAt: new Date().toISOString(),
  routes: results,
  usableRoutes: results.filter(item => item.status >= 200 && item.status < 300 && !item.softError && item.htmlBytes > 1000).length
};
await writeFile(path.join(outDir, 'coto-http-diagnostic.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  usableRoutes: report.usableRoutes,
  routes: results.map(({url,status,finalUrl,htmlBytes,softError,legalLinks,images,promotionTextMatches,error}) =>
    ({url,status,finalUrl,htmlBytes,softError,legalLinks:legalLinks?.length,images:images?.length,promotionTextMatches,error}))
}, null, 2));
if (report.usableRoutes === 0) process.exitCode = 1;
