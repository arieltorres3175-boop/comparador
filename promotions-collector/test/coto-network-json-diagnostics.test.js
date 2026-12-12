import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isCotoJsonResponse,
  classifyCotoApiPayload,
  summarizeCotoApiPayload,
} from '../src/coto-network-json-diagnostics.js';

test('observes JSON Fetch/XHR responses only on official Coto hosts', () => {
  assert.equal(isCotoJsonResponse({
    url: 'https://www.coto.com.ar/api/promotions', resourceType: 'fetch',
    contentType: 'application/json; charset=utf-8',
  }), true);
  assert.equal(isCotoJsonResponse({
    url: 'https://api.coto.com.ar/catalog', resourceType: 'xhr',
    contentType: 'text/plain',
  }), true);
  assert.equal(isCotoJsonResponse({
    url: 'https://example.com/api/promotions', resourceType: 'fetch',
    contentType: 'application/json',
  }), false);
  assert.equal(isCotoJsonResponse({
    url: 'not a url', resourceType: 'xhr', contentType: 'application/json',
  }), false);
});

test('classifies HTTP and JSON payload outcomes without treating errors as data', () => {
  assert.equal(classifyCotoApiPayload({ status: 403, contentType: 'application/json', body: '{}' }), 'http_error');
  assert.equal(classifyCotoApiPayload({ status: 200, contentType: 'text/html', body: '<html/>' }), 'not_json');
  assert.equal(classifyCotoApiPayload({ status: 200, contentType: 'application/json', body: '{bad' }), 'invalid_json');
  assert.equal(classifyCotoApiPayload({ status: 200, contentType: 'application/json', body: '[]' }), 'json_object');
});

test('summarizes JSON response structure and content hash without exposing credentials', () => {
  const body = JSON.stringify({ promotions: [{ id: 1 }], page: 1 });
  const result = summarizeCotoApiPayload({
    url: 'https://www.coto.com.ar/api/promotions',
    method: 'GET', resourceType: 'fetch', status: 200,
    contentType: 'application/json', body,
  });
  assert.deepEqual(result.jsonKeys, ['promotions', 'page']);
  assert.equal(result.classification, 'json_object');
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.equal('body' in result, false);
  assert.equal('headers' in result, false);
});
