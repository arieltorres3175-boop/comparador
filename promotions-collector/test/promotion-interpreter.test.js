import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretPromotionText, interpretCotoLegalText, interpretCotoTciLegalText, detectCotoScopeConflictCategories, auditCotoLegalSections } from '../src/promotion-interpreter.js';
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


test('retailer sources inherit safe navigation profiles without requiring removed Coto visual sources', () => {
  const dia = weeklyRefreshPlan().find(item => item.id === 'dia-online-promotions');
  const cotoLegal = weeklyRefreshPlan().find(item => item.id === 'coto-retailer-legal');
  assert.ok(dia.navigationProfile.legalActionLabels.includes('Ver legales'));
  assert.ok(cotoLegal);
  assert.equal(cotoLegal.navigationProfile.selectAllLegalOptions, true);
});

test('Coto payment and loyalty promotions use legal sources while product prices remain separate', () => {
  const cotoProduct = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-retailer-offer-products');
  const legalSource = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-retailer-legal');
  const tciSource = OFFICIAL_PROMOTION_SOURCES.find(item => item.id === 'coto-tci-legal');
  assert.ok(cotoProduct);
  assert.ok(legalSource);
  assert.ok(tciSource);
  assert.equal(legalSource.navigationProfile.selectAllLegalOptions, true);
  assert.equal(weeklyRefreshPlan().find(item => item.id === 'coto-retailer-legal').activationPolicy,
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


test('keeps Mercado Pago promotion conditions attached to the correct supermarket offer', () => {
  const legal = 'Todos los jueves de Diciembre Comprando en: 15% de descuento SIN TOPE en tu compra. '
    + 'Acumulable con todas las promos. Exclusivo con dinero en cuenta. Mínimo de compra $20.000. '
    + 'BENEFICIO VÁLIDO HASTA EL 31/12/2026. Pagando con QR de Mercado Pago en sucursales físicas. '
    + 'No incluye carnicería ni frutas. La promoción no es acumulable con otros beneficios.';
  const candidate = interpretPromotionText(legal, { owner: 'Carrefour' })
    .find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.value, 15);
  assert.deepEqual(candidate.weekdays, [4]);
  assert.equal(candidate.validThrough, '2026-12-31');
  assert.equal(candidate.minimumPurchaseArs, 20000);
  assert.equal(candidate.capStatus, 'unlimited');
  assert.equal(candidate.channel, 'in_store');
  assert.ok(candidate.paymentKeywords.includes('mercado pago'));
  assert.ok(candidate.paymentModes.includes('qr'));
  assert.equal(candidate.stackingPolicy, 'conflicting');
  assert.ok(candidate.exclusions.some(item => /carnicería/i.test(item)));
  assert.equal(candidate.calculatorEligible, false);
});

test('does not interpret zero-percent financing rates as discount promotions', () => {
  const candidates = interpretPromotionText(
    'TNA 0,00%, TEA 0,00%, CFT 0,00%. Válido en compras desde $150.000 pagando con QR de Mercado Pago.',
    { owner: 'Coto' },
  );
  assert.equal(candidates.filter(item => item.mechanic === 'percentage_discount').length, 0);
});


test('does not infer a start date when legal text provides only an end date', () => {
  const candidate = interpretPromotionText(
    '15% de descuento todos los jueves. Beneficio válido hasta el 31/12/2026.',
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.validFrom, null);
  assert.equal(candidate.validThrough, '2026-12-31');
});

test('flags contradictory Mercado Pago app exclusions and never clears the payment review', () => {
  const candidate = interpretPromotionText(
    '15% de descuento pagando con QR de Mercado Pago. Exclusivo con dinero en cuenta. ' +
    'No válido para compras con la aplicación de Mercado Pago. Válido en sucursales.',
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.paymentPolicy, 'conflicting');
  assert.ok(candidate.missingChecks.includes('paymentConditions'));
  assert.equal(candidate.calculatorEligible, false);
});

test('does not parse the final digit of a multi-digit discount as a separate percentage', () => {
  const candidates = interpretPromotionText(
    '15% de descuento. El beneficio consiste en un 15% de descuento hasta el 31/12/2026.',
  ).filter(item => item.mechanic === 'percentage_discount');
  assert.ok(candidates.length > 0);
  assert.ok(candidates.every(item => item.value === 15));
});


test('parses dates written with Spanish month names in retailer legal text', () => {
  const candidate = interpretPromotionText(
    '25% de descuento. Beneficio válido exclusivamente el 11 de diciembre de 2026 en sucursales.',
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.validThrough, '2026-12-11');
});

test('detects Mercado Pago exclusions phrased as digital-wallet restrictions', () => {
  const candidate = interpretPromotionText(
    '15% de descuento pagando con QR de Mercado Pago. La promoción no aplica a pagos a través de billeteras virtuales y/o plataformas de pago online (por ejemplo, Mercado Pago).',
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.paymentPolicy, 'conflicting');
  assert.ok(candidate.missingChecks.includes('paymentConditions'));
});


test('parses a full-month Spanish validity window and preserves Mercado Pago audience conditions', () => {
  const candidate = interpretPromotionText(
    '## LEGALES MERCADO PAGO\nBeneficio válido únicamente en Argentina todos los días de Diciembre 2026. ' +
    'Únicamente para usuarios de Mercado Pago que hubieren recibido la presente comunicación. ' +
    'El beneficio consiste en un descuento del 5% aplicable en el acto, sin tope, en las cajas de los locales ' +
    'de MAXICONSUMO, a través del QR de Mercado Pago y transferencia, solo con dinero en cuenta. ' +
    'Beneficio no acumulable con otras promociones.',
    { retailer: 'MaxiConsumo' },
  ).find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.validFrom, '2026-12-01');
  assert.equal(candidate.validThrough, '2026-12-31');
  assert.deepEqual(candidate.weekdays, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(candidate.capStatus, 'unlimited');
  assert.equal(candidate.channel, 'in_store');
  assert.equal(candidate.benefitType, 'instant_discount');
  assert.equal(candidate.stackingPolicy, 'not_accumulative');
  assert.equal(candidate.audience, 'communication_recipients_only');
  assert.ok(candidate.paymentModes.includes('qr'));
  assert.ok(candidate.paymentModes.includes('transfer'));
  assert.ok(candidate.paymentModes.includes('account_balance'));
});

test('isolates Coto numbered legal offers so their payment terms never leak into adjacent offers', () => {
  const legal = [
    'LEGALES COTO',
    'Términos y Condiciones de Descuentos',
    'PRODUCTOS EXCLUIDOS: NO INCLUYE ELECTRODOMÉSTICOS, NEUMÁTICOS NI RODADOS. COTO C.I.C.S.A.',
    'DESCUENTO VÁLIDO EN LA REPÚBLICA ARGENTINA EL 11 DE DICIEMBRE DE 2026. VÁLIDO PARA SUCURSALES COTO DE CABA, BUENOS AIRES, NEUQUÉN, MENDOZA, ENTRE RÍOS Y SANTA FE. NO ACUMULABLE CON OTRAS PROMOCIONES VIGENTES.',
    '(1) BENEFICIO VÁLIDO EXCLUSIVAMENTE EN LA REPÚBLICA ARGENTINA PARA PAGOS A TRAVÉS DE MERCADO PAGO MEDIANTE ESCANEO DEL CÓDIGO QR CON LA APP, UTILIZANDO TODOS LOS MEDIOS DE PAGO DENTRO DE LA APP. EL BENEFICIO CONSISTE EN UN 25% DE DESCUENTO, SIN TOPE DE REINTEGRO, EN COMPRAS EN TODAS LAS SUCURSALES DE COTO. EL BENEFICIO SE REALIZARÁ EN LÍNEA DE CAJAS SOBRE EL PRECIO DE CONTADO. INCLUYE ELECTRODOMÉSTICOS, NEUMÁTICOS Y RODADOS. APLICAN EXCLUSIONES.',
    '(2) VÁLIDO EN COMPRAS A PARTIR DE $150.000 PAGANDO CON QR DE MERCADO PAGO CON TARJETA DE CRÉDITO MERCADO PAGO. CFTNA 0%.',
    '(3) EL DESCUENTO DEL 15% SE EFECTUARÁ ABONANDO CON CUALQUIER TARJETA DE CRÉDITO EN UN PAGO.',
  ].join('\n');
  const candidates = interpretCotoLegalText(legal, {
    retailer: 'Coto', sourceId: 'coto-retailer-legal',
    sourceUrl: 'https://www.coto.com.ar/legales/',
  });
  const mercadoPago = candidates.find(item => item.value === 25 && item.paymentKeywords.includes('mercado pago'));
  assert.ok(mercadoPago);
  assert.equal(mercadoPago.validThrough, '2026-12-11');
  assert.deepEqual(mercadoPago.weekdays, [5]);
  assert.equal(mercadoPago.capStatus, 'unlimited');
  assert.equal(mercadoPago.channel, 'in_store');
  assert.equal(mercadoPago.benefitType, 'instant_discount');
  assert.equal(mercadoPago.stackingPolicy, 'not_accumulative');
  assert.equal(mercadoPago.scopePolicy, 'specific_inclusion_overrides_general_exclusion_pending_review');
  assert.deepEqual(mercadoPago.scopeConflictCategories, ['electrodomésticos', 'neumáticos', 'rodados']);
  assert.ok(mercadoPago.missingChecks.includes('scopeConflictReview'));
  assert.ok(mercadoPago.paymentModes.includes('qr'));
  assert.ok(mercadoPago.paymentModes.includes('app'));
  const genericCard = candidates.find(item => item.value === 15);
  assert.ok(genericCard);
  assert.equal(genericCard.paymentKeywords.includes('mercado pago'), false);
});


test('classifies Mercado Pago QR installment financing separately from discounts and captures CFT', () => {
  const two = interpretPromotionText(
    '2 CUOTAS SIN INTERÉS. L M M J V S D. Exclusivo en sucursales. Pagando con QR tarjeta de crédito Mercado Pago en compras a partir de $50.000 a $149.000. No válido para venta online. Aplican exclusiones.',
    { retailer: 'Coto', sourceId: 'coto-retailer-promotions' },
  ).find(item => item.mechanic === 'installments');
  assert.ok(two);
  assert.equal(two.installmentCount, 2);
  assert.deepEqual(two.weekdays, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(two.financingTerms.interestType, 'no_interest');
  assert.equal(two.minimumPurchaseArs, 50000);
  assert.equal(two.maximumPurchaseArs, 149000);
  assert.equal(two.channel, 'in_store');
  assert.ok(two.paymentModes.includes('qr'));
  assert.ok(two.paymentModes.includes('credit_card'));
  assert.equal(two.calculatorEligible, false);

  const three = interpretPromotionText(
    '3 CUOTAS SIN INTERÉS. Válido en compras a partir de $150.000 con tarjeta de crédito Mercado Pago en un QR de Mercado Pago. CFTNA:0%. Tasa fija nominal y efectiva anual 0%. No aplica para venta online.',
    { retailer: 'Coto', sourceId: 'coto-retailer-promotions' },
  ).find(item => item.mechanic === 'installments');
  assert.ok(three);
  assert.equal(three.installmentCount, 3);
  assert.equal(three.financingTerms.interestType, 'no_interest');
  assert.equal(three.financingTerms.cftnaPercent, 0);
  assert.equal(three.financingTerms.tnaPercent, 0);
  assert.equal(three.financingTerms.teaPercent, 0);
  assert.equal(three.minimumPurchaseArs, 150000);
  assert.equal(three.maximumPurchaseArs, null);
  assert.equal(three.calculatorEligible, false);
});

test('keeps different installment tiers separate when a Coto legal page lists them together', () => {
  const legal = [
    'LEGALES COTO',
    'Términos y Condiciones de Descuentos',
    'DESCUENTOS VÁLIDOS EN LA REPÚBLICA ARGENTINA DURANTE DICIEMBRE DE 2026.',
    '(1) 2 CUOTAS SIN INTERÉS. Exclusivo en sucursales. Compras a partir de $50.000 a $149.000 con tarjeta de crédito Mercado Pago en QR. No válido para venta online.',
    '(2) 3 CUOTAS SIN INTERÉS. Válido en compras a partir de $150.000 con tarjeta de crédito Mercado Pago en QR. CFTNA:0%. TNA:0%. TEA:0%. No válido para venta online.',
  ].join('\n');
  const offers = interpretCotoLegalText(legal, { retailer: 'Coto' })
    .filter(item => item.mechanic === 'installments');
  assert.deepEqual(offers.map(item => item.installmentCount), [2, 3]);
  assert.equal(offers[0].minimumPurchaseArs, 50000);
  assert.equal(offers[0].maximumPurchaseArs, 149000);
  assert.equal(offers[0].financingTerms.cftnaPercent, null);
  assert.equal(offers[1].minimumPurchaseArs, 150000);
  assert.equal(offers[1].maximumPurchaseArs, null);
  assert.equal(offers[1].financingTerms.cftnaPercent, 0);
});


test('does not classify excluded Mercado Pago or NFC as eligible payment methods', () => {
  const candidates = interpretPromotionText(
    '20% de descuento los lunes. Pagando con tarjetas Visa y Mastercard del Banco Comafi mediante MODO. EXCLUSIONES: no será aplicado en aquellas compras realizadas a través de MercadoPago; pagos efectuados con tecnología NFC no son válidos.',
    { retailer: 'Coto', sourceId: 'coto-retailer-legal' },
  ).filter(item => item.mechanic === 'percentage_discount');
  assert.equal(candidates.length, 1);
  assert.ok(candidates[0].paymentKeywords.includes('modo'));
  assert.ok(candidates[0].paymentKeywords.includes('visa'));
  assert.equal(candidates[0].paymentKeywords.includes('mercado pago'), false);
  assert.equal(candidates[0].paymentModes.includes('nfc'), false);
  assert.equal(candidates[0].paymentPolicy, 'unambiguous');
});


test('TCI legal clauses keep each promotion separate and prevent financing-rate bleed', () => {
  const legal = [
    'INFORMACIÓN LEGAL DE TARJETA COTO TCI',
    'DESCUENTOS, OFERTAS Y PROMOCIONES',
    'PROMOCIONES VIGENTES DEL 01/12/2026 al 31/12/2026',
    'PROMO 20% DESCUENTO',
    'PROMOCIÓN VÁLIDA PARA LOS DÍAS LUNES CON TARJETA DE CRÉDITO COTO TCI. EL 20% DE DESCUENTO SE REALIZARÁ EN 1 PAGO EN LÍNEA DE CAJAS SOBRE EL PRECIO DE CONTADO. NO ACUMULABLE CON OTROS DESCUENTOS OFERTAS Y/O PROMOCIONES BANCARIAS.',
    'PROMO COTO DIGITAL',
    '20% DE DESCUENTO EN TODOS LOS PRODUCTOS EN UN SOLO PAGO VÁLIDO TODOS LOS MARTES. SIN LIMITE DE REINTEGRO. NO ACUMULA CON OTRAS PROMOCIONES.',
    'PROMO 2 CUOTAS',
    'PROMOCIÓN VÁLIDA PARA COMPRAS REALIZADAS CON TARJETA TCI. COSTO FINANCIERO TOTAL EFECTIVO ANUAL 126,52%. TNA: 78,00% - TEA: 108,75%.',
    'PROMO 18 CUOTAS',
    'PROMOCIÓN VÁLIDA PARA COMPRAS REALIZADAS CON TARJETA TCI. COSTO FINANCIERO TOTAL EFECTIVO ANUAL 149,86%. TNA: 83,00% - TEA: 119,45%.',
    'CFTEA 149,86%',
    '12 CUOTAS SIN INTERÉS',
    'PROMOCIÓN VÁLIDA PARA COMPRAS REALIZADAS CON TARJETA TCI. COSTO FINANCIERO TOTAL EFECTIVO ANUAL 0%. TNA: 0% - TEA: 0%.',
  ].join('\n');
  const candidates = interpretCotoTciLegalText(legal, {
    retailer: 'Coto TCI', sourceId: 'coto-tci-legal',
  });
  const discount = candidates.filter(item => item.legalTitle === 'PROMO 20% DESCUENTO');
  assert.equal(discount.length, 1);
  assert.deepEqual(discount[0].weekdays, [1]);
  assert.ok(discount[0].paymentKeywords.includes('coto tci'));
  assert.equal(discount[0].stackingPolicy, 'not_accumulative');
  assert.ok(discount[0].legalText.includes('NO ACUMULABLE'));
  assert.ok(discount[0].legalTextLength > 100);
  assert.equal(discount[0].legalTextLength, discount[0].legalText.length);
  assert.equal(candidates.find(item => item.legalTitle === 'PROMO COTO DIGITAL').weekdays[0], 2);
  const two = candidates.find(item => item.legalTitle === 'PROMO 2 CUOTAS');
  assert.equal(two.financingTerms.cftPercent, 126.52);
  assert.ok(two.legalText.includes('COSTO FINANCIERO TOTAL EFECTIVO ANUAL'));
  assert.ok(!two.legalText.includes('149,86%'));
  const eighteen = candidates.find(item => item.legalTitle === 'PROMO 18 CUOTAS');
  assert.equal(eighteen.financingTerms.cftPercent, 149.86);
  assert.notEqual(eighteen.financingTerms.interestType, 'no_interest', 'a positive CFTEA/TNA/TEA offer must not inherit the zero-interest label from a later offer');
  const zero = candidates.find(item => item.legalTitle === '12 CUOTAS SIN INTERÉS');
  assert.ok(zero);
  assert.equal(zero.financingTerms.cftPercent, 0);
  assert.equal(zero.financingTerms.tnaPercent, 0);
  assert.equal(zero.financingTerms.teaPercent, 0);
  assert.equal(zero.financingTerms.interestType, 'no_interest');
  assert.equal(zero.installmentCount, 12);
  for (const candidate of candidates) {
    assert.equal(candidate.validFrom, '2026-12-01');
    assert.equal(candidate.validThrough, '2026-12-31');
  }
});


test('TCI promotion count is discovered dynamically when the monthly catalogue changes', () => {
  const makeLegal = (count) => [
    'INFORMACIÓN LEGAL DE TARJETA COTO TCI',
    'Términos y Condiciones de Descuentos',
    'PROMOCIONES VIGENTES DEL 01/12/2026 al 31/12/2026',
    ...Array.from({ length: count }, (_, index) => [
      `PROMO ${index + 2} CUOTAS`,
      `PROMOCIÓN VÁLIDA PARA COMPRAS CON TARJETA TCI. ${index + 2} CUOTAS. COSTO FINANCIERO TOTAL EFECTIVO ANUAL ${100 + index},00%.`,
    ]).flat(),
  ].join('\n');
  for (const expectedCount of [6, 8, 12]) {
    const candidates = interpretCotoTciLegalText(makeLegal(expectedCount), {
      retailer: 'Coto TCI', sourceId: 'coto-tci-legal',
    });
    assert.equal(candidates.length, expectedCount);
    assert.equal(new Set(candidates.map(item => item.legalTitle)).size, expectedCount);
    for (const candidate of candidates) {
      assert.ok(candidate.legalText);
      assert.equal(candidate.legalTextLength, candidate.legalText.length);
    }
  }
});

test('TCI shared product exclusions attach to every offer without contaminating installment terms', () => {
  const legal = [
    'Términos y Condiciones de Descuentos',
    'PROMOCIONES VIGENTES DEL 01/12/2026 al 31/12/2026',
    'PROMO 20% DESCUENTO',
    '20% los lunes con tarjeta de crédito Coto TCI. No acumulable con promociones bancarias.',
    'PROMO 2 CUOTAS',
    'Compras con tarjeta TCI. CFTEA 126,52%.',
    '12 CUOTAS SIN INTERÉS',
    'Compras con tarjeta TCI. CFTEA 0%.',
    'PRODUCTOS EXCLUIDOS: NO INCLUYE ELECTRODOMÉSTICOS, NEUMÁTICOS NI RODADOS.',
  ].join('\n');
  const candidates = interpretCotoTciLegalText(legal, {
    retailer: 'Coto TCI', sourceId: 'coto-tci-legal',
  });
  assert.equal(candidates.length, 3);
  for (const candidate of candidates) {
    assert.ok(candidate.globalRestrictions);
    assert.equal(candidate.globalRestrictions.appliesTo, 'all_tci_promotions');
    assert.match(candidate.globalRestrictions.rawLegalText, /PRODUCTOS EXCLUIDOS/);
    assert.match(candidate.legalText, /^PROMO|^12 CUOTAS/);
    assert.equal(candidate.legalText.includes('PRODUCTOS EXCLUIDOS'), false);
  }
  assert.equal(candidates.find(item => item.legalTitle === 'PROMO 2 CUOTAS').financingTerms.cftPercent, 126.52);
  assert.equal(candidates.find(item => item.legalTitle === '12 CUOTAS SIN INTERÉS').financingTerms.cftPercent, 0);
});

test('Coto selector headings isolate financing terms without a discount validity anchor', () => {
  const legal = [
    '## Términos y Condiciones de Descuentos',
    'Seleccionar legal para filtrar:',
    '',
    'PRODUCTOS EXCLUIDOS PARA TODOS LOS DESCUENTOS Y O PROMOCIONES',
    '',
    'PRODUCTOS EXCLUIDOS: NO INCLUYE ELECTRODOMÉSTICOS, NEUMÁTICOS NI RODADOS. COTO C.I.C.S.A.',
    '',
    'GALICIA CYBER CUOTAS DICIEMBRE',
    '',
    'OFERTAS VÁLIDAS EN LA REPÚBLICA ARGENTINA DEL 01/12/2026 AL 08/12/2026. 3, 6, 9 Y 18 CUOTAS SIN INTERÉS CON VISA, MASTERCARD Y AMERICAN EXPRESS. BANCO GALICIA. NO ACUMULABLE.',
    '',
    'BANCO CIUDAD 18 CUOTAS DICIEMBRE',
    '',
    'FINANCIACIÓN VÁLIDA EN LA REPÚBLICA ARGENTINA TODOS LOS SÁBADOS Y DOMINGOS DESDE EL 01/12/2026 AL 31/12/2026. 18 CUOTAS FIJAS SIN INTERÉS CON TARJETAS VISA Y MASTERCARD DEL BANCO CIUDAD.',
    '',
    'VISA NFC – EXCLUSIVO COMPRAS PRESENCIALES',
    '',
    'LA PROMOCIÓN ESTARÁ VIGENTE TODOS LOS JUEVES. 30% DE DESCUENTO PAGANDO CON VISA NFC Y APPLE PAY.',
  ].join('\n');
  const candidates = interpretCotoLegalText(legal, { retailer: 'Coto', sourceId: 'coto-retailer-legal' });
  const galicia = candidates.find(item => item.legalTitle === 'GALICIA CYBER CUOTAS DICIEMBRE' && item.mechanic === 'installments');
  const ciudad = candidates.find(item => item.legalTitle === 'BANCO CIUDAD 18 CUOTAS DICIEMBRE' && item.mechanic === 'installments');
  assert.ok(galicia);
  assert.ok(ciudad);
  assert.ok(galicia.sourceExcerpt.includes('BANCO GALICIA'));
  assert.ok(!galicia.sourceExcerpt.includes('BANCO CIUDAD'));
  assert.ok(!galicia.sourceExcerpt.includes('VISA NFC'));
  assert.ok(ciudad.sourceExcerpt.includes('BANCO CIUDAD'));
  assert.ok(!ciudad.sourceExcerpt.includes('BANCO GALICIA'));
  assert.ok(!ciudad.sourceExcerpt.includes('VISA NFC'));
});

test('Coto complete legal blocks resolve title and validity without inventing absent minimum or cap', () => {
  const legal = [
    'BANCO ICBC JUEVES – EXCLUSIVO COMPRAS PRESENCIALES',
    'DESCUENTO VÁLIDO EN LA REPÚBLICA ARGENTINA LOS DÍAS JUEVES DESDE EL 01 DE DICIEMBRE HASTA EL 31 DE DICIEMBRE DE 2026.',
    '20% DE DESCUENTO PARA CARTERA DE CONSUMO CON VISA DÉBITO ICBC EN TODOS LOS PRODUCTOS EN SUCURSALES DE LA CADENA COTO.',
    'NO ACUMULABLE CON OTRAS PROMOCIONES VIGENTES. '.repeat(5),
  ].join('\n');
  const candidate = interpretCotoLegalText(legal, {
    retailer: 'Coto', sourceId: 'coto-retailer-legal',
    sourceUrl: 'https://www.coto.com.ar/legales/',
  }).find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.legalTitle, 'BANCO ICBC JUEVES – EXCLUSIVO COMPRAS PRESENCIALES');
  assert.equal(candidate.validFrom, '2026-12-01');
  assert.equal(candidate.validThrough, '2026-12-31');
  assert.equal(candidate.minimumPurchaseStatus, 'unknown');
  assert.equal(candidate.capStatus, 'unknown');
  assert.ok(!candidate.missingChecks.includes('completeLegalTerms'));
  assert.ok(!candidate.missingChecks.includes('exactValidity'));
  assert.ok(candidate.missingChecks.includes('minimumAndCap'));
  assert.ok(candidate.paymentKeywords.includes('visa'));
  assert.equal(candidate.calculatorEligible, false);
});

test('Coto legal ranges with a shared month and explicit weekdays preserve the full period', () => {
  const legal = [
    'BANCO ICBC CUENTA SUELDO DICIEMBRE',
    'DESCUENTO VÁLIDO EN LA REPÚBLICA ARGENTINA LOS DÍAS JUEVES 3 Y JUEVES 17 DE DICIEMBRE DE 2026.',
    '25% DE DESCUENTO CON TARJETAS VISA Y MASTERCARD EN SUCURSALES COTO.',
    'NO ACUMULABLE CON OTRAS PROMOCIONES VIGENTES.',
  ].join('\n');
  const candidate = interpretCotoLegalText(legal, { retailer: 'Coto' })
    .find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.validFrom, '2026-12-03');
  assert.equal(candidate.validThrough, '2026-12-17');
  assert.deepEqual(candidate.specificDates, ['2026-12-03', '2026-12-17']);
  assert.deepEqual(candidate.weekdays, [4]);
});

test('Coto shared exclusions do not create false scope conflicts from the phrase NO INCLUYE', () => {
  const globalExclusions = 'PRODUCTOS EXCLUIDOS: NO INCLUYE ELECTRODOMÉSTICOS, NEUMÁTICOS NI RODADOS.';
  assert.deepEqual(detectCotoScopeConflictCategories(
    '20% DE DESCUENTO CON VISA. NO INCLUYE ELECTRODOMÉSTICOS, NEUMÁTICOS NI RODADOS.',
    globalExclusions,
  ), []);
});

test('Coto scope conflict is retained only for a positive inclusion of a generally excluded category', () => {
  const globalExclusions = 'PRODUCTOS EXCLUIDOS: NO INCLUYE ELECTRODOMÉSTICOS, NEUMÁTICOS NI RODADOS.';
  assert.deepEqual(detectCotoScopeConflictCategories(
    'LA PROMOCIÓN INCLUYE ELECTRODOMÉSTICOS Y OTROS PRODUCTOS.',
    globalExclusions,
  ), ['electrodomésticos']);
});

test('Coto cap parser ignores numbered plan labels and reads the actual currency amount', () => {
  const text = 'APLICANDO EL SIGUIENTE DESCUENTO Y TOPE SEGÚN EL PLAN DEL USUARIO: (2) PLAN TURBO: 25% DE DESCUENTO CON TOPE DE $9.500 POR SEMANA.';
  const candidate = interpretPromotionText(text, { retailer: 'Coto', sourceId: 'coto-discounts-terms' })
    .find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.capStatus, 'amount');
  assert.equal(candidate.capArs, 9500);
});

