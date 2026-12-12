import { readFile } from 'node:fs/promises';
import path from 'node:path';

const outputDir = process.env.OUTPUT_DIR ?? 'official-source-evidence';
const payloadPath = path.join(outputDir, 'promotion-ingest-payload.json');
const apiBase = (process.env.COMPARADOR_API_BASE_URL ?? '').replace(/\\/+$/, '');
const tokenRequestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const tokenRequestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;

if (!apiBase) throw new Error('Falta COMPARADOR_API_BASE_URL.');
if (!tokenRequestUrl || !tokenRequestToken) {
  throw new Error('GitHub Actions no entregó credenciales OIDC. Verificar permissions: id-token: write.');
}

const payload = JSON.parse(await readFile(payloadPath, 'utf8'));
const promotions = Array.isArray(payload.promotions) ? payload.promotions : [];
if (promotions.length === 0) {
  console.log(JSON.stringify({
    status: 'nothing_to_ingest',
    pendingCandidates: 0,
    note: 'No se detectaron candidatos con fuente HTTPS. No se envió una carga vacía.',
  }, null, 2));
  process.exit(0);
}

const tokenUrl = new URL(tokenRequestUrl);
tokenUrl.searchParams.set('audience', 'comparador-promotions-ingest');
const tokenResponse = await fetch(tokenUrl, {
  headers: { authorization: `Bearer ${tokenRequestToken}`, accept: 'application/json' },
  signal: AbortSignal.timeout(15000),
});
if (!tokenResponse.ok) {
  throw new Error(`No se pudo solicitar el token OIDC: HTTP ${tokenResponse.status}.`);
}
const tokenBody = await tokenResponse.json();
if (typeof tokenBody.value !== 'string' || !tokenBody.value) {
  throw new Error('GitHub devolvió una respuesta OIDC sin token.');
}

const endpoint = new URL('/actualizar-promos', apiBase);
let accepted = 0;
for (let offset = 0; offset < promotions.length; offset += 200) {
  const batch = promotions.slice(offset, offset + 200);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${tokenBody.value}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({ promotions: batch }),
    signal: AbortSignal.timeout(30000),
  });
  const responseText = await response.text();
  let result;
  try { result = JSON.parse(responseText); }
  catch { result = { raw: responseText.slice(0, 1000) }; }
  if (!response.ok || result.status !== 'accepted_for_review') {
    throw new Error(`La API rechazó la carga D1 (HTTP ${response.status}): ${JSON.stringify(result)}`);
  }
  accepted += Number(result.received ?? 0);
}

if (accepted !== promotions.length) {
  throw new Error(`La API aceptó ${accepted} de ${promotions.length} candidatos; se esperaba una aceptación completa.`);
}
console.log(JSON.stringify({
  status: 'accepted_for_review',
  pendingCandidates: accepted,
  published: 0,
  endpoint: endpoint.toString(),
  note: 'La API guarda candidatos pendientes; no activa promociones ni los publica al calculador.',
}, null, 2));
