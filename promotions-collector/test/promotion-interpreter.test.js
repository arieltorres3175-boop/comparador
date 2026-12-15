import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretPromotionText } from '../src/promotion-interpreter.js';
import { OFFICIAL_PROMOTION_SOURCES, weeklyRefreshPlan } from '../src/source-registry.js';

test('Carrefour collector is configured to select the purchase mode and inspect legal disclosures', () => {
  const source = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'carrefour-retailer-promotions');
  assert.ok(source);
  assert.ok(source.navigationProfile.purchaseModeLabels.includes('Carrefour'));
  assert.ok(source.navigationProfile.legalActionLabels.includes('Ver legales'));
  assert.equal(source.navigationProfile.maxLegalActions, 80);
  const plan = weeklyRefreshPlan().find(item => item.id === 'carrefour-retailer-promotions');
  assert.equal(plan.activationPolicy, 'blocked_until_complete_legal_verified');
  assert.ok(plan.requiredEvidence.includes('complete_legal_text'));
});


test('interprets common shelf mechanics but never activates candidates', () => {
  const candidates = interpretPromotionText('2x1 en productos seleccionados. Vigencia desde 01/12/2026 hasta 07/12/2026.', { retailer: 'Coto', sourceUrl: 'https://www.coto.com.ar' });
  assert.ok(candidates.some(item => item.mechanic === 'two_for_one'));
  assert.equal(candidates[0].calculatorEligible, false);
  assert.equal(candidates[0].reviewStatus, 'pending_legal_verification');
});

test('recognizes second unit percentage and payment keywords', () => {
  const candidates = interpretPromotionText('70% de descuento en la segunda unidad pagando con Mercado Pago. Compra mínima $ 10.000.', { retailer: 'DIA' });
  assert.ok(candidates.some(item => item.mechanic === 'second_unit_percentage' && item.value === 70));
  const reversed = interpretPromotionText('70% de descuento en la segunda unidad.');
  assert.ok(reversed.some(item => item.mechanic === 'second_unit_percentage' && item.value === 70));
  assert.ok(candidates[0].paymentKeywords.includes('mercado pago'));
});


test('extracts weekday, minimum, unlimited cap and payment restrictions from official legal text', () => {
  const legal = 'Promoción válida todos los jueves desde el 01/12/2026 hasta el 31/12/2026. '
    + '15% de descuento en línea de cajas, exclusivamente en sucursales, pagando con QR de Mercado Pago y dinero en cuenta. '
    + 'Compra mínima $20.000. Sin tope de reintegro. Acumulable con todas las promociones. '
    + 'No incluye carnicería, frutas ni verduras.';
  const candidate = interpretPromotionText(legal, {
    owner: 'Carrefour',
    sourceUrl: 'https://www.carrefour.com.ar/promociones',
  }).find(item => item.mechanic === 'percentage_discount');

  assert.ok(candidate);
  assert.equal(candidate.value, 15);
  assert.deepEqual(candidate.weekdays, [4]);
  assert.equal(candidate.minimumPurchaseArs, 20000);
  assert.equal(candidate.minimumPurchaseStatus, 'amount');
  assert.equal(candidate.capStatus, 'unlimited');
  assert.equal(candidate.capArs, null);
  assert.equal(candidate.channel, 'in_store');
  assert.equal(candidate.stackingPolicy, 'accumulative');
  assert.equal(candidate.benefitType, 'instant_discount');
  assert.ok(candidate.paymentKeywords.includes('mercado pago'));
  assert.ok(candidate.paymentModes.includes('qr'));
  assert.ok(candidate.paymentModes.includes('account_balance'));
  assert.ok(candidate.exclusions.some(item => /carnicer[ií]a/i.test(item)));
  assert.equal(candidate.calculatorEligible, false);
});



test('uses the selected calendar day instead of mixing all weekday labels on the page', () => {
  const candidate = interpretPromotionText(
    '15% de descuento. Lunes martes miércoles jueves viernes sábado domingo.',
    { selectedWeekday: 4, evidencePart: 'weekday:Jueves 3' },
  ).find(item => item.mechanic === 'percentage_discount');

  assert.ok(candidate);
  assert.deepEqual(candidate.weekdays, [4]);
  assert.equal(candidate.evidencePart, 'weekday:Jueves 3');
});



test('extracts multiple discount mentions from the same captured page state', () => {
  const candidates = interpretPromotionText(
    '15% de descuento pagando con Mercado Pago. Luego 25% de descuento pagando con Visa.',
  ).filter(item => item.mechanic === 'percentage_discount');

  assert.deepEqual(candidates.map(item => item.value), [15, 25]);
  assert.ok(candidates[0].paymentKeywords.includes('mercado pago'));
  assert.ok(!candidates[0].paymentKeywords.includes('visa'));
  assert.ok(candidates[1].paymentKeywords.includes('visa'));
  assert.ok(!candidates[1].paymentKeywords.includes('mercado pago'));
  assert.ok(candidates.every(item => item.calculatorEligible === false));
});