test('Coto validity range crossing November to January assigns the start to the previous year', () => {
  const legal = [
    'Términos y Condiciones de Descuentos',
    'BANCO EJEMPLO PROMOCIÓN NOVIEMBRE A ENERO',
    'OFERTAS VÁLIDAS EN LA REPÚBLICA ARGENTINA DESDE EL 17 DE NOVIEMBRE AL 11 DE ENERO DE 2027.',
    '20% DE DESCUENTO CON TARJETA VISA EN SUCURSALES COTO.',
  ].join('\n');
  const candidate = interpretCotoLegalText(legal, { retailer: 'Coto', sourceId: 'coto-retailer-legal' })
    .find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.equal(candidate.validFrom, '2026-11-17');
  assert.equal(candidate.validThrough, '2027-01-11');
});

test('Coto legal interpreter recognizes plural credit and debit card instruments', () => {
  const candidates = interpretPromotionText(
    '30% DE DESCUENTO LOS MARTES CON TARJETAS DE CRÉDITO Y DÉBITO CABAL. NO ACUMULABLE CON OTRAS PROMOCIONES.',
    { retailer: 'Coto', sourceId: 'coto-discounts-terms' },
  );
  const candidate = candidates.find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.ok(candidate.paymentModes.includes('credit_card'));
  assert.ok(candidate.paymentModes.includes('debit_card'));
});

