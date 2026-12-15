import test from 'node:test';
import assert from 'node:assert/strict';
import { prioritizeCatalogCategories } from '../src/catalog-harvest-prioritizer.js';

const categories = [
  { id: '1', name: 'Bebidas' },
  { id: '2', name: 'Lácteos' },
  { id: '3', name: 'Limpieza' },
  { id: '4', name: 'Perfumería' },
];

test('prioriza categorías nunca observadas y de cobertura escasa', () => {
  const ranked = prioritizeCatalogCategories({
    categories,
    categoryCoverage: [
      { id: '1', product_count: 150, last_seen_at: '2026-12-14T00:00:00Z' },
      { id: '2', product_count: 2, last_seen_at: '2026-12-14T00:00:00Z' },
    ],
    now: Date.parse('2026-12-15T00:00:00Z'),
  });
  assert.deepEqual(ranked.slice(0, 2).map((item) => item.id), ['3', '4']);
  assert.ok(ranked.find((item) => item.id === '2').priorityScore >
    ranked.find((item) => item.id === '1').priorityScore);
});

test('reintenta fallos recientes y evita repetir inmediatamente categorías muestreadas', () => {
  const ranked = prioritizeCatalogCategories({
    categories,
    categoryCoverage: categories.map((item) => ({
      id: item.id, product_count: 30, last_seen_at: '2026-12-14T00:00:00Z',
    })),
    recentRuns: [{
      startedAt: '2026-12-14T23:00:00Z',
      sampledCategories: [{ id: '1', name: 'Bebidas' }, { id: '2', name: 'Lácteos' }],
      failureDetails: [{ categoryId: '2', category: 'Lácteos', page: 1, error: 'HTTP 503' }],
    }],
    now: Date.parse('2026-12-15T00:00:00Z'),
  });
  assert.equal(ranked[0].id, '2');
  assert.ok(ranked[0].priorityReasons.includes('reintentar_fallo_reciente'));
  assert.ok(ranked.find((item) => item.id === '1').priorityScore <
    ranked.find((item) => item.id === '3').priorityScore);
});

test('tolera historial incompleto, fechas inválidas y categorías duplicadas', () => {
  const ranked = prioritizeCatalogCategories({
    categories: [{ id: 'x', name: 'X' }, { id: 'x', name: 'X' }, null],
    categoryCoverage: [{ id: 'x', product_count: 'no-numero', last_seen_at: 'fecha-inválida' }],
    recentRuns: [{ sampledCategories: [{ name: 'sin id' }], failureDetails: [null] }],
    now: Date.parse('2026-12-15T00:00:00Z'),
  });
  assert.equal(ranked.length, 1);
  assert.ok(ranked.every((item) => Number.isFinite(item.priorityScore)));
});
