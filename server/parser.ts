import path from 'path';
import mammoth from 'mammoth';
import ExcelJS from 'exceljs';
import type { DocKind, DocumentChunk, DocumentPage, UncertaintyFlag } from './types.js';
import { sha256 } from './security.js';

const NOISE_PATTERNS = [
  /^\s*CONFIDENTIAL(?:\s+WATERMARK)?\s*$/i,
  /^\s*DRAFT\s*[-—]?\s*NOT\s*FOR\s*DISTRIBUTION\s*$/i,
  /^\s*Page\s+\d+\s+of\s+\d+\s*$/i,
  /^\s*Scanned\s+by\s+.*$/i,
  /^\s*INTERNAL\s+COPY\s*$/i,
  /^\s*\[?\s*STAMP\s*:.*?\]?\s*$/i,
  /^\s*_{4,}\s*$/,
  /^\s*={4,}\s*$/,
];

export function classifyDocument(title: string, text: string, filename = ''): DocKind {
  const hay = `${title} ${filename} ${text.slice(0, 1500)}`.toLowerCase();
  if (/\.(mp3|wav|m4a|webm|mp4)$/i.test(filename) || /\[\d{2}:\d{2}(?::\d{2})?\]/.test(text)) return 'media';
  if (/\.(xlsx|xls|csv)$/i.test(filename)) return 'spreadsheet';
  if (/invoice|tax invoice|gstin|freight bill|bill no/i.test(hay)) return 'invoice';
  if (/indian contract act|act,\s*\d{4}|section\s+\d+|gazette|legislation|rules,\s*\d{4}|code of civil procedure|bns|bnss/i.test(hay) && /shall|provided that|explanation|enacted/i.test(hay)) return 'legislation';
  if (/supreme court|high court|hon'ble|coram|judgment|petitioner|respondent\s+v\.|scc|air\s+\d{4}/i.test(hay)) return 'judgment';
  if (/agreement|addendum|memorandum of understanding|mou|lease deed|service level|indemnity|clauses?/i.test(hay) && /party|parties|obligations?|termination/i.test(hay)) return 'agreement';
  if (/legal notice|reply|email|dear sir|without prejudice|advocate for/i.test(hay)) return 'correspondence';
  return 'case_record';
}

export function cleanPageText(rawText: string): {
  cleanedText: string;
  suppressedNoise: string[];
  uncertaintyFlags: UncertaintyFlag[];
  qualityScore: number;
} {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const seenCounts = new Map<string, number>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length >= 6 && trimmed.length <= 80) {
      seenCounts.set(trimmed, (seenCounts.get(trimmed) || 0) + 1);
    }
  }

  const suppressedNoise: string[] = [];
  const cleanedLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      cleanedLines.push('');
      continue;
    }
    const isNoise = NOISE_PATTERNS.some((p) => p.test(trimmed));
    const isRepeatedHeader = (seenCounts.get(trimmed) || 0) >= 3 && !trimmed.includes('Clause') && !trimmed.includes('Section');
    const isFragmentNoise = /^[|\\/*~`^]{2,}$/.test(trimmed) || /^[^\p{L}\p{N}]{5,}$/u.test(trimmed);

    if (isNoise || isRepeatedHeader || isFragmentNoise) {
      if (!suppressedNoise.includes(trimmed)) {
        suppressedNoise.push(trimmed);
      }
      continue;
    }
    cleanedLines.push(line.replace(/\s{3,}/g, ' ').trimEnd());
  }

  const cleanedText = cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const uncertaintyFlags: UncertaintyFlag[] = [];

  // Flag unclear amounts, broken tokens, or missing price references
  const ambiguousAmountMatches = cleanedText.match(/(?:₹|Rs\.?|INR)\s*[\d,?xX*]+\s*(?:lakhs?|crores?)?/g) || [];
  for (const m of ambiguousAmountMatches) {
    if (/[?*xX]/.test(m)) {
      uncertaintyFlags.push({
        term: m.trim(),
        reason: 'Unclear scanned digit in monetary amount — verify against original before relying on it.',
      });
    }
  }
  if (/\[?\s*unsigned\s*\]?|signature\s+not\s+found|smudged\s+signature|blank\s+signature|\[uncertain[^\]]*\]/i.test(rawText)) {
    uncertaintyFlags.push({
      term: 'Signature / Execution status',
      reason: 'Document appears unsigned or signature is unreadable — do not infer execution.',
    });
  }
  if (/annex\s+[a-z0-9]+.*?(?:missing|not attached|to be finalised|tbd|blank)/i.test(cleanedText)) {
    uncertaintyFlags.push({
      term: 'Missing annex / pricing schedule',
      reason: 'Referenced pricing schedule or annex is missing or unfinalised in this copy.',
    });
  }

  // Quality score heuristic based on noise ratio and garbled characters
  const garbled = (rawText.match(/[?\uFFFD]{2,}|[^\p{L}\p{N}\s.,;:'"()\[\]/\-₹%&@#]/gu) || []).length;
  const noisePenalty = Math.min(0.45, suppressedNoise.length * 0.06);
  const garblePenalty = Math.min(0.4, garbled / Math.max(80, rawText.length) * 4);
  const qualityScore = Math.max(0.25, Number((1 - noisePenalty - garblePenalty).toFixed(3)));

  return { cleanedText, suppressedNoise, uncertaintyFlags, qualityScore };
}

export function extractDocumentDate(text: string): string | undefined {
  const iso = text.match(/\b(20\d{2}|19\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (iso) return iso[0];
  const dmy = text.match(/\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(19\d{2}|20\d{2})\b/i);
  if (dmy) {
    const dt = new Date(`${dmy[1]} ${dmy[2]} ${dmy[3]}`);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }
  return undefined;
}

export function chunkPagesIntoEvidence(
  documentId: string,
  caseId: string,
  versionNumber: number,
  docKind: DocKind,
  jurisdiction: string,
  documentDate: string | undefined,
  pages: DocumentPage[]
): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const text = page.cleanedText || page.rawText || '';
    if (!text.trim()) continue;

    // Split by paragraph / clause / timestamp boundaries while keeping provisos attached
    const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let cursor = 0;

    for (let i = 0; i < paragraphs.length; i++) {
      let block = paragraphs[i];
      // Keep short headings or standalone provisos paired with adjacent context
      if (block.length < 70 && i + 1 < paragraphs.length && !block.startsWith('[')) {
        block = `${block}\n${paragraphs[i + 1]}`;
        i++;
      }
      const startOffset = text.indexOf(block.slice(0, 32), cursor);
      const effectiveStart = startOffset >= 0 ? startOffset : cursor;
      const effectiveEnd = effectiveStart + block.length;
      cursor = effectiveEnd;

      const clauseMatch = block.match(/^(Clause\s+\d+(?:\.\d+)*|Section\s+\d+[A-Z]?|Schedule\s+[A-Z0-9]+|Annex\s+[A-Z0-9]+|Article\s+\d+|Para\s+\d+)/im);
      const tsMatch = block.match(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/);
      const isProvisoOrException = /\b(provided\s+that|proviso|except\s+where|unless|notwithstanding|subject\s+to|save\s+for)\b/i.test(block);
      const hasNegation = /\b(not|never|no\s+obligation|shall\s+not|denied|did\s+not|unsigned|missing|without\s+notice|fails?\s+to)\b/i.test(block);

      const prevPara = i > 0 ? paragraphs[i - 1] : '';
      const nextPara = i + 1 < paragraphs.length ? paragraphs[i + 1] : '';
      const contextWindow = [prevPara.slice(-180), block, nextPara.slice(0, 180)].filter(Boolean).join('\n');

      chunks.push({
        id: `chk_${sha256(`${documentId}_v${versionNumber}_p${page.pageNumber}_${chunkIndex}`).slice(0, 16)}`,
        documentId,
        caseId,
        versionNumber,
        pageNumber: page.pageNumber,
        chunkIndex: chunkIndex++,
        docKind,
        jurisdiction,
        documentDate,
        clauseRef: clauseMatch ? clauseMatch[1] : '',
        isProvisoOrException,
        hasNegation,
        startOffset: effectiveStart,
        endOffset: effectiveEnd,
        mediaTimestamp: tsMatch ? tsMatch[1] : undefined,
        content: block,
        contextWindow,
      });
    }
  }
  return chunks;
}

export async function parseUploadedBuffer(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}): Promise<Array<{ pageNumber: number; rawText: string; ocrSource: 'native' | 'transcript'; hasPreciseCoords: boolean }>> {
  const ext = path.extname(params.filename).toLowerCase();

  if (ext === '.txt' || ext === '.md' || ext === '.markdown' || ext === '.csv') {
    const raw = params.buffer.toString('utf8');
    // Support form-feed page breaks if present
    const splitPages = raw.split(/\f+/).map((s) => s.trim()).filter(Boolean);
    if (splitPages.length === 0) {
      return [{ pageNumber: 1, rawText: raw, ocrSource: 'native', hasPreciseCoords: true }];
    }
    return splitPages.map((p, idx) => ({
      pageNumber: idx + 1,
      rawText: p,
      ocrSource: 'native',
      hasPreciseCoords: true,
    }));
  }

  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer: params.buffer });
    const raw = result.value || '';
    const chunks = raw.match(/[\s\S]{1,3500}(?:\n|$)/g) || [raw];
    return chunks.map((p, idx) => ({
      pageNumber: idx + 1,
      rawText: p.trim(),
      ocrSource: 'native',
      hasPreciseCoords: true,
    }));
  }

  if (ext === '.xlsx' || ext === '.xls') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(params.buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const pages: Array<{ pageNumber: number; rawText: string; ocrSource: 'native'; hasPreciseCoords: boolean }> = [];
    let p = 1;
    wb.eachSheet((sheet) => {
      const lines: string[] = [`Sheet: ${sheet.name}`];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const vals = Array.isArray(row.values) ? row.values.slice(1) : [];
        const line = vals.map((v) => (v === null || v === undefined ? '' : String(v))).join(' | ');
        if (line.trim()) lines.push(line);
      });
      pages.push({ pageNumber: p++, rawText: lines.join('\n'), ocrSource: 'native', hasPreciseCoords: true });
    });
    return pages.length ? pages : [{ pageNumber: 1, rawText: 'Empty workbook', ocrSource: 'native', hasPreciseCoords: true }];
  }

  if (ext === '.pdf') {
    try {
      const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(params.buffer), useSystemFonts: true });
      const doc = await loadingTask.promise;
      const pages: Array<{ pageNumber: number; rawText: string; ocrSource: 'native'; hasPreciseCoords: boolean }> = [];
      for (let i = 1; i <= Math.min(doc.numPages, 60); i++) {
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s{2,}/g, ' ')
          .trim();
        pages.push({
          pageNumber: i,
          rawText: text || '[Scanned page — little or no embedded text detected. Run OCR Vision / Reprocess with Gemini when connected.]',
          ocrSource: 'native',
          hasPreciseCoords: text.length > 40,
        });
      }
      return pages.length ? pages : [{ pageNumber: 1, rawText: '', ocrSource: 'native', hasPreciseCoords: false }];
    } catch {
      return [
        {
          pageNumber: 1,
          rawText: '[PDF text could not be read automatically. Reprocess with Gemini OCR Vision when configured or paste corrected text in Knowledge Base.]',
          ocrSource: 'native',
          hasPreciseCoords: false,
        },
      ];
    }
  }

  // Images and audio/video are handled by the job runner with Gemini Vision / Transcribe
  if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    return [
      {
        pageNumber: 1,
        rawText: '[Image uploaded — ready for Gemini Vision OCR when GEMINI_API_KEY is available, or enter manual transcription via Correction Editor.]',
        ocrSource: 'native',
        hasPreciseCoords: false,
      },
    ];
  }

  return [
    {
      pageNumber: 1,
      rawText: '[Audio/Video uploaded — ready for Gemini timestamped transcription when GEMINI_API_KEY is available, or add transcript notes via Correction Editor.]',
      ocrSource: 'transcript',
      hasPreciseCoords: false,
    },
  ];
}