test('Coto legal candidates preserve the complete option text separately from the display excerpt', () => {
  const longCondition = 'CONDICIÓN COMPLETA DE LA PROMOCIÓN. '.repeat(260);
  const legal = [
    'BANCO SUPERVIELLE MODO FIN DE SEMANA',
    'DESCUENTOS VÁLIDOS EN LA REPÚBLICA ARGENTINA DESDE EL 05 DE DICIEMBRE HASTA EL 06 DE DICIEMBRE DE 2026.',
    '20% DE DESCUENTO PAGANDO CON QR DE MODO Y BANCO SUPERVIELLE EN SUCURSALES COTO.',
    longCondition,
    'NO ACUMULABLE CON OTRAS PROMOCIONES.',
  ].join('\n');
  const candidate = interpretCotoLegalText(legal, {
    retailer: 'Coto', sourceId: 'coto-retailer-legal',
  }).find(item => item.mechanic === 'percentage_discount');
  assert.ok(candidate);
  assert.ok(candidate.sourceExcerpt.length <= 6000);
  assert.ok(candidate.legalText.startsWith('DESCUENTOS VÁLIDOS EN LA REPÚBLICA ARGENTINA'));
  assert.ok(candidate.legalText.length > candidate.sourceExcerpt.length);
  assert.ok(candidate.legalText.includes('NO ACUMULABLE CON OTRAS PROMOCIONES.'));
});

