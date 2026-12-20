import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOfficialLinks, htmlToPlainText, isAllowedOfficialHost, mapWithConcurrency, selectRelevantOfficialLinks } from '../src/crawl-utils.js';

const source = { url: 'https://www.ejemplo.com.ar', allowedHosts: ['cdn.ejemplo.com.ar'] };
const legal = /folleto|promo|legal|catalogo|catálogo|condiciones|\.pdf/i;

test('extracts normal anchors with single or double quoted hrefs and varying attribute order', () => {
  const html = '<a class="tile" href="/folletos/semana.pdf">Folleto semanal</a>'
    + "<a href='https://www.ejemplo.com.ar/legal/condiciones.html' class='legal'>Bases y condiciones</a>";
  const result = extractOfficialLinks(html, source.url, source, legal);
  assert.deepEqual(result.links.map((item) => item.url), [
    'https://www.ejemplo.com.ar/folletos/semana.pdf',
    'https://www.ejemplo.com.ar/legal/condiciones.html',
  ]);
});

test('extracts JSON escaped, protocol-relative and root-relative document references', () => {
  const html = String.raw`{"flyer":"https:\/\/cdn.ejemplo.com.ar\/promo.pdf","legal":"\/legal\/bases.pdf"}`
    + '<img data-file="//www.ejemplo.com.ar/catalogo.pdf">';
  const result = extractOfficialLinks(html, source.url, source, legal);
  assert.ok(result.links.some((item) => item.url === 'https://cdn.ejemplo.com.ar/promo.pdf'));
  assert.ok(result.links.some((item) => item.url === 'https://www.ejemplo.com.ar/legal/bases.pdf'));
  assert.ok(result.links.some((item) => item.url === 'https://www.ejemplo.com.ar/catalogo.pdf'));
});

test('does not return off-domain, insecure or irrelevant social links', () => {
  const html = '<a href="https://malicioso.example/folleto.pdf">Folleto</a>'
    + '<a href="http://www.ejemplo.com.ar/promo.pdf">Promo</a>'
    + '<a href="https://www.ejemplo.com.ar/logout">Bases y condiciones</a>';
  const result = extractOfficialLinks(html, source.url, source, legal);
  assert.equal(result.links.length, 0);
  assert.equal(result.rejectedLinkCount, 1);
});

test('allows only HTTPS on the registered official host or its subdomains', () => {
  assert.equal(isAllowedOfficialHost('https://cdn.ejemplo.com.ar/a.pdf', source.url, source.allowedHosts), true);
  assert.equal(isAllowedOfficialHost('https://evil-ejemplo.com.ar/a.pdf', source.url, source.allowedHosts), false);
  assert.equal(isAllowedOfficialHost('http://www.ejemplo.com.ar/a.pdf', source.url, source.allowedHosts), false);
});

test('decodes escaped HTML before stripping tags so markup and CSS do not leak into extracted text', () => {
  const encoded = '&lt;div&gt;20% OFF en supermercado&lt;/div&gt;'
    + '&lt;link rel=&quot;stylesheet&quot; href=&quot;/styles.css&quot;&gt;'
    + '&lt;script&gt;const fake = \"90% descuento\";&lt;/script&gt;';
  const text = htmlToPlainText(encoded);
  assert.match(text, /20% OFF en supermercado/);
  assert.doesNotMatch(text, /stylesheet|styles\\.css|90% descuento/);
});

test('prioritizes legal and promotion links while excluding account and product navigation', () => {
  const links = [
    { url: 'https://www.ejemplo.com.ar/account', label: 'Mi cuenta' },
    { url: 'https://www.ejemplo.com.ar/productos/leche', label: 'Productos' },
    { url: 'https://www.ejemplo.com.ar/sucursales', label: 'Sucursales' },
    { url: 'https://www.ejemplo.com.ar/promociones/jueves', label: 'Descuentos jueves' },
    { url: 'https://www.ejemplo.com.ar/folletos', label: 'Catálogo semanal' },
    { url: 'https://www.ejemplo.com.ar/legales/beneficios', label: 'Bases y condiciones' },
  ];
  assert.deepEqual(selectRelevantOfficialLinks(links).map((item) => item.url), [
    'https://www.ejemplo.com.ar/legales/beneficios',
    'https://www.ejemplo.com.ar/promociones/jueves',
    'https://www.ejemplo.com.ar/folletos',
  ]);
  assert.equal(selectRelevantOfficialLinks(links, 2).length, 2);
});


test('does not treat identical weekday page snapshots as independently selected offers', async () => {
  const { deduplicateRenderedEvidenceStates } = await import('../src/crawl-utils.js');
  const result = deduplicateRenderedEvidenceStates([
    { label: 'weekday:Lunes', selectedWeekday: 1, html: '<main><p>20% de ahorro</p></main>' },
    { label: 'weekday:Martes', selectedWeekday: 2, html: '<main><p>20% de ahorro</p></main>' },
    { label: 'weekday:Miércoles', selectedWeekday: 3, html: '<main><p>25% de ahorro</p></main>' },
  ]);
  assert.equal(result.suppressedDuplicateCount, 1);
  assert.equal(result.states.length, 2);
  assert.equal(result.states[0].selectedWeekday, null);
  assert.equal(result.states[0].duplicateStateCount, 2);
  assert.equal(result.states[1].selectedWeekday, 3);
});


test('an unexpected source worker failure is isolated and sibling sources continue', async () => {
  const items = ['coto', 'carrefour', 'dia'];
  const results = await mapWithConcurrency(items, 2, async (source) => {
    if (source === 'carrefour') throw new Error('unexpected browser context failure');
    return { source, captureStatus: 'crawl_completed_discovered_scope' };
  }, async (source, error) => ({
    source,
    captureStatus: 'failed',
    failures: [{ error: error.message }],
  }));

  assert.deepEqual(results.map((item) => item.source), items);
  assert.equal(results[0].captureStatus, 'crawl_completed_discovered_scope');
  assert.equal(results[1].captureStatus, 'failed');
  assert.match(results[1].failures[0].error, /browser context failure/);
  assert.equal(results[2].captureStatus, 'crawl_completed_discovered_scope');
});

test('mapWithConcurrency preserves fail-fast behavior when no source error handler is provided', async () => {
  await assert.rejects(
    mapWithConcurrency(['ok', 'broken', 'later'], 1, async (source) => {
      if (source === 'broken') throw new Error('worker failed');
      return source;
    }),
    /worker failed/,
  );
});
