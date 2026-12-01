const numberOrNull = (value) => {
  if (value == null || String(value).trim() === '') return null;
  const number = Number(String(value).trim().replace(',', '.'));
  return Number.isFinite(number) ? number : null;
};

export function parsePipeDelimitedLine(line) {
  const values = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === '|' && !quoted) {
      values.push(value);
      value = '';
    } else {
      value += char;
    }
  }
  if (quoted) throw new Error('Fila SEPA inválida: comillas sin cerrar.');
  values.push(value.replace(/\r$/, ''));
  return values;
}

export function parsePipeCsv(text) {
  const lines = String(text).split(/\r?\n/).filter((line) => line.length > 0);
  if (!lines.length) return [];
  const headers = parsePipeDelimitedLine(lines[0]).map((field) => field.trim());
  return lines.slice(1).map((line) => {
    const values = parsePipeDelimitedLine(line);
    if (values.length !== headers.length) {
      throw new Error(`Fila SEPA con ${values.length} columnas; se esperaban ${headers.length}.`);
    }
    return Object.fromEntries(headers.map((header, index) => [header, values[index].trim()]));
  });
}

export function sepaBranchKey(row) {
  return [row.id_comercio, row.id_bandera, row.id_sucursal].join(':');
}

export function normalizeSepaBranch(row, commerce = {}) {
  const type = String(row.sucursales_tipo ?? '').trim();
  const isWeb = type.toLocaleLowerCase('es-AR') === 'web';
  const latitude = numberOrNull(row.sucursales_latitud);
  const longitude = numberOrNull(row.sucursales_longitud);
  return {
    source: 'SEPA',
    sourceBranchId: sepaBranchKey(row),
    retailerId: String(row.id_comercio ?? ''),
    bannerId: String(row.id_bandera ?? ''),
    branchId: String(row.id_sucursal ?? ''),
    retailer: row.comercio_bandera_nombre || commerce.comercio_bandera_nombre || commerce.comercio_razon_social || '',
    branchName: row.sucursales_nombre || '',
    branchType: type,
    channel: isWeb ? 'online' : 'in_store',
    address: isWeb
      ? (row.sucursales_observaciones || row.sucursales_nombre || '')
      : [row.sucursales_calle, row.sucursales_numero, row.sucursales_localidad, row.sucursales_provincia]
          .filter(Boolean).join(', '),
    postalCode: row.sucursales_codigo_postal || null,
    locality: row.sucursales_localidad || null,
    province: row.sucursales_provincia || null,
    latitude,
    longitude,
  };
}

export function normalizeSepaProduct(row, branch, observedAt = null) {
  const isEan = String(row.productos_ean ?? '') === '1';
  const rawEan = String(row.productos_ean === '1' ? row.id_producto : '').trim();
  const ean = isEan && /^\d{8,13}$/.test(rawEan) ? rawEan : null;
  const listPrice = numberOrNull(row.productos_precio_lista);
  if (listPrice == null || listPrice <= 0) return null;

  const promotions = [1, 2].flatMap((number) => {
    const price = numberOrNull(row[`productos_precio_unitario_promo${number}`]);
    const terms = String(row[`productos_leyenda_promo${number}`] ?? '').trim();
    if (price == null && !terms) return [];
    return [{
      slot: number,
      price,
      terms: terms || null,
      // SEPA publishes the declared promo text. Eligibility and stacking must
      // be interpreted and verified before this is applied to a basket.
      status: 'requires_terms_verification',
    }];
  });

  return {
    source: 'SEPA',
    sourceBranchId: branch.sourceBranchId,
    retailer: branch.retailer,
    branchName: branch.branchName,
    channel: branch.channel,
    branchType: branch.branchType,
    ean,
    retailerProductId: String(row.id_producto ?? ''),
    eanVerified: Boolean(ean),
    description: String(row.productos_descripcion ?? '').trim(),
    brand: String(row.productos_marca ?? '').trim() || null,
    presentation: {
      quantity: numberOrNull(row.productos_cantidad_presentacion),
      unit: String(row.productos_unidad_medida_presentacion ?? '').trim() || null,
      referencePrice: numberOrNull(row.productos_precio_referencia),
      referenceQuantity: numberOrNull(row.productos_cantidad_referencia),
      referenceUnit: String(row.productos_unidad_medida_referencia ?? '').trim() || null,
    },
    listPrice,
    promotions,
    observedAt,
    priceDate: observedAt,
    // SEPA records a declared price per branch; it does not provide live shelf
    // inventory. Never infer stock from the presence of this row.
    stock: 'not_reported',
  };
}
