export function isAllowedOfficialHost(candidateUrl, sourceUrl, allowedHosts = []) {
  let candidate; let source;
  try { candidate = new URL(candidateUrl); source = new URL(sourceUrl); } catch { return false; }
  if (candidate.protocol !== 'https:') return false;
  const configured = [source.hostname.replace(/^www\\./i, ''), ...allowedHosts].map((host) => String(host).toLowerCase().replace(/^www\\./i, ''));
  return configured.some((host) => candidate.hostname.toLowerCase() === host || candidate.hostname.toLowerCase().endsWith('.' + host));
}

export function extractOfficialLinks(html, pageUrl, source, legalPattern) {
  const links = []; const rejected = [];
  const anchorPattern = /<a\\b[^>]*href\\s*=\\s*[\"']([^\"']+)[\"'][^>]*>([\\s\\S]*?)<\\/a>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    const href = match[1].trim();
    const label = match[2].replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
    if (!legalPattern.test(label + ' ' + href)) continue;
    try {
      const url = new URL(href, pageUrl);
      if (!isAllowedOfficialHost(url.href, source.url, source.allowedHosts ?? [])) { rejected.push(url.href); continue; }
      if (/logout|login|registr|facebook|instagram|youtube|whatsapp|mailto:|apps\\.apple|play\\.google/i.test(url.href)) continue;
      url.hash = '';
      links.push({ url: url.href, label });
    } catch { /* Ignore malformed links; retain the parent page as evidence. */ }
  }
  const unique = [...new Map(links.map((link) => [link.url, link])).values()];
  return { links: unique, rejectedLinks: rejected.slice(0, 25), rejectedLinkCount: rejected.length };
}

export async function readBoundedResponse(response, maxBytes) {
  if (!response.body) return { bytes: new Uint8Array(), truncated: false };
  const reader = response.body.getReader();
  const chunks = []; let total = 0; let truncated = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        if (remaining > 0) chunks.push(value.subarray(0, remaining));
        total = maxBytes; truncated = true;
        await reader.cancel('Document size limit reached');
        break;
      }
      chunks.push(value); total += value.byteLength;
    }
  } finally { try { reader.releaseLock(); } catch { /* no-op */ } }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes, truncated };
}

export async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length); let nextIndex = 0;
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