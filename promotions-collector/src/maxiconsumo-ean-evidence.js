const OFFICIAL_HOST = 'www.maxiconsumo.com';

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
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

/**
 * Reads text already extracted from an official Maxiconsumo PDF.
 * It only creates a SKU/internal-code -> GTIN candidate when both fields
 * occur in the same product block. It never treats the retailer's internal
 * code as an EAN and never enables price calculation by itself.
 */
export function parseMaxiconsumoOfficialPdfEanEvidence({
  text,
  sourceUrl,
  publishedAt = null,
} = {}) {
  const verifiedSourceUrl = validateOfficialPdfUrl(sourceUrl);
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const blocks = [];
  let current = null;

  const flush = () => {
    if (current && current.lines.length) blocks.push(current);
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^#{1,4}\s+/.test(line)) {
      flush();
      current = { heading: line.replace(/^#{1,4}\s+/, '').trim(), lines: [] };
      continue;
    }
    if (!current && line) current = { heading: null, lines: [] };
    if (current) current.lines.push(line);
  }
  flush();

  const candidates = [];
  for (const block of blocks) {
    const blockText = [block.heading, ...block.lines].filter(Boolean).join('\n');
    const eans = [...blockText.matchAll(/\bEAN\s*:\s*([0-9][0-9 .-]{6,20})/gi)]
      .map((match) => validGtin(match[1]))
      .filter(Boolean);
    const internalCodes = [
      ...blockText.matchAll(/\bCod(?:igo)?\.?\s*(?:Interno)?\s*:\s*([0-9][0-9 -]*(?:\s*[-,]\s*[0-9]+)*)/gi),
    ].flatMap((match) => match[1].split(/[-,]/).map((value) => value.trim()).filter((value) => /^\d{1,8}$/.test(value)));

    if (eans.length === 0 || internalCodes.length === 0) continue;
    const uniqueEans = [...new Set(eans)];
    const uniqueCodes = [...new Set(internalCodes)];
    for (const code of uniqueCodes) {
      candidates.push({
        retailer: 'Maxiconsumo',
        internalCode: code,
        ean: uniqueEans.length === 1 ? uniqueEans[0] : null,
        productHeading: block.heading,
        sourceUrl: verifiedSourceUrl,
        publishedAt,
        evidenceStatus: uniqueEans.length === 1 ? 'official_pdf_candidate' : 'ambiguous_ean_in_block',
        calculatorEligible: false,
        reviewReasons: [
          ...(uniqueEans.length === 1 ? [] : ['El bloque contiene más de un EAN y no permite asociarlos inequívocamente al código interno.']),
          'El código interno del comercio no es un EAN.',
          'La coincidencia debe verificarse contra la ficha pública actual y la presentación exacta antes de comparar.',
          'La evidencia de PDF no confirma disponibilidad ni precio vigente.',
        ],
      });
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
    return {
      internalCode,
      ean: eans.length === 1 && entries.every((entry) => entry.ean === eans[0]) ? eans[0] : null,
      evidence: entries,
      evidenceStatus: eans.length === 1 && entries.every((entry) => entry.ean === eans[0])
        ? 'unique_candidate_requires_live_product_match'
        : 'ambiguous_code_mapping',
      calculatorEligible: false,
    };
  });

  return {
    retailer: 'Maxiconsumo',
    sourceUrl: verifiedSourceUrl,
    publishedAt,
    mappings,
    summary: {
      productBlocks: blocks.length,
      codeMappings: mappings.length,
      uniqueEanCandidates: mappings.filter((item) => item.ean).length,
      ambiguousMappings: mappings.filter((item) => !item.ean).length,
    },
    complete: false,
    promotionsEnabled: false,
    calculatorEligible: false,
    note: 'Candidatos documentales únicamente. No activar ni comparar hasta confirmar SKU, nombre, marca, contenido neto y presentación contra la ficha actual.',
  };
}

export function matchMaxiconsumoEanEvidenceToLiveProduct({
  liveSku,
  liveName,
  evidenceMapping,
} = {}) {
  const sku = String(liveSku ?? '').trim();
  const name = normalizeText(liveName);
  if (!sku || !name || !evidenceMapping || evidenceMapping.internalCode !== sku || !evidenceMapping.ean) {
    return { matched: false, ean: null, calculatorEligible: false, reason: 'No existe una coincidencia única de código interno y producto.' };
  }
  const evidenceNames = (evidenceMapping.evidence ?? [])
    .map((item) => normalizeText(item.productHeading))
    .filter(Boolean);
  if (evidenceNames.length === 0 || !evidenceNames.every((item) => item === name)) {
    return { matched: false, ean: null, calculatorEligible: false, reason: 'El nombre normalizado de la ficha actual no coincide exactamente con el bloque documental.' };
  }
  return {
    matched: true,
    ean: evidenceMapping.ean,
    calculatorEligible: false,
    evidenceStatus: 'matched_official_document_but_requires_secondary_confirmation',
    reason: 'Coincidencia documental exacta; requiere segunda fuente oficial o validación de fabricante antes de habilitar comparación.',
  };
}
