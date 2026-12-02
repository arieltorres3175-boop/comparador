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
    allowedHosts: ['meridional.carrefourbanco.com.ar', 'mco.bancodeserviciosfinancieros.com.ar', 'bancodeserviciosfinancieros.com.ar'], 
    cadenceDays: 7,
    authority: 'payment_provider',
  },
  {
    id: 'carrefour-banco-legal',
    owner: 'Carrefour Banco',
    kind: 'payment_provider_legal',
    url: 'https://carrefourbanco.com.ar/legales/',
    allowedHosts: ['meridional.carrefourbanco.com.ar', 'mco.bancodeserviciosfinancieros.com.ar', 'bancodeserviciosfinancieros.com.ar'], 
    cadenceDays: 7,
    authority: 'payment_provider',
  },
  {
    id: 'modo-promotions-directory',
    owner: 'MODO',
    kind: 'payment_provider_promotions',
    url: 'https://www.modo.com.ar/promos',
    allowedHosts: ['bna.com.ar', 'galicia.ar', 'bbva.com.ar', 'santander.com.ar', 'macro.com.ar', 'icbc.com.ar', 'bancocredicoop.coop', 'bancociudad.com.ar', 'supervielle.com.ar', 'bancosantafe.com.ar', 'bancoentrerios.com.ar', 'buepp.com.ar', 'comafi.com.ar', 'bancosantacruz.com', 'bancosanjuan.com', 'hipotecario.com.ar', 'bancopatagonia.com.ar', 'bancor.com.ar', 'bancodecorrientes.com.ar', 'naranjax.com', 'bancocolumbia.com.ar'], 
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
    allowedHosts: ['jumboargentinaio.vteximg.com.br'], 
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'disco-retailer-legal',
    owner: 'Disco',
    kind: 'retailer_legal',
    url: 'https://www.disco.com.ar/legales',
    allowedHosts: ['discoargentina.vteximg.com.br'], 
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'vea-retailer-terms',
    owner: 'Vea',
    kind: 'retailer_legal_and_terms',
    url: 'https://www.vea.com.ar/terminos-y-condiciones',
    allowedHosts: ['veaargentina.vteximg.com.br', 'veaargentina.vtexassets.com', 'supermercadosvea.com.ar'], 
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'cuenta-dni-supermarket-promotions',
    owner: 'Banco Provincia - Cuenta DNI',
    kind: 'bank_promotions_and_legal',
    url: 'https://www.bancoprovincia.com.ar/cuentadni/contenidos/cdniBeneficios/detalle/supermercadosnini',
    allowedHosts: ['bancoprovincia.bancainternet.com.ar'], 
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
    id: 'bna-supermarket-benefits',
    owner: 'Banco Nación',
    kind: 'bank_promotions_and_legal',
    url: 'https://www.bna.com.ar/Personas/DescuentosYPromociones/4551',
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'credicoop-supermarket-benefits',
    owner: 'Banco Credicoop',
    kind: 'bank_promotions_and_legal',
    url: 'https://www.beneficios.bancocredicoop.coop/',
    allowedHosts: ['bancocredicoop.coop'], 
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
    allowedHosts: ['content-us-7.content-cms.com', 'content-us-8.content-cms.com', 'content-us-1.static.content-cms.com'], 
    cadenceDays: 7,
    authority: 'bank',
  },
  {
    id: 'makro-weekly-offers',
    owner: 'Makro',
    kind: 'retailer_catalog_and_offers',
    url: 'https://makro.com.ar/ofertas/',
    allowedHosts: ['makro-com-ar.b-cdn.net'], 
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'makro-banking-benefits',
    owner: 'Makro',
    kind: 'retailer_and_bank_promotions',
    url: 'https://makro.com.ar/beneficios-bancarios/',
    allowedHosts: ['makro-com-ar.b-cdn.net'], 
    cadenceDays: 7,
    authority: 'retailer',
  },
  {
    id: 'makro-terms',
    owner: 'Makro',
    kind: 'retailer_legal_and_terms',
    url: 'https://makro.com.ar/condiciones/',
    allowedHosts: ['makro-com-ar.b-cdn.net'], 
    cadenceDays: 7,
    authority: 'retailer',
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
      'source_url_and_final_url',
      'legal_document_version_hash',
      'complete_legal_text_and_extraction_status',
      'valid_from',
      'valid_through',
      'complete_legal_text',
      'legal_url',
      'payment_method_and_card_type',
      'accepted_payment_mode_qr_nfc_pos_cash_account',
      'bank_and_issuer_requirements',
      'minimum_purchase',
      'discount_cap',
      'included_products_brands_categories_eans',
      'excluded_products_brands_categories_eans',
      'stacking_policy',
      'benefit_type',
      'branches_and_channel',
      'branch_ids_and_geographic_scope',
      'branch_specific_payment_acceptance_and_exceptions',
      'payment_terminal_and_checkout_constraints',
      'discount_percent_and_calculation_base',
      'cap_period_and_scope',
      'crediting_destination_and_deadline',
      'legal_search_path_and_link_evidence',
    ],
    activationPolicy: 'blocked_until_complete_legal_verified',
  }));
}