test('recognizes an explicitly absent minimum instead of treating it as unknown', () => {
  const candidate = interpretPromotionText(
    '15% de descuento los jueves pagando con Mercado Pago. Sin compra mínima. Sin tope de reintegro.',
    { owner: 'Carrefour', selectedWeekday: 4 },
  ).find(item => item.mechanic === 'percentage_discount');

  assert.ok(candidate);
  assert.equal(candidate.minimumPurchaseArs, null);
  assert.equal(candidate.minimumPurchaseStatus, 'none');
  assert.equal(candidate.capStatus, 'unlimited');
  assert.ok(!candidate.missingChecks.includes('minimumAndCap'));
  assert.deepEqual(candidate.weekdays, [4]);
});

test('flags contradictory legal stacking clauses instead of choosing one interpretation', () => {
  const candidate = interpretPromotionText(
    '25% de descuento pagando con Mercado Pago. La promoción no es acumulable con otras promociones. El beneficio es acumulable con promociones bancarias.',
    { owner: 'Coto', sourceUrl: 'https://www.coto.com.ar/legales/' },
  ).find(item => item.mechanic === 'percentage_discount');

  assert.ok(candidate);
  assert.equal(candidate.stackingPolicy, 'conflicting');
  assert.ok(candidate.missingChecks.includes('stackingPolicy'));
  assert.equal(candidate.calculatorEligible, false);
});

test('does not invent dates from invalid calendar values', () => {
  const candidates = interpretPromotionText('2x1 válido hasta 31/02/2026');
  assert.equal(candidates[0].validFrom, null);
  assert.equal(candidates[0].validThrough, null);
});


test('retailer sources inherit a safe purchase-mode and legal-disclosure navigation profile', () => {
  const coto = weeklyRefreshPlan().find(item => item.id === 'coto-retailer-promotions');
  const dia = weeklyRefreshPlan().find(item => item.id === 'dia-online-promotions');
  assert.ok(coto.navigationProfile.purchaseModeLabels.includes('Sucursal'));
  assert.ok(dia.navigationProfile.legalActionLabels.includes('Ver legales'));
  assert.equal(coto.navigationProfile.maxLegalActions, 100);
});


test('Coto sources model store/online discounts and the complete legal selector', () => {
  const promotionSource = OFFICIAL_PROMOTION_SOURCES.find((item) => item.id === 'coto-retailer-promotions');
  const legalSource = OFFICIAL_PROMOTION_SOURCES.find((item) => item.id === 'coto-retailer-legal');
  assert.ok(promotionSource.navigationProfile.entryActionLabels.includes('Descuentos'));
  assert.ok(promotionSource.navigationProfile.purchaseModeLabels.includes('Sucursal'));
  assert.ok(promotionSource.navigationProfile.purchaseModeLabels.includes('Online'));
  assert.equal(legalSource.navigationProfile.selectAllLegalOptions, true);
  assert.equal(weeklyRefreshPlan().find((item) => item.id === 'coto-retailer-legal').activationPolicy,
    'blocked_until_complete_legal_verified');
});


test('promotion interpreter preserves the exact selected calendar date', () => {
  const candidates = interpretPromotionText('25% de descuento con Mercado Pago. Sin tope de reintegro. Aplica en sucursales.', {
    selectedDate: '2026-12-05', selectedWeekday: 6,
  });
  assert.equal(candidates[0].selectedDate, '2026-12-05');
  assert.deepEqual(candidates[0].weekdays, [6]);
});

