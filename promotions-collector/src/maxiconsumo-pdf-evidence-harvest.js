import { writeFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const MAX_OCR_PAGES = Math.max(1, Math.min(40, Number(process.env.MAXICONSUMO_OCR_MAX_PAGES ?? 24)));

async function readOfficialPdf(source) {
  const url = new URL(source.url);
  if (url.protocol !== 'https:' || url.hostname !== 'www.maxiconsumo.com' ||
      !url.pathname.startsWith('/media/pdf_files/')) {
    throw new Error('Fuente PDF fuera de la lista oficial permitida.');
  }

  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          accept: 'application/pdf',
          'user-agent': 'ComparadorCatalogEvidence/1.0 (read-only; contact: project repository)',
          'cache-control': 'no-cache',
        },
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok) throw new Error(`PDF HTTP ${response.status}: ${source.url}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length < 8 || bytes.length > MAX_BYTES ||
          new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') {
        throw new Error('Respuesta no PDF o tamaño fuera del límite permitido.');
      }
      return bytes;
    } catch (error) {
      lastError = error;
      if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
    }
  }
  throw new Error(`No se pudo descargar tras 4 intentos: ${lastError?.message ?? lastError}`);
}

function run(command, args, timeout = 60000) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new Error(result.error?.message ?? result.stderr ?? `${command} terminó con código ${result.status}`);
  }
  return result.stdout ?? '';
}

const dir = await mkdtemp(join(tmpdir(), 'maxiconsumo-pdf-'));
try {
  const documents = [];
  for (let sourceIndex = 0; sourceIndex < SOURCES.length; sourceIndex += 1) {
    const source = SOURCES[sourceIndex];
    try {
      const bytes = await readOfficialPdf(source);
      const pdfPath = join(dir, `source-${sourceIndex}.pdf`);
      const textPath = join(dir, `source-${sourceIndex}.txt`);
      await writeFile(pdfPath, bytes);

      run('pdftotext', ['-layout', pdfPath, textPath], 60000);
      const extractedText = await readFile(textPath, 'utf8');
      const pageInfo = run('pdfinfo', [pdfPath], 30000);
      const pageCount = Number(pageInfo.match(/^Pages:\s+(\d+)/m)?.[1] ?? 0);
      if (!pageCount) throw new Error('pdfinfo no pudo determinar la cantidad de páginas.');

      // Render one page at a time: avoids the timeout and memory spike from converting an entire brochure.
      const pagesToRead = Math.min(pageCount, MAX_OCR_PAGES);
      const ocrPages = [];
      for (let page = 1; page <= pagesToRead; page += 1) {
        const imagePrefix = join(dir, `source-${sourceIndex}-page-${page}`);
        try {
          run('pdftoppm', [
            '-f', String(page), '-l', String(page), '-singlefile',
            '-r', '180', '-png', pdfPath, imagePrefix,
          ], 45000);
          const imagePath = `${imagePrefix}.png`;
          const ocrText = run('tesseract', [
            imagePath, 'stdout', '-l', 'spa+eng', '--psm', '11',
          ], 45000);
          ocrPages.push({ page, text: ocrText });
        } catch (error) {
          ocrPages.push({ page, error: String(error?.message ?? error) });
        }
      }

      const ocrText = ocrPages.filter((page) => page.text).map((page) => page.text).join('\n');
      const combinedText = [extractedText, ocrText].filter(Boolean).join('\n');
      const parsed = parseMaxiconsumoOfficialPdfEanEvidence({
        text: combinedText,
        sourceUrl: source.url,
        publishedAt: source.publishedAt,
      });
      const ocrCandidateLines = ocrPages.flatMap((page) =>
        (page.text ?? '').split(/\r?\n/)
          .map((line) => ({ page: page.page, line: line.trim() }))
          .filter(({ line }) => /\d{8,14}|EAN|GTIN|COD(?:IGO)?\s*(?:DE\s*)?BARRAS/i.test(line))
      ).slice(0, 200);

      documents.push({
        label: source.label,
        sourceUrl: source.url,
        publishedAt: source.publishedAt,
        extractedCharacters: extractedText.length,
        pdfPages: pageCount,
        ocr: {
          pagesRequested: pagesToRead,
          pagesRenderedAndRead: ocrPages.filter((page) => page.text).length,
          pagesFailed: ocrPages.filter((page) => page.error).map(({ page, error }) => ({ page, error })),
          pagesSkippedByLimit: Math.max(0, pageCount - pagesToRead),
          candidateLines: ocrCandidateLines,
        },
        extractionDiagnostics: {
          lines: extractedText.split(/\r?\n/).length,
          linesWithBarcodeTerms: extractedText.split(/\r?\n/).map((line, index) => ({ index, line: line.trim() }))
            .filter(({ line }) => /\b(EAN|GTIN|COD\.?\s*(?:BARRAS|INTERNO)|CODIGO\s*(?:DE\s*)?(?:BARRAS|INTERNO))\b/i.test(line))
            .slice(0, 120),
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
