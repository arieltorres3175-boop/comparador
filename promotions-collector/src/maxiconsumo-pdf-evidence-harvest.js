import { writeFile } from 'node:fs/promises';
import { mkdtemp, readFile, rm, writeFile as writeTemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { parseMaxiconsumoOfficialPdfEanEvidence } from './maxiconsumo-ean-evidence.js';

const SOURCES = [
  {
    url: 'https://www.maxiconsumo.com/media/pdf_files/r/e/revista_n_1026_23-11-2026_zona_1_1_.pdf',
    publishedAt: '2026-11-23',
    label: 'folleto oficial reciente',
  },
  {
    url: 'https://www.maxiconsumo.com/media/pdf_files/r/e/revista_n_977_15-12-2025_final_6.pdf',
    publishedAt: '2025-12-15',
    label: 'folleto oficial histórico',
  },
];
const MAX_BYTES = 20 * 1024 * 1024;

async function readOfficialPdf(source) {
  const url = new URL(source.url);
  if (url.protocol !== 'https:' || url.hostname !== 'www.maxiconsumo.com' ||
      !url.pathname.startsWith('/media/pdf_files/')) {
    throw new Error('Fuente PDF fuera de la lista oficial permitida.');
  }
  const response = await fetch(url, { headers: { accept: 'application/pdf' }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`PDF HTTP ${response.status}: ${source.url}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 8 || bytes.length > MAX_BYTES ||
      new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') {
    throw new Error('Respuesta no PDF o tamaño fuera del límite permitido.');
  }
  return bytes;
}

const dir = await mkdtemp(join(tmpdir(), 'maxiconsumo-pdf-'));
try {
  const documents = [];
  for (const source of SOURCES) {
    try {
      const bytes = await readOfficialPdf(source);
      const pdfPath = join(dir, `source-${documents.length}.pdf`);
      const textPath = join(dir, `source-${documents.length}.txt`);
      await writeTemp(pdfPath, bytes);
      const extraction = spawnSync('pdftotext', ['-layout', pdfPath, textPath], { encoding: 'utf8', timeout: 30000 });
      if (extraction.error || extraction.status !== 0) {
        throw new Error(extraction.error?.message ?? extraction.stderr ?? 'pdftotext falló');
      }
      const extractedText = await readFile(textPath, 'utf8');

      // OCR each rendered page as some brochures contain product identifiers only as images.
      const imagePrefix = join(dir, `source-${documents.length}-page`);
      const render = spawnSync('pdftoppm', ['-r', '200', '-png', pdfPath, imagePrefix], {
        encoding: 'utf8', timeout: 120000,
      });
      if (render.error || render.status !== 0) {
        throw new Error(render.error?.message ?? render.stderr ?? 'pdftoppm falló');
      }
      const pageImages = (await readdir(dir))
        .filter((name) => name.startsWith(`source-${documents.length}-page-`) && name.endsWith('.png'))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const ocrPages = [];
      for (const imageName of pageImages) {
        const ocr = spawnSync('tesseract', [join(dir, imageName), 'stdout', '-l', 'spa+eng', '--psm', '6'], {
          encoding: 'utf8', timeout: 45000, maxBuffer: 8 * 1024 * 1024,
        });
        if (ocr.error || ocr.status !== 0) {
          ocrPages.push({ page: imageName, error: ocr.error?.message ?? ocr.stderr ?? 'tesseract falló' });
          continue;
        }
        ocrPages.push({ page: imageName, text: ocr.stdout });
      }
      const ocrText = ocrPages.filter((page) => page.text).map((page) => page.text).join('\\n');
      const combinedText = [extractedText, ocrText].filter(Boolean).join('\\n');
      const parsed = parseMaxiconsumoOfficialPdfEanEvidence({
        text: combinedText,
        sourceUrl: source.url,
        publishedAt: source.publishedAt,
      });
      documents.push({
        label: source.label,
        sourceUrl: source.url,
        publishedAt: source.publishedAt,
        extractedCharacters: extractedText.length,
        ocr: { pagesRendered: pageImages.length, pagesRead: ocrPages.filter((page) => page.text).length, pagesFailed: ocrPages.filter((page) => page.error).length },
        extractionDiagnostics: {
          lines: extractedText.split(/\r?\n/).length,
          linesWithBarcodeTerms: extractedText.split(/\r?\n/).map((line, index) => ({ index, line: line.trim() }))
            .filter(({ line }) => /\b(EAN|GTIN|COD\.?\s*(?:BARRAS|INTERNO)|CODIGO\s*(?:DE\s*)?(?:BARRAS|INTERNO))\b/i.test(line))
            .slice(0, 120),
          sampleProductLikeLines: extractedText.split(/\r?\n/).map((line, index) => ({ index, line: line.trim() }))
            .filter(({ line }) => /\b(SENSODYNE|LECHE|EAN|COD\.?\s*INTERNO)\b/i.test(line))
            .slice(0, 160),
        },
        ...parsed,
      });
    } catch (error) {
      documents.push({
        label: source.label,
        sourceUrl: source.url,
        publishedAt: source.publishedAt,
        error: String(error?.message ?? error),
        mappings: [],
        calculatorEligible: false,
      });
    }
  }

  const allMappings = documents.flatMap((document) => document.mappings ?? []);
  const byCode = new Map();
  for (const item of allMappings) {
    const list = byCode.get(item.internalCode) ?? [];
    list.push(item);
    byCode.set(item.internalCode, list);
  }
  const crossDocumentConflicts = [...byCode.entries()]
    .filter(([, items]) => new Set(items.map((item) => item.ean).filter(Boolean)).size > 1)
    .map(([internalCode, items]) => ({
      internalCode,
      eans: [...new Set(items.map((item) => item.ean).filter(Boolean))],
      status: 'conflicting_historical_evidence',
    }));

  const report = {
    generatedAt: new Date().toISOString(),
    retailer: 'Maxiconsumo',
    mode: 'official_pdf_evidence_read_only',
    documents,
    crossDocumentConflicts,
    summary: {
      documentsRead: documents.filter((item) => !item.error).length,
      documentsFailed: documents.filter((item) => item.error).length,
      candidateMappings: allMappings.length,
      uniqueEanCandidates: allMappings.filter((item) => item.ean).length,
      ambiguousOrConflicting: allMappings.filter((item) => !item.ean).length + crossDocumentConflicts.length,
    },
    safety: {
      complete: false,
      promotionsEnabled: false,
      calculatorEligible: false,
      pricesActivated: false,
      writesToRetailer: false,
      note: 'La evidencia documental histórica no valida SKU, presentación ni vigencia del producto actual. Ningún candidato se habilita para comparación.',
    },
  };
  await writeFile('maxiconsumo-ean-pdf-evidence.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report.summary, null, 2));
  console.log('Reporte: maxiconsumo-ean-pdf-evidence.json');
  if (report.summary.documentsRead === 0) {
    throw new Error('No se pudo leer ningún folleto oficial de Maxiconsumo.');
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