test('expands every-day and weekday-range clauses into all applicable days', () => {
  const everyDay = interpretPromotionText(
    '20% de descuento todos los días del 01/12/2026 al 31/12/2026.',
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(everyDay);
  assert.deepEqual(everyDay.weekdays, [1, 2, 3, 4, 5, 6, 7]);

  const mondayToFriday = interpretPromotionText(
    '15% de descuento de lunes a viernes durante diciembre de 2026.',
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(mondayToFriday);
  assert.deepEqual(mondayToFriday.weekdays, [1, 2, 3, 4, 5]);

  const fridayToSunday = interpretPromotionText(
    '10% de descuento viernes, sábado y domingo.',
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(fridayToSunday);
  assert.deepEqual(fridayToSunday.weekdays, [5, 6, 7]);
});

test('respects weekday exclusions from all-days and weekday-range clauses', () => {
  const everyDayExceptSunday = interpretPromotionText(
    '10% de descuento todos los días excepto domingos.',
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(everyDayExceptSunday);
  assert.deepEqual(everyDayExceptSunday.weekdays, [1, 2, 3, 4, 5, 6]);

  const weekdayRangeExceptWednesday = interpretPromotionText(
    '15% de descuento de lunes a viernes, excepto miércoles.',
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(weekdayRangeExceptWednesday);
  assert.deepEqual(weekdayRangeExceptWednesday.weekdays, [1, 2, 4, 5]);
});


test('captured candidates retain immutable source evidence provenance', () => {
  const candidate = interpretPromotionText('15% de descuento pagando con Mercado Pago.', {
    owner: 'Carrefour', sourceId: 'carrefour-retailer-promotions',
    sourceUrl: 'https://www.carrefour.com.ar/promociones', observedAt: '2026-12-06T10:00:00.000Z',
  })[0];
  assert.equal(candidate.reviewStatus, 'pending_legal_verification');
  assert.equal(candidate.calculatorEligible, false);
  assert.ok(candidate.missingChecks.includes('completeLegalTerms'));
});


test('recognizes Mercado Pago QR and account balance with explicit physical-branch scope', () => {
  const candidate = interpretPromotionText(
    '15% de descuento todos los jueves de diciembre de 2026 pagando con QR de Mercado Pago seleccionando dinero en cuenta. Sin tope de reintegro. Acumulable con otras promociones. Válido en sucursales físicas.',
    { owner: 'Carrefour', sourceId: 'carrefour-retailer-promotions' },
  ).find(item => item.mechanic === 'percentage_discount');

  assert.ok(candidate);
  assert.equal(candidate.value, 15);
  assert.deepEqual(candidate.weekdays, [4]);
  assert.equal(candidate.capStatus, 'unlimited');
  assert.equal(candidate.stackingPolicy, 'accumulative');
  assert.equal(candidate.channel, 'in_store');
  assert.ok(candidate.paymentKeywords.includes('mercado pago'));
  assert.ok(candidate.paymentModes.includes('qr'));
  assert.ok(candidate.paymentModes.includes('account_balance'));
  assert.equal(candidate.calculatorEligible, false);
});


test('promotion candidates carry catalogue-backed brand or product scope and stay unknown without a catalogue', () => {
  const catalogProducts = [
    { store_id: 'Carrefour', ean: '7790000000001', brand_id: 'quilmes', brand_name: 'Quilmes', product_id: 'quilmes-lager', product_name: 'Quilmes Lager 1 L' },
    { store_id: 'Carrefour', ean: '7790000000002', brand_id: 'arcor', brand_name: 'Arcor', product_id: 'cerealitas-clasicas', product_family_id: 'cerealitas-clasicas', product_name: 'Galletitas Cerealitas clásicas 200 g', product_family_name: 'Galletitas Cerealitas clásicas' },
  ];
  const brand = interpretPromotionText('Quilmes 25% de descuento', { catalogProducts })
    .find(item => item.mechanic === 'percentage_discount');
  assert.deepEqual(brand.productScope, { type: 'brand', value: 'quilmes', explicit: true });

  const product = interpretPromotionText('Galletitas Cerealitas clásicas, segunda unidad 70% de descuento', { catalogProducts })
    .find(item => item.mechanic === 'second_unit_percentage');
  assert.deepEqual(product.productScope, { type: 'product', value: 'cerealitas-clasicas', explicit: true });

  const withoutCatalog = interpretPromotionText('Quilmes 25% de descuento')
    .find(item => item.mechanic === 'percentage_discount');
  assert.equal(withoutCatalog.productScope.type, 'unknown');
  assert.equal(withoutCatalog.calculatorEligible, false);
});


test('resuelve la marca a EAN observados del mismo supermercado pero no habilita el descuento', () => {
  const catalogProducts = [
    { store_id: 'Carrefour', ean: '7790000000001', brand_id: 'quilmes', brand_name: 'Quilmes', product_name: 'Quilmes Lager 1 L' },
    { store_id: 'Carrefour', ean: '7790000000002', brand_id: 'quilmes', brand_name: 'Quilmes', product_name: 'Quilmes Stout 1 L' },
    { store_id: 'Jumbo', ean: '7790000000003', brand_id: 'quilmes', brand_name: 'Quilmes', product_name: 'Quilmes Lager 1 L' },
  ];
  const candidate = interpretPromotionText('Quilmes 25% de descuento', {
    retailer: 'Carrefour',
    catalogProducts,
    catalogCoverage: 'observed_search_memory',
  }).find(item => item.mechanic === 'percentage_discount');

  assert.deepEqual(candidate.productScope, { type: 'brand', value: 'quilmes', explicit: true });
  assert.deepEqual(candidate.productScopeResolution.matchedEans, ['7790000000001', '7790000000002']);
  assert.deepEqual(candidate.productScopeResolution.eligibleEans, []);
  assert.equal(candidate.productScopeResolution.calculatorEligible, false);
  assert.equal(candidate.catalogCoverage, 'observed_search_memory');
});