test('TCI positive financing rates ending in ,00 are never classified as no interest', () => {
  const legal = [
    'PROMO 6 CUOTAS',
    'PROMOCIÓN VÁLIDA PARA COMPRAS CON TARJETA TCI. 6 CUOTAS. CFTEA 129,00%. TNA 78,00%. TEA 109,32%.',
    'PROMO 12 CUOTAS',
    'PROMOCIÓN VÁLIDA PARA COMPRAS CON TARJETA TCI. 12 CUOTAS. CFTEA 145,60%. TNA 83,00%. TEA 119,60%.',
    'PROMO 12 CUOTAS SIN INTERÉS',
    'PROMOCIÓN VÁLIDA PARA COMPRAS CON TARJETA TCI. 12 CUOTAS. CFTEA 0%. TNA 0%. TEA 0%.',
  ].join('\n');
  const candidates = interpretCotoTciLegalText(legal, { retailer: 'Coto TCI', sourceId: 'coto-tci-legal' });
  const six = candidates.find(item => item.legalTitle === 'PROMO 6 CUOTAS');
  const twelve = candidates.find(item => item.legalTitle === 'PROMO 12 CUOTAS');
  const zero = candidates.find(item => item.legalTitle === 'PROMO 12 CUOTAS SIN INTERÉS');
  assert.equal(six.financingTerms.cftPercent, 129);
  assert.equal(six.financingTerms.tnaPercent, 78);
  assert.notEqual(six.financingTerms.interestType, 'no_interest');
  assert.equal(twelve.financingTerms.cftPercent, 145.6);
  assert.equal(twelve.financingTerms.teaPercent, 119.6);
  assert.notEqual(twelve.financingTerms.interestType, 'no_interest');
  assert.equal(zero.financingTerms.interestType, 'no_interest');
});


