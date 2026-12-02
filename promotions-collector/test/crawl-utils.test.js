import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOfficialLinks, isAllowedOfficialHost, mapWithConcurrency, readBoundedResponse } from '../src/crawl-utils.js';

const source = { url: 'https://www.example.com/legal', allowedHosts: ['cdn.example.net'] };

test('only registered official domains and their subdomains are crawled', () => {
  assert.equal(isAllowedOfficialHost('https://example.com/terms', source.url, source.allowedHosts), true);
  assert.equal(isAllowedOfficialHost('https://docs.cdn.example.net/legal.pdf', source.url, source.allowedHosts), true);
  assert.equal(isAllowedOfficialHost('https://example.evil.net/legal', source.url, source.allowedHosts), false);
  assert.equal(isAllowedOfficialHost('http://example.com/legal', source.url, source.allowedHosts), false);
});

test('link extraction rejects off-domain legal-looking links and deduplicates allowed links', () => {
  const html = '<a href="https://www.example.com/legales">Legales</a><a href="https://evil.test/bases">Bases</a><a href="https://www.example.com/legales#top">Legales</a>';
  const result = extractOfficialLinks(html, source.url, source, /legal|bases/i);
  assert.equal(result.links.length, 1);
  assert.equal(result.rejectedLinkCount, 1);
  assert.equal(result.links[0].url, 'https://www.example.com/legales');
});

test('response body is capped while it is streamed', async () => {
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('1234')); controller.enqueue(new TextEncoder().encode('5678')); controller.close(); },
  });
  const result = await readBoundedResponse({ body }, 5);
  assert.equal(new TextDecoder().decode(result.bytes), '12345');
  assert.equal(result.truncated, true);
});

test('source crawling concurrency is bounded', async () => {
  let active = 0; let peak = 0;
  await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (value) => {
    active += 1; peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1; return value;
  });
  assert.equal(peak, 2);
});