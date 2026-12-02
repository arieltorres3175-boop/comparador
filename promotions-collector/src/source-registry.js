/**
 * Official discovery endpoints for the weekly promotion refresh.
 *
 * These URLs are discovery/evidence sources, not proof that a promotion is
 * active. Every promotion must be linked to its complete legal terms and
 * exact validity dates before it can become calculator-eligible.
 */
export const OFFICIAL_PROMOTION_SOURCES = Object.freeze([
  {
    id: 'coto-retailer-legal',
    owner: 'Coto',
    kind: 'retailer_legal_and_catalog',
    url: 'https://www.coto.com.ar/legales/index.html',
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'carrefour-retailer-promotions',
    owner: 'Carrefour',
    kind: 'retailer_catalog_and_promotions',
    url: 'https://www.carrefour.com.ar/promociones',
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'carrefour-retailer-flyers',
    owner: 'Carrefour',
    kind: 'retailer_catalog',
    url: 'https://www.carrefour.com.ar/folletos-new',
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'carrefour-banco-promotions',
    owner: 'Carrefour Banco',
    kind: 'payment_provider_promotions',
    url: 'https://carrefourbanco.com.ar/promociones-carrefour/',
    cadenceDays: 7,
    authority: 'payment_provider',
  },
  {
    id: 'carrefour-banco-legal',
    owner: 'Carrefour Banco',
    kind: 'payment_provider_legal',
    url: 'https://carrefourbanco.com.ar/legales/',
    cadenceDays: 7,
    authority: 'payment_provider',
  },
  {
    id: 'modo-promotions-directory',
    owner: 'MODO',
    kind: 'payment_provider_promotions',
    url: 'https://www.modo.com.ar/promos',
    cadenceDays: 7,
    authority: 'payment_provider',
  },
  {
    id: 'modo-terms',
    owner: 'MODO',
    kind: 'payment_provider_legal',
    url: 'https://www.modo.com.ar/terminos-y-condiciones-app-modo',
    cadenceDays: 7,
    authority: 'payment_provider',
  },
  {
    id: 'bna-semana-nacion',
    owner: 'Banco Nación',
    kind: 'bank_promotions_directory',
    url: 'https://semananacion.com.ar/buscador?categoria=supermercados',
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'jumbo-retailer-legal',
    owner: 'Jumbo',
    kind: 'retailer_legal',
    url: 'https://www.jumbo.com.ar/legales',
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'disco-retailer-legal',
    owner: 'Disco',
    kind: 'retailer_legal',
    url: 'https://www.disco.com.ar/legales',
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'vea-retailer-terms',
    owner: 'Vea',
    kind: 'retailer_legal_and_terms',
    url: 'https://www.vea.com.ar/terminos-y-condiciones',
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'cuenta-dni-supermarket-promotions',
    owner: 'Banco Provincia - Cuenta DNI',
    kind: 'bank_promotions_and_legal',
    url: 'https://www.bancoprovincia.com.ar/cuentadni/contenidos/cdniBeneficios/detalle/supermercadosnini',
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'cuenta-dni-faq',
    owner: 'Banco Provincia - Cuenta DNI',
    kind: 'payment_method_terms',
    url: 'https://www.bancoprovincia.com.ar/cuentadni/contenidos/cdniIndividuosFaq',
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'santander-supermarket-benefits',
    owner: 'Banco Santander',
    kind: 'bank_promotions',
    url: 'https://www.santander.com.ar/personas/beneficios',
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'santander-salary-account-benefits',
    owner: 'Banco Santander',
    kind: 'bank_promotions_and_terms',
    url: 'https://www.santander.com.ar/personas/cuenta-sueldo',
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'bbva-benefits',
    owner: 'BBVA Argentina',
    kind: 'bank_promotions_and_legal',
    url: 'https://www.bbva.com.ar/beneficios/',
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'macro-benefits',
    owner: 'Banco Macro',
    kind: 'bank_promotions_and_legal',
    url: 'https://www.macro.com.ar/BENEFICIOS',
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'supervielle-benefits',
    owner: 'Banco Supervielle',
    kind: 'bank_promotions_and_legal',
    url: 'https://www.supervielle.com.ar/personas/beneficios',
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'mercado-pago-promotions',
    owner: 'Mercado Pago',
    kind: 'payment_provider_promotions',
    url: 'https://www.mercadopago.com.ar/promociones',
    cadenceDays: 7,
    authority: 'payment_provider',
  },
]);

export function validateOfficialSource(source) {
  if (!source || typeof source !== 'object') return false;
  if (!source.id || !source.owner || !source.kind || !source.url) return false;
  try {
    const url = new URL(source.url);
    return url.protocol === 'https:' && Boolean(url.hostname) &&
      Number.isInteger(source.cadenceDays) && source.cadenceDays > 0 &&
      ['retailer', 'payment_provider', 'bank'].includes(source.authority);
  } catch {
    return false;
  }
}

export function weeklyRefreshPlan(sources = OFFICIAL_PROMOTION_SOURCES) {
  return sources.filter(validateOfficialSource).map((source) => ({
    ...source,
    requiredEvidence: [
      'observed_at',
      'valid_from',
      'valid_through',
      'complete_legal_text',
      'legal_url',
      'payment_method',
      'minimum_purchase',
      'discount_cap',
      'excluded_products',
      'stacking_policy',
      'benefit_type',
      'branches_and_channel',
    ],
    activationPolicy: 'blocked_until_complete_legal_verified',
  }));
}
