import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDnsFailure } from '../src/network-error-classifier.js';

test('classifies ENODATA as a permanent missing DNS record', () => {
  const error = new Error('queryA ENODATA promociones.mercadopago.com.ar');
  error.code = 'ENODATA';
  assert.equal(classifyDnsFailure(error), 'no_dns_record');
});

test('classifies a fallback with nested ENOTFOUND as a permanent missing DNS record', () => {
  const cause = new Error('getaddrinfo ENOTFOUND promociones.mercadopago.com.ar');
  cause.code = 'ENOTFOUND';
  const error = new Error('Alternate DNS lookup failed', { cause });
  assert.equal(classifyDnsFailure(error), 'no_dns_record');
});

test('classifies ENOTFOUND message without a code as a permanent missing DNS record', () => {
  const error = new Error('getaddrinfo ENOTFOUND promociones.mercadopago.com.ar');
  assert.equal(classifyDnsFailure(error), 'no_dns_record');
});

test('classifies EAI_AGAIN as transient and eligible for retry', () => {
  const error = new Error('getaddrinfo EAI_AGAIN example.test');
  error.code = 'EAI_AGAIN';
  assert.equal(classifyDnsFailure(error), 'transient_dns');
});

test('classifies a transient DNS message without a code as retryable', () => {
  const error = new Error('getaddrinfo EAI_AGAIN example.test');
  assert.equal(classifyDnsFailure(error), 'transient_dns');
});

test('does not classify HTTP or TLS failures as DNS failures', () => {
  const error = new Error('certificate expired');
  error.code = 'CERT_HAS_EXPIRED';
  assert.equal(classifyDnsFailure(error), 'not_dns');
});