test('Coto section audit recognizes distinct official validity wording and keeps every title separate', () => {
  const legal = [
    'Términos y Condiciones de Descuentos',
    '',
    'PRODUCTOS EXCLUIDOS PARA TODOS LOS DESCUENTOS Y O PROMOCIONES',
    '',
    'Productos excluidos: no incluye electrodomésticos. Coto C.I.C.S.A.',
    '',
    'BANCO SUPERVIELLE MARTES',
    '',
    'Vigente los martes del 01 de diciembre al 31 de diciembre de 2026. 20% de descuento.',
    '',
    'BANCO COMAFI MODO',
    '',
    'Promoción válida los días martes desde el 01/12/2026 hasta 31/12/2026 abonando a través de MODO.',
    '',
    'BANCO CIUDAD CUOTAS',
    '',
    'Financiación válida en la República Argentina desde el 01/12/2026 al 31/12/2026. 18 cuotas sin interés.',
    '',
    'OFERTA SEMANAL',
    '',
    'Ofertas válidas para consumo familiar en la República Argentina desde el 7 hasta el 13 de diciembre de 2026.',
    '',
    'PROMO CUMPLE',
    '',
    'Promoción vigente utilizando el cupón del 01/12/2026 al 30/12/2026.',
  ].join('\n');
  const audit = auditCotoLegalSections(legal);
  assert.equal(audit.length, 6);
  assert.equal(audit[0].validityStatus, 'not_applicable_shared_exclusions');
  assert.deepEqual(audit[1].validityMarkerKinds, ['explicit_validity_period']);
  assert.equal(audit[1].validityStatus, 'detected');
  assert.equal(audit[2].validityStatus, 'detected');
  assert.ok(audit[2].validityMarkerKinds.includes('promotion_validity'));
  assert.equal(audit[3].validityStatus, 'detected');
  assert.ok(audit[3].validityMarkerKinds.includes('financing_validity'));
  assert.equal(audit[4].validityStatus, 'detected');
  assert.ok(audit[4].validityMarkerKinds.includes('discount_or_offer_in_argentina'));
  assert.equal(audit[5].validityStatus, 'detected');
  assert.ok(audit[5].validityMarkerKinds.includes('explicit_validity_period'));
});


