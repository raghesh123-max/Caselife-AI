import crypto from 'crypto';
import type { DocumentPage, IngestionJob } from './types.js';
import { readStore, readUploadedFile, writeStore } from './store.js';
import { chunkPagesIntoEvidence, classifyDocument, cleanPageText, extractDocumentDate, parseUploadedBuffer } from './parser.js';
import { extractScanWithGeminiVision, generateEmbedding, transcribeAudioWithGemini } from './gemini.js';
import { getEnvConfig } from './config.js';

let workerTimer: NodeJS.Timeout | null = null;
let isProcessing = false;

export function enqueueIngestionJob(caseId: string, documentId: string, jobType: IngestionJob['jobType'] = 'ingest'): IngestionJob {
  const state = readStore();
  const now = new Date().toISOString();
  const job: IngestionJob = {
    id: `job_${crypto.randomUUID().slice(0, 10)}`,
    caseId,
    documentId,
    jobType,
    status: 'queued',
    attempts: 0,
    maxAttempts: 3,
    cursorOffset: 0,
    batchSize: 3, // Bounded batch per tick
    totalItems: 1,
    processedItems: 0,
    nextRunAt: now,
    createdAt: now,
    updatedAt: now,
  };
  state.jobs.push(job);
  writeStore(state);
  triggerJobWorkerSoon();
  return job;
}

export function triggerJobWorkerSoon(): void {
  if (workerTimer) return;
  workerTimer = setTimeout(() => {
    workerTimer = null;
    void processNextJobBatch();
  }, 150);
}

/**
 * Persistent, resumable ingestion processor with bounded batches (3 pages/chunks per tick) and retry backoff.
 * Marks document `ready` ONLY after extraction, cleaning, chunking, and indexing finish.
 */
