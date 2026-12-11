import test from 'node:test';
import assert from 'node:assert/strict';
import { extractImageReferences } from '../src/ocr-utils.js';

test('discovers lazy images, responsive srcsets, social preview images and CSS banners', () => {
  const html = [
    '<img data-lazy-src="/media/lazy-banner.webp" alt="Promo">',
    '<source srcset="/media/banner-small.jpg 480w, /media/banner-large.jpg 1200w">',
    '<meta property="og:image" content="https://www.example.com/media/social-card.png">',
    '<style>.hero { background-image: url("/media/hero-promo.jpg"); }</style>',
  ].join('\n');
  const images = extractImageReferences(html, 'https://www.example.com/promos');
  const urls = images.map(item => item.url);

  assert.ok(urls.includes('https://www.example.com/media/lazy-banner.webp'));
  assert.ok(urls.includes('https://www.example.com/media/banner-small.jpg'));
  assert.ok(urls.includes('https://www.example.com/media/banner-large.jpg'));
  assert.ok(urls.includes('https://www.example.com/media/social-card.png'));
  assert.ok(urls.includes('https://www.example.com/media/hero-promo.jpg'));
});
