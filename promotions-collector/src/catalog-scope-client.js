const SUPPORTED_RETAILERS = new Set(['Carrefour', 'Jumbo', 'Disco', 'Vea', 'DIA', 'ChangoMás']);

/**
 * Reads only products already observed through successful live catalogue searches.
 * This is deliberately marked partial: it is not the retailer's complete assortment.
 */
export async function fetchRetailerScopeCatalog({ apiBaseUrl, retailer, fetchImpl = fetch }) {
  if (!SUPPORTED_RETAILERS.has(String(retailer ?? ''))) {
    return { retailer: retailer ?? null, products: [], complete: false, coverage: 'unsupported_retailer' };
  }
  if (!apiBaseUrl) {
    return { retailer, products: [], complete: false, coverage: 'catalog_api_not_configured' };
  }

  let url;
  try {
    url = new URL('/catalogo/alcance-promos', apiBaseUrl);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('invalid_api_url');
    url.searchParams.set('supermercado', retailer);
  } catch {
    return { retailer, products: [], complete: false, coverage: 'invalid_catalog_api_url' };
  }

  try {
    const response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) return { retailer, products: [], complete: false, coverage: 'catalog_api_unavailable', status: response.status };
    const body = await response.json();
    if (body?.retailer !== retailer || !Array.isArray(body.products)) {
      return { retailer, products: [], complete: false, coverage: 'catalog_api_invalid_response' };
    }
    const products = body.products.filter((item) => /^\d{8,14}$/.test(String(item.ean ?? '')))
      .map((item) => ({
        store_id: retailer,
        ean: String(item.ean),
        brand_id: item.brand ? String(item.brand).toLocaleLowerCase('es-AR') : null,
        brand_name: item.brand ?? null,
        product_id: item.product_id ?? null,
        product_name: item.name ?? null,
        product_aliases: [item.variant, item.name].filter(Boolean),
        product_family_id: null,
        product_family_name: null,
        category_id: item.category_id ?? null,
        category_name: item.category_name ?? null,
      }));
    return {
      retailer,
      products,
      complete: false,
      coverage: ['observed_search_memory', 'observed_search_and_harvest'].includes(body.coverage) ? body.coverage : 'partial_catalogue',
      observedCount: products.length,
      note: body.note ?? 'Catálogo parcial: solo productos observados en búsquedas anteriores; no representa el surtido completo.',
    };
  } catch (error) {
    return { retailer, products: [], complete: false, coverage: 'catalog_api_error', error: String(error?.message ?? error) };
  }
}
