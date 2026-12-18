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
  assert.equal(candidate.validFrom, '2026-12-01', 'the stated December Thursday recurrence starts on December 1');
  assert.equal(candidate.validThrough, '2026-12-31');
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



test('promotion weekday text takes precedence over the selected discovery tab', () => {
  const candidate = interpretPromotionText(
    '15% de descuento los martes pagando con Mercado Pago.',
    { selectedWeekday: 1, evidencePart: 'weekday:Lunes' },
  ).find(item => item.mechanic === 'percentage_discount');

  assert.ok(candidate);
  assert.deepEqual(candidate.weekdays, [2]);
  assert.equal(candidate.evidencePart, 'weekday:Lunes');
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


test('preserves explicit every-day terms even when capture selected a single weekday tab', () => {
  const candidate = interpretPromotionText(
    '15% de descuento todos los días pagando con Mercado Pago.',
    { selectedWeekday: 4, evidencePart: 'weekday:Jueves' },
  ).find(item => item.mechanic === 'percentage_discount');

  assert.ok(candidate);
  assert.deepEqual(candidate.weekdays, [1, 2, 3, 4, 5, 6, 7]);
});

test('rejects zero and out-of-range percentage values from noisy page text', () => {
  const zero = interpretPromotionText('Descuento 0% en productos seleccionados.')
    .filter(item => item.mechanic === 'percentage_discount');
  const over = interpretPromotionText('Descuento 150% en productos seleccionados.')
    .filter(item => item.mechanic === 'percentage_discount');

  assert.deepEqual(zero, []);
  assert.deepEqual(over, []);
});


test('parses the exact Carrefour December 2026 Mercado Pago legal without losing adjacent conditions', () => {
  const legal = [
    'Todos los jueves de Diciembre.',
    '15% de descuento SIN TOPE en tu compra.',
    'Acumulable con todas las promos.',
    'Exclusivo con dinero en cuenta. Mínimo de compra $20.000.',
    'Beneficio válido exclusivamente en la República Argentina, hasta el 31/12/2026.',
    'Para pagos realizados a través del servicio de procesamiento de pagos de Mercado Pago operado por MercadoLibre S.R.L. a través del escaneo del código QR con la app de Mercado Pago, eligiendo como medio de pago dinero en cuenta.',
    'El beneficio consiste en un 15% de descuento, sin tope de reintegro, en toda tu compra en todas las sucursales de Hipermercados Carrefour, Carrefour Market y Carrefour Express.',
    'No válido para www.carrefour.com.ar ni Carrefour Maxi.',
    'El beneficio se realizará en línea de cajas sobre el precio de contado.',
    'Promoción no válida para compras en cuotas con tarjetas de crédito emitidas en el exterior, tarjetas de compra y/o orden de compra.',
    'Compras abonadas en euros, dólares ni tickets o con la aplicación de Mercado Pago ni tarjetas de programas de ayuda social.',
    'Solo para consumo familiar. No incluye cajas navideñas.',
    'La promoción no incluye carnicería, fiambrería, huevos de gallina, frutas, verduras, electros, bazar, ferretería, automotor, juguetería, librería, cocina, jardinería, textil, ofertón por bulto, pack familiar ni precio Súper Bajo, ni productos de la campaña Bajamos los Precios.',
    'Mínimo de compra $20.000.'
  ].join(' ');

  const candidate = interpretPromotionText(legal, {
    owner: 'Carrefour',
    sourceId: 'carrefour-retailer-promotions',
    sourceUrl: 'https://www.carrefour.com.ar/promociones',
    selectedWeekday: 4,
    evidencePart: 'weekday:Jueves',
  }).find(item => item.mechanic === 'percentage_discount');

  assert.ok(candidate, 'the official legal should produce a percentage candidate');
  assert.equal(candidate.value, 15);
  assert.deepEqual(candidate.weekdays, [4]);
  assert.equal(candidate.validFrom, null, 'an expiry-only legal must not become a one-day promotion');
  assert.equal(candidate.validThrough, '2026-12-31');
  assert.equal(candidate.minimumPurchaseArs, 20000);
  assert.equal(candidate.capStatus, 'unlimited');
  assert.equal(candidate.stackingPolicy, 'accumulative');
  assert.ok(candidate.paymentKeywords.includes('mercado pago'));
  assert.ok(candidate.paymentModes.includes('qr'));
  assert.ok(candidate.paymentModes.includes('account_balance'));
  assert.equal(candidate.channel, 'in_store');
  assert.ok(candidate.exclusions.some(item => /carnicer[ií]a/i.test(item)));
  assert.equal(candidate.calculatorEligible, false);
});


test('keeps a Carrefour Mercado Pago promotion card attached to its own full legal text on a multi-promotion page', () => {
  const capturedPage = [
    'Todos los jueves de Diciembre Comprando en: 15 % de descuento',
    '15% de descuento SIN TOPE en tu compra. Acumulable con todas las promos. Exclusivo con dinero en cuenta. Mínimo de compra $20.000. Ver exclusiones en el legal Ver legal',
    '-BENEFICIO VÁLIDO EXCLUSIVAMENTE EN LA REPÚBLICA ARGENTINA, HASTA EL 31/12/2026.',
    'PARA PAGOS REALIZADOS A TRAVÉS DEL SERVICIO DE PROCESAMIENTO DE PAGOS DE MERCADO PAGO OPERADO POR MERCADOLIBRE S.R.L. A TRAVÉS DEL ESCANEO DEL CÓDIGO QR CON LA APP DE MERCADO PAGO, ELIGIENDO COMO MEDIO DE PAGO DINERO EN CUENTA.',
    'EL BENEFICIO CONSISTE EN UN 15% DE DESCUENTO, SIN TOPE DE REINTEGRO, EN TODA TU COMPRA EN TODAS LAS SUCURSALES DE HIPERMERCADOS CARREFOUR, CARREFOUR MARKET Y CARREFOUR EXPRESS.',
    'NO VÁLIDO PARA WWW.CARREFOUR.COM.AR NI CARREFOUR MAXI. EL BENEFICIO ESTARÁ A CARGO DE INC S.A. Y SE REALIZARÁ EN LÍNEA DE CAJAS SOBRE EL PRECIO DE CONTADO.',
    'PROMOCIÓN NO VÁLIDA PARA COMPRAS EN CUOTAS CON TARJETAS DE CRÉDITO EMITIDAS EN EL EXTERIOR, TARJETAS DE COMPRA Y/U ORDEN DE COMPRA Y/O SIMILARES EMITIDAS POR CARREFOUR ARGENTINA, COMPRAS ABONADAS EN EUROS, DÓLARES NI TICKETS O CON LA APLICACIÓN DE MERCADO PAGO NI TARJETAS DE PROGRAMAS DE AYUDA SOCIAL.',
    'SOLO PARA CONSUMO FAMILIAR. NO INCLUYE CAJAS NAVIDEÑAS. LA PROMOCIÓN NO INCLUYE CARNICERÍA, FIAMBRERÍA, HUEVOS DE GALLINA, FRUTAS, VERDURAS, ELECTROS, BAZAR, FERRETERÍA, AUTOMOTOR, JUGUETERÍA, LIBRERÍA, COCINA, JARDINERÍA, TEXTIL, OFERTÓN POR BULTO, PACK FAMILIAR NI PRECIO SÚPER BAJO, NI PRODUCTOS DE LA CAMPAÑA BAJAMOS LOS PRECIOS. MÍNIMO DE COMPRA $20.000.',
    'Programando la entrega de tu pedido para los días Miércoles de Diciembre Comprando en: 20 % de descuento con tarjeta Visa del Banco Patagonia.'
  ].join(' ');

  const candidates = interpretPromotionText(capturedPage, {
    owner: 'Carrefour',
    sourceId: 'carrefour-retailer-promotions',
    sourceUrl: 'https://www.carrefour.com.ar/promociones',
    observedAt: '2026-12-17T16:50:00.000Z',
  });
  const candidate = candidates.find(item =>
    item.mechanic === 'percentage_discount' &&
    item.value === 15 &&
    item.paymentKeywords.includes('mercado pago')
  );

  assert.ok(candidate, 'the QR Mercado Pago legal must stay linked to its 15% card');
  assert.deepEqual(candidate.weekdays, [4]);
  assert.equal(candidate.validThrough, '2026-12-31');
  assert.equal(candidate.minimumPurchaseArs, 20000);
  assert.equal(candidate.capStatus, 'unlimited');
  assert.equal(candidate.stackingPolicy, 'accumulative');
  assert.equal(candidate.channel, 'in_store');
  assert.ok(candidate.paymentModes.includes('qr'));
  assert.ok(candidate.paymentModes.includes('account_balance'));
  assert.ok(candidate.exclusions.some(item => /carnicer[ií]a/i.test(item)));
  assert.equal(candidate.calculatorEligible, false, 'capture evidence alone must never activate a promotion');
});


test('keeps MaxiConsumo Mercado Pago recipient-only legal separate from neighbouring payment benefits', () => {
  const capturedPage = [
    'Lunes Martes Miércoles Jueves Viernes Sábado Domingo',
    'LEGALES LEGALES MERCADO PAGO',
    'Beneficio válido únicamente en la República Argentina los días lunes, martes, miércoles, jueves, viernes, sábados y domingos de Diciembre 2026, desde las 00:00 hs. y hasta las 23:59 hs. de dichos días.',
    'Únicamente para usuarios de Mercado Pago operado por Mercado Libre S.R.L. que hubieren recibido la presente comunicación.',
    'El Beneficio consiste en un descuento del 5% (cinco por ciento, para todas nuestras sucursales) aplicable en el acto, sin tope, sobre el valor de compra, en las cajas de los locales de MAXICONSUMO S.A. durante la Vigencia, a través del escaneo del Código QR de Mercado Pago y transferencia, solo con dinero en cuenta.',
    'Beneficio no acumulable con otras promociones y/o beneficios vigentes.',
    'LEGALES LEGALES TARJETA NARANJA 30% de reintegro pagando con QR desde la app Naranja X.'
  ].join(' ');

  const candidate = interpretPromotionText(capturedPage, {
    owner: 'MaxiConsumo',
    sourceId: 'maxiconsumo-official-offers',
    sourceUrl: 'https://www.maxiconsumo.com/promociones',
  }).find(item => item.mechanic === 'percentage_discount' && item.value === 5);

  assert.ok(candidate, 'the 5% Mercado Pago legal should be interpreted');
  assert.deepEqual(candidate.weekdays, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(candidate.capStatus, 'unlimited');
  assert.equal(candidate.stackingPolicy, 'not_accumulative');
  assert.equal(candidate.channel, 'in_store');
  assert.ok(candidate.paymentKeywords.includes('mercado pago'));
  assert.ok(candidate.paymentModes.includes('qr'));
  assert.ok(candidate.paymentModes.includes('account_balance'));
  assert.ok(candidate.sourceExcerpt.includes('hubieren recibido la presente comunicación'));
  assert.equal(candidate.calculatorEligible, false, 'recipient-only communication must not become a general benefit');
});

test('keeps DIA December Mercado Pago QR campaign conditions within the dated Wednesday card', () => {
  const capturedPage = [
    'MIÉRCOLES 16 Y 23 DE DICIEMBRE: QR: CAMPAÑA NÚMERO 14210693.',
    'BENEFICIO VÁLIDO EN MERCADO PAGO DE ARGENTINA DEL 14/12/2026 00:01 AL 27/12/2026 23:59, INCLUYENDO AMBAS FECHAS; O MIENTRAS DURE EL STOCK DE CUPONES; O HASTA ALCANZAR LA CANTIDAD DE $500000000 EN DESCUENTOS CONCEDIDOS A LOS USUARIOS, LO QUE SUCEDA PRIMERO, PARA PAGOS REALIZADOS A TRAVÉS DEL SERVICIO DE GESTIÓN DE PAGOS DE MERCADO PAGO EN LAS APPS DE MERCADO PAGO.',
    'EL BENEFICIO CONSISTE EN 15% EN PRODUCTOS O SERVICIOS SELECCIONADOS, EL LÍMITE DE DESCUENTO DEL BENEFICIO ES DE $1999999 POR USUARIO DE MERCADO PAGO, CON UN PAGO MÍNIMO DE $35000.',
    'ESTA CAMPAÑA NO SE APLICA A PRODUCTOS 1P (VENDIDOS POR MERCADO LIBRE). DESCUENTO NO CUMULATIVO CON OTRAS PROMOCIONES Y/O BENEFICIOS VIGENTES EN LOS COMERCIOS.',
    'ONLINE: CAMPAÑA NÚMERO 14881206. BENEFICIO VÁLIDO EN MERCADO PAGO DE ARGENTINA DEL 14/12/2026 00:01 AL 27/12/2026 23:59, O MIENTRAS DURE EL STOCK DE CUPONES, O HASTA ALCANZAR $20000000 EN DESCUENTOS CONCEDIDOS, LO QUE SUCEDA PRIMERO. PAGOS REALIZADOS A TRAVÉS DEL SERVICIO DE GESTIÓN DE PAGOS DE MERCADO PAGO EN LAS APPS DE MERCADO PAGO. EL BENEFICIO CONSISTE EN 15% EN PRODUCTOS O SERVICIOS SELECCIONADOS, EL LÍMITE DE DESCUENTO DEL BENEFICIO ES DE $1999999 POR USUARIO DE MERCADO PAGO, CON UN PAGO MÍNIMO DE $35000. DESCUENTO NO CUMULATIVO CON OTRAS PROMOCIONES Y/O BENEFICIOS VIGENTES EN LOS COMERCIOS.'
  ].join(' ');

  const candidates = interpretPromotionText(capturedPage, {
    owner: 'DIA',
    sourceId: 'dia-online-legal',
    sourceUrl: 'https://diaonline.supermercadosdia.com.ar/',
  });
  const mpCandidates = candidates.filter(item =>
    item.mechanic === 'percentage_discount' &&
    item.value === 15 &&
    item.paymentKeywords.includes('mercado pago')
  );
  assert.equal(mpCandidates.length, 2, 'in-store QR and online campaigns must remain separate');
  const candidate = mpCandidates.find(item =>
    item.minimumPurchaseArs === 35000 && item.weekdays.includes(3)
  );

  assert.ok(candidate, JSON.stringify(mpCandidates, null, 2));
  assert.deepEqual(candidate.weekdays, [3]);
  assert.equal(candidate.validFrom, '2026-12-14');
  assert.equal(candidate.validThrough, '2026-12-27');
  assert.equal(candidate.minimumPurchaseArs, 35000);
  assert.equal(candidate.capStatus, 'amount');
  assert.equal(candidate.capArs, 1999999);
  assert.equal(candidate.stackingPolicy, 'not_accumulative');
  assert.ok(candidate.paymentKeywords.includes('mercado pago'));
  assert.equal(candidate.calculatorEligible, false, 'selected products and campaign limits still require full verification');
});
