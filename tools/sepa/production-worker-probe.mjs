const base = 'https://comparador-api.arieltorres3175.workers.dev';
const ean = '7790742335609';
const latitude = -34.65;
const longitude = -58.64;
const url = new URL('/sepa/producto', base);
url.search = new URLSearchParams({
  ean,
  lat: String(latitude),
  lng: String(longitude),
  limit: '50',
  offset: '0',
}).toString();

const response = await fetch(url, { signal: AbortSignal.timeout(45000) });
const raw = await response.text();
let payload;
try {
  payload = JSON.parse(raw);
} catch {
  console.error('Worker devolvió una respuesta que no es JSON:', raw.slice(0, 1500));
  process.exit(1);
}

console.log(JSON.stringify({
  endpoint: url.origin + url.pathname,
  httpStatus: response.status,
  source: payload.source ?? null,
  eanRequested: ean,
  eanReturned: payload.ean ?? null,
  product: payload.product ?? null,
  totalBranches: payload.total ?? null,
  returnedBranches: payload.count ?? payload.branches?.length ?? 0,
  cotoBranches: (payload.branches ?? []).filter((b) =>
    /coto/i.test(String(b.retailer ?? '') + ' ' + String(b.retailerLegalName ?? ''))
  ).map((b) => ({
    retailer: b.retailer,
    address: b.address,
    locality: b.locality,
    province: b.province,
    distanceKm: b.distanceKm,
    price: b.price,
    updatedToday: b.sourceUpdatedToday,
    branchId: b.sourceBranchId,
  })),
  sampleBranches: (payload.branches ?? []).slice(0, 8).map((b) => ({
    retailer: b.retailer,
    address: b.address,
    locality: b.locality,
    province: b.province,
    distanceKm: b.distanceKm,
    price: b.price,
    updatedToday: b.sourceUpdatedToday,
  })),
  error: payload.error ?? null,
}, null, 2));

if (!response.ok) process.exit(1);
if (payload.ean !== ean) {
  console.error('El Worker no confirmó el EAN solicitado.');
  process.exit(1);
}
if (!Array.isArray(payload.branches) || payload.branches.length === 0) {
  console.error('El Worker respondió correctamente, pero no devolvió sucursales con datos.');
  process.exit(1);
}
