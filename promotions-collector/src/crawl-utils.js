import { createHash } from 'node:crypto';

export function htmlToPlainText(markup) {
  // Decode entities before stripping tags. Storefront hydration state sometimes
  // embeds escaped HTML; decoding later leaks markup/CSS into the offer parser.
  return String(markup ?? '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, String.fromCharCode(34))
    .replace(/&#39;|&apos;/gi, String.fromCharCode(39))
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, value) => String.fromCodePoint(Number(value)))
    .replace(/&#x([0-9a-f]+);/gi, (_, value) => String.fromCodePoint(parseInt(value, 16)))
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(?:p|div|section|article|li|h[1-6]|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
}

export function isAllowedOfficialHost(candidateUrl, sourceUrl, allowedHosts = []) {
  let candidate;
  let source;
  try {
    candidate = new URL(candidateUrl);
    source = new URL(sourceUrl);
  } catch {
    return false;
  }
  if (candidate.protocol !== 'https:') return false;
  const configured = [source.hostname.replace(/^www\./i, ''), ...allowedHosts]
    .map((host) => String(host).toLowerCase().replace(/^www\./i, ''));
  return configured.some((host) => candidate.hostname.toLowerCase() === host
    || candidate.hostname.toLowerCase().endsWith('.' + host));
}

function normalizeEmbeddedUrl(value) {
  return String(value ?? '')
    .trim()
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .replace(/&#x2f;/gi, '/');
}

export function extractOfficialLinks(html, pageUrl, source, legalPattern) {
  const links = [];
  const rejected = [];
  const add = (candidate, label = '') => {
    const normalized = normalizeEmbeddedUrl(candidate).replace(/^['"]|['"]$/g, '');
    if (!normalized || /^(?:javascript:|data:|mailto:|tel:)/i.test(normalized)) return;
    try {
      const url = new URL(normalized, pageUrl);
      if (url.protocol !== 'https:' || /logout|login|registr|facebook|instagram|youtube|whatsapp|apps\.apple|play\.google/i.test(url.href)) return;
      if (!isAllowedOfficialHost(url.href, source.url, source.allowedHosts ?? [])) {
        rejected.push(url.href);
        return;
      }
      url.hash = '';
      const labelText = String(label).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      legalPattern.lastIndex = 0;
      if (legalPattern.test(labelText + ' ' + url.href)) {
        links.push({ url: url.href, label: labelText.slice(0, 240) });
      }
    } catch {
      // Ignore malformed URLs in untrusted source markup.
    }
  };

  const markup = String(html ?? '');
  const normalizedMarkup = normalizeEmbeddedUrl(markup);
  // Attribute order and quote style vary across official storefronts.
  const anchorPattern = /<a\b([^>]*?)>([\s\S]*?)<\/a\s*>/gi;
  for (const match of markup.matchAll(anchorPattern)) {
    const href = match[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (href) add(href[1] ?? href[2] ?? href[3], match[2]);
  }

  // URLs embedded in JSON, hydration state, script configuration and protocol-relative attributes.
  const embeddedPattern = /(?:https?:\/\/|\/\/)[^"'\s<>]+|\/[^"'\s<>]*\.(?:pdf|html?)(?:\?[^"'\s<>]*)?/gi;
  for (const match of normalizedMarkup.matchAll(embeddedPattern)) {
    add(match[0].replace(/[),;]+$/g, ''), 'embedded_document_reference');
  }
  // Also inspect quoted relative routes without file extensions when descriptive.
  const quotedPathPattern = /["'](\/[^"'\s<>]{1,500})["']/g;
  for (const match of normalizedMarkup.matchAll(quotedPathPattern)) {
    add(match[1], 'embedded_path_reference');
  }

  const unique = [...new Map(links.map((link) => [link.url, link])).values()];
  const uniqueRejected = [...new Set(rejected)];
  return { links: unique, rejectedLinks: uniqueRejected.slice(0, 100), rejectedLinkCount: uniqueRejected.length };
}

export function selectRelevantOfficialLinks(links, limit = 20) {
  const excludedPath = /\/(?:account|mi-cuenta|perfil|login|registrarse|cart|carrito|checkout|contacto|trabaja-con-nosotros|empleos?)(?:\/|$)/i;
  const score = (link) => {
    let url;
    try { url = new URL(link.url); } catch { return -Infinity; }
    if (excludedPath.test(url.pathname)) return -Infinity;
    const value = `${link.label ?? ''} ${link.url ?? ''}`.toLocaleLowerCase('es-AR');
    if (/legal|legales|bases|condiciones|terminos|términos/.test(value)) return 100;
    if (/descuento|promocion|promoción|beneficio|banco|medio.?de.?pago/.test(value)) return 80;
    if (/folleto|catalogo|catálogo|oferta|promo/.test(value)) return 60;
    if (/sucursal|locales/.test(value)) return 30;
    if (/producto|categoria|categoría|almacen|almacén|bebidas|limpieza/.test(value)) return -80;
    return 0;
  };
  const maximum = Math.max(0, Math.floor(Number(limit) || 0));
  return links.map((link, index) => ({ link, index, score: score(link) }))
    .filter((item) => item.score >= 60)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, maximum)
    .map((item) => item.link);
}

export async function readBoundedResponse(response, maxBytes) {
  if (!response.body) return { bytes: new Uint8Array(), truncated: false };
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        if (remaining > 0) chunks.push(value.subarray(0, remaining));
        total = maxBytes;
        truncated = true;
        await reader.cancel('Document size limit reached');
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try { reader.releaseLock(); } catch { /* no-op */ }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, truncated };
}

export async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(items.length, Math.floor(concurrency) || 1));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }));
  return results;
}


/**
 * Some sites expose weekday-looking controls that do not actually change the
 * rendered offers. Identical visible text is not proof of a different filter
 * state, so interpret it once without assigning a selected weekday.
 */
export function deduplicateRenderedEvidenceStates(states = []) {
  const groups = new Map();
  for (const state of states) {
    const visibleText = htmlToPlainText(state.html);
    const fingerprint = createHash('sha256').update(visibleText).digest('hex');
    if (!groups.has(fingerprint)) groups.set(fingerprint, []);
    groups.get(fingerprint).push({ ...state, fingerprint });
  }
  const unique = [];
  let suppressed = 0;
  for (const group of groups.values()) {
    if (group.length === 1) {
      const { fingerprint, ...state } = group[0];
      unique.push(state);
      continue;
    }
    suppressed += group.length - 1;
    const first = group[0];
    unique.push({
      ...first,
      label: 'unchanged_rendered_state:' + group.map((item) => item.label).filter(Boolean).join('|'),
      selectedWeekday: null,
      duplicateStateCount: group.length,
      duplicateStateLabels: group.map((item) => item.label).filter(Boolean),
    });
  }
  return { states: unique, suppressedDuplicateCount: suppressed };
}
