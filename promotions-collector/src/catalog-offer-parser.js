const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();

export function inferCatalogSignals(text) {
  const value = normalize(text);
  const percent = [...value.matchAll(/(\d{1,3})\s*%\s*(?:DE\s*)?(?:DESCUENTO|OFF|DTO)?/gi)]
    .map(match => Number(match[1])).filter(number => number > 0 && number <= 100);
  const prices = [...value.matchAll(/(?:\$\s*)?(\d{1,3}(?:[.\s]\d{3})*(?:,\d{2})?)/g)]
    .map(match => match[1]).filter(Boolean);
  const rawBrands = value.match(/\b(?:LA SEREN[IÍ]SIMA|SANCOR|SER|ARMON[IÍ]A|DANONE|YOGUR[IÍ]SIMO|ILOLAY|TREGAR|MILKA|COCA[- ]COLA|QUILMES)\b/gi) || [];
  const canonicalBrands = rawBrands.map(item => {
    const key = item.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleUpperCase('es-AR');
    return key === 'LA SERENISIMA' ? 'LA SERENÍSIMA' : key === 'ARMONIA' ? 'ARMONÍA' : key === 'YOGURISIMO' ? 'YOGURÍSIMO' : key;
  });
  const brands = [...new Set(canonicalBrands)];
  const normalized = value.toLocaleLowerCase('es-AR');
  const quantityMechanics = [...normalized.matchAll(/\b(2\s*x\s*1|3\s*x\s*2|segunda unidad|segunda al|llevando\s+\d+)\b/gi)]
    .map(match => match[0]);
  return { discountPercentCandidates: [...new Set(percent)], priceCandidates: [...new Set(prices)], brandCandidates: brands, quantityMechanicCandidates: [...new Set(quantityMechanics)] };
}

export function buildCatalogOfferCandidate({ retailer, catalogId, pageNumber, imageUrl, imageSha256, ocrText, observedAt }) {
  const signals = inferCatalogSignals(ocrText);
  return {
    schemaVersion: 1, retailer, sourceType: 'catalog_image', sourceCatalogId: catalogId,
    sourcePage: pageNumber, sourceImageUrl: imageUrl, sourceImageSha256: imageSha256,
    observedAt, rawOcrText: normalize(ocrText), ...signals,
    productMatchStatus: 'needs_product_resolution', legalStatus: 'needs_legal_validation',
    calculatorEligible: false,
  };
}
