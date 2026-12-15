const OFFICIAL_HOST = 'www.maxiconsumo.com';

function normalizeText(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function validGtin(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(digits.length)) return null;
  const body = digits.slice(0, -1);
  const expected = Number(digits.at(-1));
  const sum = [...body].reverse().reduce((total, digit, index) =>
    total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === expected ? digits : null;
}

function validateOfficialPdfUrl(sourceUrl) {
  let url;
  try { url = new URL(sourceUrl); } catch { throw new Error('La fuente PDF oficial debe ser una URL válida.'); }
  if (url.protocol !== 'https:' || url.hostname !== OFFICIAL_HOST ||
      !url.pathname.startsWith('/media/pdf_files/')) {
    throw new Error('La evidencia EAN solo puede proceder de PDFs oficiales HTTPS de Maxiconsumo.');
  }
  return url.toString();
}

function lineEans(line) {
  const found = [];
  const pattern = /\b(?:EAN(?:\s*-\s*13)?|GTIN(?:\s*-\s*14)?)\s*[:#]?\s*([0-9][0-9 .-]{6,20})/gi;
  for (const match of line.matchAll(pattern)) {
    const gtin = validGtin(match[1]);
    if (gtin) found.push(gtin);
  }
  // In printed brochures the barcode digits are often shown without an EAN label.
  if (!/\\b(?:COD(?:IGO)?\\.?\\s*(?:DE\\s*)?(?:INTERNO|INT))\\b/i.test(line)) {
    for (const match of line.matchAll(/(?:^|\\s)(\\d{8}|\\d{12,14})(?=\\s|$)/g)) {
      const gtin = validGtin(match[1]);
      if (gtin) found.push(gtin);
    }
  }
  return [...new Set(found)];
}

function lineInternalCodes(line) {
  const found = [];
  const pattern = /\bCod(?:igo)?\.?\s*(?:(?:de\s*)?Interno|Int\.?)\s*[:#]?\s*([0-9]{1,8})\b/gi;
  for (const match of line.matchAll(pattern)) found.push(match[1]);
  return [...new Set(found)];
}

function productLabel(line) {
  const clean = String(line ?? '').replace(/\s+/g, ' ').trim();
  if (!clean || /\b(?:EAN|GTIN|COD(?:IGO)?\.?\s*(?:DE\s*)?(?:INTERNO|INT)|PRECIO|VIGENCIA|DESCUENTO)\b/i.test(clean)) return false;
  return /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{3}/.test(clean) && clean.length >= 8;
}

/**
 * Parses both markdown fixtures and the plain, line-oriented text produced by
 * pdftotext -layout/-raw. A code is associated only with a valid GTIN in the
 * same line or within two neighbouring lines, and only when the nearest code
 * is unambiguous. No retailer internal code is ever treated as a GTIN.
 */
export function parseMaxiconsumoOfficialPdfEanEvidence({
  text, sourceUrl, publishedAt = null,
} = {}) {
  const verifiedSourceUrl = validateOfficialPdfUrl(sourceUrl);
  const lines = String(text ?? '').replace(/\r/g, '').split('\n').map((line) => line.trim()).filter(Boolean);
  const markdownBlocks = [];
  let block = null;
  for (const line of lines) {
    if (/^#{1,4}\s+/.test(line)) {
      if (block) markdownBlocks.push(block);
      block = { heading: line.replace(/^#{1,4}\s+/, '').trim(), lines: [] };
    } else if (block) block.lines.push(line);
  }
  if (block) markdownBlocks.push(block);

  const candidates = [];
  if (markdownBlocks.length) {
    for (const item of markdownBlocks) {
      const blockLines = [item.heading, ...item.lines];
      const eans = [...new Set(blockLines.flatMap(lineEans))];
      const codes = [...new Set(blockLines.flatMap(lineInternalCodes))];
      if (eans.length === 1 && codes.length === 1) {
        candidates.push({ internalCode: codes[0], ean: eans[0], productHeading: item.heading });
      } else if (eans.length && codes.length) {
        for (const code of codes) candidates.push({ internalCode: code, ean: null, productHeading: item.heading, ambiguous: true });
      }
    }
  } else {
    const parsedLines = lines.map((line, index) => ({
      index, line, eans: lineEans(line), codes: lineInternalCodes(line),
    }));
    for (const entry of parsedLines.filter((item) => item.eans.length)) {
      const nearby = parsedLines.filter((item) => Math.abs(item.index - entry.index) <= 2);
      const codeDistances = new Map();
      for (const item of nearby) for (const code of item.codes) {
        const lower = Math.min(item.index, entry.index);
        const upper = Math.max(item.index, entry.index);
        const crossesProductBoundary = parsedLines.some((candidate) =>
          candidate.index > lower && candidate.index < upper && productLabel(candidate.line));
        if (crossesProductBoundary) continue;
        const distance = Math.abs(item.index - entry.index);
        codeDistances.set(code, Math.min(codeDistances.get(code) ?? Infinity, distance));
      }
      const closestDistance = Math.min(...codeDistances.values());
      const closestCodes = [...codeDistances.entries()]
        .filter(([, distance]) => distance === closestDistance).map(([code]) => code);
      const nameLines = nearby.filter((item) => productLabel(item.line))
        .sort((a, b) => Math.abs(a.index - entry.index) - Math.abs(b.index - entry.index));
      const heading = nameLines[0]?.line ?? null;
      for (const ean of entry.eans) {
        if (closestCodes.length === 1) {
          candidates.push({ internalCode: closestCodes[0], ean, productHeading: heading });
        } else if (closestCodes.length > 1) {
          for (const code of closestCodes) candidates.push({ internalCode: code, ean: null, productHeading: heading, ambiguous: true });
        }
      }
    }
  }

  const byCode = new Map();
  for (const candidate of candidates) {
    const list = byCode.get(candidate.internalCode) ?? [];
    list.push(candidate);
    byCode.set(candidate.internalCode, list);
  }
  const mappings = [...byCode.entries()].map(([internalCode, entries]) => {
    const eans = [...new Set(entries.map((entry) => entry.ean).filter(Boolean))];
    const names = [...new Set(entries.map((entry) => normalizeText(entry.productHeading)).filter(Boolean))];
    const unique = eans.length === 1 && entries.every((entry) => entry.ean === eans[0] && !entry.ambiguous);
    return {
      internalCode,
      ean: unique ? eans[0] : null,
      evidence: entries.map((entry) => ({
        retailer: 'Maxiconsumo', internalCode, ean: entry.ean,
        productHeading: entry.productHeading, sourceUrl: verifiedSourceUrl, publishedAt,
        evidenceStatus: entry.ambiguous ? 'ambiguous_neighbouring_codes' : unique ? 'official_pdf_candidate' : 'ambiguous_ean_in_block',
        calculatorEligible: false,
        reviewReasons: [
          'El código interno del comercio no es un EAN.',
          'La coincidencia debe verificarse contra la ficha pública actual y la presentación exacta antes de comparar.',
          'La evidencia de PDF no confirma disponibilidad ni precio vigente.',
        ],
      })),
      evidenceStatus: unique && names.length === 1 ? 'unique_candidate_requires_live_product_match' : 'ambiguous_code_mapping',
      calculatorEligible: false,
    };
  });

  return {
    retailer: 'Maxiconsumo', sourceUrl: verifiedSourceUrl, publishedAt, mappings,
    summary: {
      productBlocks: markdownBlocks.length || candidates.length,
      codeMappings: mappings.length,
      uniqueEanCandidates: mappings.filter((item) => item.ean).length,
      ambiguousMappings: mappings.filter((item) => !item.ean).length,
    },
    complete: false, promotionsEnabled: false, calculatorEligible: false,
    note: 'Candidatos documentales únicamente. No activar ni comparar hasta confirmar SKU, nombre, marca, contenido neto y presentación contra la ficha actual.',
  };
}

export function matchMaxiconsumoEanEvidenceToLiveProduct({ liveSku, liveName, evidenceMapping } = {}) {
  const sku = String(liveSku ?? '').trim();
  const name = normalizeText(liveName);
  if (!sku || !name || !evidenceMapping || evidenceMapping.internalCode !== sku || !evidenceMapping.ean) {
    return { matched: false, ean: null, calculatorEligible: false, reason: 'No existe una coincidencia única de código interno y producto.' };
  }
  const evidenceNames = (evidenceMapping.evidence ?? [])
    .map((item) => normalizeText(item.productHeading)).filter(Boolean);
  if (evidenceNames.length === 0 || !evidenceNames.every((item) => item === name)) {
    return { matched: false, ean: null, calculatorEligible: false, reason: 'El nombre normalizado de la ficha actual no coincide exactamente con el bloque documental.' };
  }
  return {
    matched: true, ean: evidenceMapping.ean, calculatorEligible: false,
    evidenceStatus: 'matched_official_document_but_requires_secondary_confirmation',
    reason: 'Coincidencia documental exacta; requiere segunda fuente oficial o validación de fabricante antes de habilitar comparación.',
  };
}
