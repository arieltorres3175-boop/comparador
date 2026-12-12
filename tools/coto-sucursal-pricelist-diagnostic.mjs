import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://www.coto.com.ar';
const BRANCHES_URL = `${BASE}/sucursales/`;
const PRICE_LIST_URL = id => `${BASE}/appcotows/preciosleyqr/pricelist_${id}.html`;
const OUTPUT_DIR = path.resolve(process.env.OUTPUT_DIR || 'coto-sucursal-pricelist-diagnostic');
const REQUEST_TIMEOUT_MS = 20000;
const PAUSE_MS = 1200;

// Probe only known official branch IDs first. Expand only after the format is confirmed.
const PRIORITY_BRANCH_IDS = (process.env.COTO_BRANCH_IDS || '185,199,215')
  .split(',').map(value => value.trim()).filter(value => /^\d{1,4}$/.test(value));

function htmlText(value = '') {
  return String(value)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ').trim();
}

function extractOfficialBranches(html) {
  const branches = [];
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map(cell => htmlText(cell[1]));
    if (cells.length < 3) continue;
    const id = cells[0].match(/^\d{1,4}$/)?.[0];
    if (!id) continue;
    branches.push({ id, name: cells[1], address: cells[2], source: BRANCHES_URL });
  }
  return [...new Map(branches.map(branch => [branch.id, branch])).values()];
}

function inspectPriceList(html, finalUrl, httpStatus) {
  const text = htmlText(html);
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
  const branchMatch = text.match(/Sucursal\s+(\d+)\s*[-–]\s*([^|]{2,80})/i);
  const rowMatches = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  const productRows = rowMatches.filter(row => {
    const cells = [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map(cell => htmlText(cell[1]));
    return cells.length >= 4 && /^\d+$/.test(cells[0]) &&
      /\$\s*[\d.,]+/.test(cells.join(' '));
  });
  const blocked = /web page blocked|access denied|captcha|request blocked|no pudimos completar tu solicitud/i.test(text);
  const notFound = /404|no encontrada|página no encontrada|page not found/i.test(text) &&
    !/precios de productos de la canasta básica/i.test(text);
  const identityValid = /precios de productos de la canasta básica/i.test(text) &&
    Boolean(branchMatch);
  return {
    httpStatus, finalUrl, title: htmlText(title),
    declaredBranchId: branchMatch?.[1] || null,
    declaredBranchName: branchMatch?.[2]?.trim() || null,
    productRowCount: productRows.length,
    pageSha256: createHash('sha256').update(html).digest('hex'),
    classification: blocked ? 'blocked_or_challenge'
      : notFound ? 'not_found'
      : httpStatus < 200 || httpStatus >= 300 ? 'http_error'
      : identityValid && productRows.length ? 'valid_official_price_list'
      : identityValid ? 'official_page_without_product_rows'
      : 'unverified_content',
  };
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { response, body: await response.text() };
}

async function main() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const branchFetch = await fetchText(BRANCHES_URL);
  const branchHtml = branchFetch.body;
  const branches = extractOfficialBranches(branchHtml);
  const branchById = new Map(branches.map(branch => [branch.id, branch]));
  const selected = PRIORITY_BRANCH_IDS.map(id => branchById.get(id) || { id, name: null, address: null, source: BRANCHES_URL, listedOnOfficialPage: false })
    .map(branch => ({ ...branch, listedOnOfficialPage: branchById.has(branch.id) }));

  const results = [];
  for (let index = 0; index < selected.length; index += 1) {
    const branch = selected[index];
    if (index > 0) await new Promise(resolve => setTimeout(resolve, PAUSE_MS));
    try {
      const { response, body } = await fetchText(PRICE_LIST_URL(branch.id));
      results.push({
        branch,
        requestedUrl: PRICE_LIST_URL(branch.id),
        ...inspectPriceList(body, response.url, response.status),
      });
    } catch (error) {
      results.push({
        branch, requestedUrl: PRICE_LIST_URL(branch.id),
        classification: 'network_error', error: String(error).slice(0, 500),
      });
    }
  }

  const report = {
    retailer: 'Coto',
    capturedAt: new Date().toISOString(),
    officialBranchDirectory: {
      url: BRANCHES_URL,
      httpStatus: branchFetch.response.status,
      branchCount: branches.length,
      branches,
    },
    probedBranchIds: PRIORITY_BRANCH_IDS,
    results,
    safety: {
      requestsSequential: true,
      pauseBetweenPriceListRequestsMs: PAUSE_MS,
      noAuthentication: true,
      noProxyOrChallengeBypass: true,
      calculatorEligible: false,
    },
  };
  await writeFile(path.join(OUTPUT_DIR, 'coto-sucursal-pricelist-diagnostic.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    branchDirectoryStatus: report.officialBranchDirectory.httpStatus,
    branchCount: report.officialBranchDirectory.branchCount,
    results: results.map(({ branch, requestedUrl, httpStatus, finalUrl, declaredBranchId, declaredBranchName, productRowCount, classification }) =>
      ({ branchId: branch.id, listedOnOfficialPage: branch.listedOnOfficialPage, name: branch.name, requestedUrl, httpStatus, finalUrl, declaredBranchId, declaredBranchName, productRowCount, classification })),
  }, null, 2));
  if (branchFetch.response.status < 200 || branchFetch.response.status >= 300 || !branches.length) {
    throw new Error('Could not verify Coto official branch directory; price-list results are diagnostic only.');
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
