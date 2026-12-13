import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDnsFailure, classifyNetworkFailure } from '../src/network-error-classifier.js';

test('classifies ENODATA as a permanent missing DNS record', () => {
  const error = new Error('queryA ENODATA promociones.mercadopago.com.ar');
  error.code = 'ENODATA';
  assert.equal(classifyDnsFailure(error), 'no_dns_record');
  assert.equal(classifyNetworkFailure(error), 'no_dns_record');
});

test('classifies nested ENOTFOUND through multiple causes', () => {
  const root = new Error('getaddrinfo ENOTFOUND promociones.mercadopago.com.ar');
  root.code = 'ENOTFOUND';
  const middle = new Error('alternate lookup failed', { cause: root });
  const error = new TypeError('fetch failed', { cause: middle });
  assert.equal(classifyNetworkFailure(error), 'no_dns_record');
});

test('classifies EAI_AGAIN as transient DNS', () => {
  const error = new Error('getaddrinfo EAI_AGAIN example.test');
  error.code = 'EAI_AGAIN';
  assert.equal(classifyDnsFailure(error), 'transient_dns');
});

test('classifies nested socket reset as transport failure, not DNS', () => {
  const cause = new Error('socket hang up');
  cause.code = 'ECONNRESET';
  assert.equal(classifyNetworkFailure(new TypeError('fetch failed', { cause })), 'socket_or_transport');
  assert.equal(classifyDnsFailure(new TypeError('fetch failed', { cause })), 'not_dns');
});

test('classifies Undici connection timeout separately', () => {
  const cause = new Error('Connect Timeout Error');
  cause.code = 'UND_ERR_CONNECT_TIMEOUT';
  assert.equal(classifyNetworkFailure(new TypeError('fetch failed', { cause })), 'timeout');
});

test('classifies TLS certificate failures separately', () => {
  const cause = new Error('certificate has expired');
  cause.code = 'CERT_HAS_EXPIRED';
  assert.equal(classifyNetworkFailure(new TypeError('fetch failed', { cause })), 'tls');
});

test('classifies HTTP status responses separately when supplied as structured errors', () => {
  const error = new Error('HTTP 429');
  error.status = 429;
  assert.equal(classifyNetworkFailure(error), 'http_response');
});

test('handles cyclic causes without looping', () => {
  const error = new Error('fetch failed');
  error.cause = error;
  assert.equal(classifyNetworkFailure(error), 'socket_or_transport');
});

test('does not misclassify an unrelated parser error as DNS', () => {
  assert.equal(classifyNetworkFailure(new SyntaxError('Unexpected token')), 'other_network');
});

test('classifies an explicit DNS-over-HTTPS NXDOMAIN response as a permanent missing host', () => {
  const error = new Error('DoH DNS NXDOMAIN (status 3) for promociones.mercadopago.com.ar');
  error.code = 'ENOTFOUND';
  const wrapped = new TypeError('fetch failed', { cause: error });
  assert.equal(classifyNetworkFailure(wrapped), 'no_dns_record');
  assert.equal(classifyDnsFailure(wrapped), 'no_dns_record');
});

test('keeps DNS-over-HTTPS SERVFAIL transient instead of treating it as NXDOMAIN', () => {
  const error = new Error('DoH DNS SERVFAIL (status 2) for example.test');
  error.code = 'EAI_AGAIN';
  assert.equal(classifyNetworkFailure(error), 'transient_dns');
  assert.equal(classifyDnsFailure(error), 'transient_dns');
});
