import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const execFileAsync = promisify(execFile);
const safeText = (value = '') => String(value).replace(/\s+/g, ' ').trim();

async function normalizeImage(inputPath, outputPath) {
  const args = [inputPath + '[0]', '-auto-orient', '-strip', '-resize', '2400x2400>', outputPath];
  try {
    await execFileAsync('convert', args, { timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    await execFileAsync('magick', args, { timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
  }
}

async function ocrNormalizedPng(pngPath, timeout = 30000) {
  const { stdout, stderr } = await execFileAsync(
    'tesseract',
    [pngPath, 'stdout', '-l', 'spa+eng', '--psm', '6'],
    { timeout, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
  );
  return { text: safeText(stdout), stderr: safeText(stderr).slice(0, 1200) || null };
}

export async function runImageOcr(imagePath, contentType = null) {
  const normalizedType = String(contentType ?? '').split(';', 1)[0].trim().toLowerCase();
  if (normalizedType && !normalizedType.startsWith('image/') && normalizedType !== 'application/octet-stream') {
    return { status: 'skipped_not_image', text: '', error: null, diagnostics: { contentType: normalizedType } };
  }
  const directory = await mkdtemp(path.join(os.tmpdir(), 'comparador-ocr-'));
  const normalizedPath = path.join(directory, 'normalized.png');
  try {
    await normalizeImage(imagePath, normalizedPath);
    const result = await ocrNormalizedPng(normalizedPath);
    return {
      status: result.text ? 'completed' : 'empty_result',
      text: result.text,
      error: null,
      diagnostics: { contentType: normalizedType || null, normalized: true, stderr: result.stderr },
    };
  } catch (error) {
    const details = error && typeof error === 'object' ? error : {};
    const stderr = typeof details.stderr === 'string' ? details.stderr : '';
    const stdout = typeof details.stdout === 'string' ? details.stdout : '';
    return {
      status: details.killed ? 'timeout' : 'failed',
      text: safeText(stdout),
      error: error instanceof Error ? error.message : String(error),
      diagnostics: {
        exitCode: Number.isInteger(details.code) ? details.code : null,
        signal: details.signal ?? null,
        killed: Boolean(details.killed),
        stderr: safeText(stderr).slice(0, 2000) || null,
      },
    };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runPdfOcr(pdfPath, maxPages = 500) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'comparador-pdf-ocr-'));
  const prefix = path.join(directory, 'page');
  const pages = [];
  const pageLimit = Math.max(1, Math.min(1000, Number(maxPages) || 1));
  let totalPages = null;
  try {
    try {
      const info = await execFileAsync('pdfinfo', [pdfPath], { timeout: 15000, maxBuffer: 1024 * 1024, encoding: 'utf8' });
      totalPages = Number(info.stdout.match(/^Pages:\s+(\d+)/m)?.[1]) || null;
    } catch {
      // Page count remains unknown; the configured cap is still enforced and reported.
    }
    await execFileAsync('pdftoppm', [
      '-f', '1', '-l', String(pageLimit),
      '-r', '150', '-png', pdfPath, prefix,
    ], { timeout: 10 * 60 * 1000, maxBuffer: 2 * 1024 * 1024 });
    const files = (await readdir(directory))
      .filter((name) => name.endsWith('.png'))
      .sort((a, b) => Number(a.match(/-(\d+)\.png$/)?.[1] ?? 0) - Number(b.match(/-(\d+)\.png$/)?.[1] ?? 0));
    for (const file of files) {
      const result = await runImageOcr(path.join(directory, file), 'image/png');
      pages.push({ page: Number(file.match(/-(\d+)\.png$/)?.[1] ?? pages.length + 1), status: result.status, text: result.text, error: result.error ?? null });
    }
    const text = pages.map((item) => item.text).filter(Boolean).join('\n');
    const failedPages = pages.filter((item) => !['completed', 'empty_result'].includes(item.status)).length;
    const pageLimitReached = totalPages !== null ? totalPages > pages.length : pages.length >= pageLimit;
    const status = failedPages > 0
      ? 'partial'
      : pageLimitReached
        ? 'partial'
        : text.trim() ? 'completed' : 'empty_result';
    return {
      status,
      text,
      pagesProcessed: pages.length,
      totalPages,
      pagesRemaining: totalPages === null ? null : Math.max(0, totalPages - pages.length),
      pageLimitReached,
      failedPages,
      diagnostics: pages.map(({ page, status: pageStatus, error }) => ({ page, status: pageStatus, error })),
    };
  } catch (error) {
    return {
      status: error?.killed ? 'timeout' : 'failed',
      text: pages.map((item) => item.text).filter(Boolean).join('\n'),
      pagesProcessed: pages.length,
      totalPages,
      pagesRemaining: totalPages === null ? null : Math.max(0, totalPages - pages.length),
      pageLimitReached: totalPages !== null ? totalPages > pages.length : pages.length >= pageLimit,
      error: error instanceof Error ? error.message : String(error),
      diagnostics: pages.map(({ page, status, error: pageError }) => ({ page, status, error: pageError })),
    };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

export function extractImageReferences(html, pageUrl) {
  const found = [];
  const markup = String(html ?? '');
  const tags = markup.match(/<(?:img|source|[^>]+)\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const attrs = {};
    for (const match of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
    }
    const candidates = [attrs.src, attrs['data-src'], attrs['data-original'], attrs['data-lazy-src'], attrs['data-bg'], attrs['data-background'], attrs['data-image'], attrs['data-image-url']];
    if (tag.toLowerCase().startsWith('<meta') && /og:image|twitter:image/i.test(attrs.property ?? attrs.name ?? '')) candidates.push(attrs.content);
    for (const entry of [attrs.srcset, attrs['data-srcset']]) {
      if (entry) candidates.push(...entry.split(',').map((part) => part.trim().split(/\s+/)[0]));
    }
    const styles = [attrs.style ?? '', tag.match(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.[1] ?? tag.match(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.[2] ?? ''].join(' ');
    for (const match of styles.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) candidates.push(match[1]);
    const alt = attrs.alt ?? attrs.title ?? '';
    for (const candidate of candidates.filter(Boolean)) {
      try {
        const url = new URL(String(candidate).replace(/\\\//g, '/'), pageUrl);
        if (url.protocol !== 'https:' || /\.svg(?:$|[?#])/i.test(url.pathname)) continue;
        found.push({ url: url.href, alt: alt.slice(0, 240) });
      } catch { /* Ignore malformed image URLs. */ }
    }
  }
  // CSS banner backgrounds are often absent from img/src attributes.
  // Scan inline style blocks and captured stylesheet text as well.
  const cssUrlPattern = /url\\(\\s*['"]?([^'")]+)['"]?\\s*\\)/gi;
  for (const match of markup.matchAll(cssUrlPattern)) {
    try {
      const url = new URL(String(match[1]).replace(/\\\\\\//g, '/'), pageUrl);
      if (url.protocol === 'https:' && !/\\.svg(?:$|[?#])/i.test(url.pathname)) {
        found.push({ url: url.href, alt: 'css_background_image' });
      }
    } catch { /* Ignore invalid CSS asset references. */ }
  }
  return [...new Map(found.map((item) => [item.url, item])).values()];
}