export async function processNextJobBatch(): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;
  try {
    const state = readStore();
    const nowMs = Date.now();
    const job = state.jobs.find(
      (j) => (j.status === 'queued' || j.status === 'running') && new Date(j.nextRunAt).getTime() <= nowMs
    );
    if (!job) return;

    const doc = state.documents.find((d) => d.id === job.documentId);
    if (!doc || doc.isDisabled) {
      job.status = 'cancelled';
      job.updatedAt = new Date().toISOString();
      writeStore(state);
      return;
    }

    job.status = 'running';
    job.updatedAt = new Date().toISOString();

    try {
      const hasGemini = getEnvConfig().hasGemini;
      const existingPages = state.pages.filter((p) => p.documentId === doc.id && p.versionNumber === doc.currentVersion);

      // Phase 1: Extract & clean raw pages if not yet extracted (or reprocessing)
      if (existingPages.length === 0) {
        doc.status = 'extracting';
        doc.progressPct = 20;
        writeStore(state);

        let rawPages: Array<{ pageNumber: number; rawText: string; ocrSource: 'native' | 'gemini_vision' | 'transcript'; hasPreciseCoords: boolean }> = [];

        if (doc.storageFilename) {
          const buf = readUploadedFile(doc.storageFilename);
          if (buf) {
            const isImage = doc.mimeType.startsWith('image/');
            const isAudio = doc.mimeType.startsWith('audio/') || doc.mimeType.startsWith('video/');

            if (isImage && hasGemini) {
              try {
                const vision = await extractScanWithGeminiVision(buf.toString('base64'), doc.mimeType);
                if (vision) {
                  rawPages = [
                    {
                      pageNumber: 1,
                      rawText: vision.rawText,
                      ocrSource: 'gemini_vision',
                      hasPreciseCoords: false,
                    },
                  ];
                }
              } catch {
                // fallback to native note
              }
            } else if (isAudio && hasGemini) {
              try {
                const segs = await transcribeAudioWithGemini(buf.toString('base64'), doc.mimeType);
                if (segs && segs.length > 0) {
                  rawPages = [
                    {
                      pageNumber: 1,
                      rawText: segs.map((s) => `[${s.timestamp}] ${s.text}`).join('\n\n'),
                      ocrSource: 'transcript',
                      hasPreciseCoords: false,
                    },
                  ];
                }
              } catch {
                // fallback to native note
              }
            }

            if (rawPages.length === 0) {
              const parsed = await parseUploadedBuffer({
                buffer: buf,
                filename: doc.originalFilename,
                mimeType: doc.mimeType,
              });
              rawPages = parsed;
            }
          }
        }

        if (rawPages.length === 0) {
          rawPages = [
            {
              pageNumber: 1,
              rawText: doc.title,
              ocrSource: 'native',
              hasPreciseCoords: false,
            },
          ];
        }

        doc.status = 'cleaning';
        doc.progressPct = 50;
        const uncertaintyNotes: string[] = [];
        const newPages: DocumentPage[] = rawPages.map((p) => {
          const cleaned = cleanPageText(p.rawText);
          cleaned.uncertaintyFlags.forEach((f) => uncertaintyNotes.push(`${f.term}: ${f.reason}`));
          return {
            id: `pg_${crypto.randomUUID().slice(0, 12)}`,
            documentId: doc.id,
            caseId: doc.caseId,
            versionNumber: doc.currentVersion,
            pageNumber: p.pageNumber,
            rawText: p.rawText,
            cleanedText: cleaned.cleanedText,
            ocrSource: p.ocrSource,
            qualityScore: cleaned.qualityScore,
            hasPreciseCoords: p.hasPreciseCoords,
            boundingBoxes: [],
            uncertaintyFlags: cleaned.uncertaintyFlags,
            suppressedNoise: cleaned.suppressedNoise,
          };
        });

        state.pages.push(...newPages);
        const fullText = newPages.map((p) => p.cleanedText).join('\n\n');
        doc.pageCount = newPages.length;
        doc.docKind = classifyDocument(doc.title, fullText, doc.originalFilename);
        doc.documentDate = doc.documentDate || extractDocumentDate(fullText);
        doc.hasUncertaintyFlags = uncertaintyNotes.length > 0;
        doc.uncertaintyNotes = uncertaintyNotes;

        // Replace chunks for this document version
        state.chunks = state.chunks.filter((c) => !(c.documentId === doc.id && c.versionNumber === doc.currentVersion));
        const newChunks = chunkPagesIntoEvidence(
          doc.id,
          doc.caseId,
          doc.currentVersion,
          doc.docKind,
          doc.jurisdiction,
          doc.documentDate,
          newPages
        );
        state.chunks.push(...newChunks);
        job.totalItems = Math.max(1, newChunks.length);
        job.cursorOffset = 0;
        job.processedItems = 0;
        doc.status = 'indexing';
        doc.progressPct = 70;
        doc.updatedAt = new Date().toISOString();
        writeStore(state);
        triggerJobWorkerSoon();
        return;
      }

      // Phase 2: Bounded batch embedding/indexing (3 chunks per tick)
      const docChunks = state.chunks.filter((c) => c.documentId === doc.id && c.versionNumber === doc.currentVersion);
      if (docChunks.length === 0) {
        const rebuilt = chunkPagesIntoEvidence(
          doc.id,
          doc.caseId,
          doc.currentVersion,
          doc.docKind,
          doc.jurisdiction,
          doc.documentDate,
          existingPages
        );
        state.chunks.push(...rebuilt);
        job.totalItems = Math.max(1, rebuilt.length);
        writeStore(state);
        triggerJobWorkerSoon();
        return;
      }

      const batch = docChunks.slice(job.cursorOffset, job.cursorOffset + job.batchSize);
      if (hasGemini && batch.length > 0) {
        for (const chk of batch) {
          if (!chk.embedding) {
            const vec = await generateEmbedding(chk.content);
            if (vec) chk.embedding = vec;
          }
        }
      }

      job.cursorOffset += batch.length;
      job.processedItems = Math.min(job.totalItems, job.cursorOffset);
      job.updatedAt = new Date().toISOString();

      if (job.cursorOffset >= docChunks.length) {
        job.status = 'completed';
        doc.status = 'ready';
        doc.progressPct = 100;
        doc.lastError = undefined;
        doc.updatedAt = new Date().toISOString();
        writeStore(state);
      } else {
        doc.status = 'indexing';
        doc.progressPct = Math.min(96, Math.round(70 + (job.cursorOffset / Math.max(1, docChunks.length)) * 26));
        doc.updatedAt = new Date().toISOString();
        writeStore(state);
        triggerJobWorkerSoon();
      }
    } catch (err) {
      job.attempts += 1;
      const msg = err instanceof Error ? err.message : 'Indexing failed';
      job.lastError = msg;
      doc.lastError = msg;
      if (job.attempts >= job.maxAttempts) {
        job.status = 'failed';
        doc.status = 'failed';
      } else {
        job.status = 'queued';
        // Exponential backoff
        job.nextRunAt = new Date(Date.now() + Math.pow(2, job.attempts) * 2000).toISOString();
        triggerJobWorkerSoon();
      }
      job.updatedAt = new Date().toISOString();
      doc.updatedAt = new Date().toISOString();
      writeStore(state);
    }
  } finally {
    isProcessing = false;
  }
}

export function resumePendingJobsOnBoot(): void {
  const state = readStore();
  if (state.jobs.some((j) => j.status === 'queued' || j.status === 'running')) {
    triggerJobWorkerSoon();
  }
}