test('Coto monthly validity with de before the year keeps the whole month and plural weekday ranges', () => {
  const legal = [
    'Términos y Condiciones de Descuentos',
    '',
    'PRODUCTOS EXCLUIDOS PARA TODOS LOS DESCUENTOS Y O PROMOCIONES',
    '',
    'Productos excluidos: no incluye electrodomésticos. Coto C.I.C.S.A.',
    '',
    'AMERICAN EXPRESS CUOTAS DICIEMBRE',
    '',
    'Financiación válida en la República Argentina todos los viernes a domingos de diciembre de 2026, para compras en sucursales Coto y venta online, en 12 y 18 cuotas fijas sin interés. TNA 0%, TEA 0%, CFT 0%.',
  ].join('\n');
  const candidate = interpretCotoLegalText(legal, {
    retailer: 'Coto', sourceId: 'coto-discounts-terms',
  }).find(item => item.mechanic === 'installments');
  assert.ok(candidate);
  assert.equal(candidate.validFrom, '2026-12-01');
  assert.equal(candidate.validThrough, '2026-12-31');
  assert.deepEqual(candidate.weekdays, [5, 6, 7]);
  const section = auditCotoLegalSections(legal).find(item => item.title === 'AMERICAN EXPRESS CUOTAS DICIEMBRE');
  assert.equal(section.validityStatus, 'detected');
  assert.equal(section.validFrom, '2026-12-01');
  assert.equal(section.validThrough, '2026-12-31');
});
