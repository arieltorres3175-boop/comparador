import test from 'node:test';
import assert from 'node:assert/strict';
import { extractImageReferences } from '../src/ocr-utils.js';

test('extracts official image src, lazy attributes and srcset candidates', () => {
  const html = [
    '<img src="/media/promo.webp" alt="Descuento 30%" width="800" height="500">',
    '<img data-src="https://cdn.example.net/banner.jpg" data-srcset="/small.jpg 400w, /large.webp 1200w" alt="Folleto">',
    '<source srcset="/slide-1.png 1x, /slide-2.png 2x">',
    '<img src="data:image/png;base64,AAAA" alt="inline">',
    '<img src="http://insecure.example.com/banner.jpg" alt="insecure">'
  ].join('');
  const result = extractImageReferences(html, 'https://www.example.com/ofertas/');
  assert.deepEqual(result.map((item) => item.url), [
    'https://www.example.com/media/promo.webp',
    'https://cdn.example.net/banner.jpg',
    'https://www.example.com/small.jpg',
    'https://www.example.com/large.webp',
    'https://www.example.com/slide-1.png',
    'https://www.example.com/slide-2.png'
  ]);
  assert.equal(result[0].alt, 'Descuento 30%');
});

test('deduplicates image URLs and ignores malformed or non-HTTPS candidates', () => {
  const html = '<img src="/promo.png"><img data-src="https://www.example.com/promo.png"><img src="javascript:alert(1)"><img src="https://www.example.com/other.png">';
  const result = extractImageReferences(html, 'https://www.example.com/');
  assert.deepEqual(result.map((item) => item.url), [
    'https://www.example.com/promo.png',
    'https://www.example.com/other.png'
  ]);
});
