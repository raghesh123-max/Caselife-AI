import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, ExternalLink, FileText, X } from 'lucide-react';
import type { DocumentPage, DocumentRecord, VerifiedCitation } from '../types';
import { apiRequest } from '../lib/api';

interface SourceViewerProps {
  open: boolean;
  onClose: () => void;
  citation: VerifiedCitation | null;
  activeDocumentId: string | null;
}

export function SourceViewer({ open, onClose, citation, activeDocumentId }: SourceViewerProps) {
  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [pages, setPages] = useState<DocumentPage[]>([]);
  const [signedUrl, setSignedUrl] = useState<string>('');
  const [activePageNum, setActivePageNum] = useState(1);
  const [viewTab, setViewTab] = useState<'clean' | 'raw' | 'pdf'>('clean');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pdfRenderError, setPdfRenderError] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const targetDocId = citation?.documentId || activeDocumentId;

  useEffect(() => {
    if (!open || !targetDocId) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setPdfRenderError('');

    apiRequest<{ document: DocumentRecord; pages: DocumentPage[]; signedDownloadUrl: string }>(
      `/api/documents/${targetDocId}/preview`
    )
      .then((res) => {
        if (cancelled) return;
        setDoc(res.document);
        setPages(res.pages);
        setSignedUrl(res.signedDownloadUrl);
        setActivePageNum(citation?.pageNumber || 1);
        setViewTab('clean');
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load source preview.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, targetDocId, citation?.id, citation?.pageNumber]);

  // Real PDF.js canvas rendering when the user switches to Original PDF tab
  useEffect(() => {
    if (!open || viewTab !== 'pdf' || !signedUrl || !doc?.mimeType.includes('pdf') || !canvasRef.current) {
      return;
    }
    let cancelled = false;
    setPdfRenderError('');

    (async () => {
      try {
        const pdfjsLib = await import('pdfjs-dist');
        const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
        const loadingTask = pdfjsLib.getDocument({ url: signedUrl });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        const pageNo = Math.min(Math.max(1, activePageNum), pdf.numPages);
        const page = await pdf.getPage(pageNo);
        const viewport = page.getViewport({ scale: 1.25 });
        const canvas = canvasRef.current!;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      } catch {
        if (!cancelled) {
          setPdfRenderError('Original PDF canvas preview is unavailable for this file. Use the Cleaned or Raw OCR tabs below, or download the original copy.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, viewTab, signedUrl, activePageNum, doc?.mimeType]);

  if (!open) return null;

  const currentPage = pages.find((p) => p.pageNumber === activePageNum) || pages[0];

  // Safely render text with highlighted supporting quote (React text nodes only, zero raw HTML injection)
  const renderHighlightedText = (text: string, quote?: string) => {
    if (!quote || quote.length < 6) {
      return <p className="text-[13px] leading-relaxed text-[#243029] whitespace-pre-wrap">{text}</p>;
    }
    const probe = quote.slice(0, Math.min(quote.length, 48)).trim();
    const lowerText = text.toLowerCase();
    const idx = lowerText.indexOf(probe.toLowerCase());
    if (idx < 0) {
      // Fallback: match the first significant sentence chunk
      const words = quote.split(/\s+/).slice(0, 5).join(' ').toLowerCase();
      const fuzzyIdx = words.length > 8 ? lowerText.indexOf(words) : -1;
      if (fuzzyIdx < 0) {
        return <p className="text-[13px] leading-relaxed text-[#243029] whitespace-pre-wrap">{text}</p>;
      }
      const end = Math.min(text.length, fuzzyIdx + quote.length);
      return (
        <p className="text-[13px] leading-relaxed text-[#243029] whitespace-pre-wrap">
          {text.slice(0, fuzzyIdx)}
          <mark className="bg-[#F5EEDB] text-[#132E24] px-1 rounded-sm border border-[#DFC98E]">
            {text.slice(fuzzyIdx, end)}
          </mark>
          {text.slice(end)}
        </p>
      );
    }
    const matchEnd = Math.min(text.length, idx + quote.length);
    return (
      <p className="text-[13px] leading-relaxed text-[#243029] whitespace-pre-wrap">
        {text.slice(0, idx)}
        <mark className="bg-[#F5EEDB] text-[#132E24] px-1 rounded-sm border border-[#DFC98E]">
          {text.slice(idx, matchEnd)}
        </mark>
        {text.slice(matchEnd)}
      </p>
    );
  };

  return (
    <aside
      aria-label="Source evidence viewer"
      className="fixed inset-y-0 right-0 z-40 w-full max-w-[420px] xl:static xl:w-[390px] shrink-0 h-screen bg-[#FAFBF9] border-l border-[#E3E7E2] flex flex-col"
    >
      <div className="h-14 px-4 border-b border-[#E3E7E2] bg-white flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-[#876926] shrink-0" />
          <span className="text-sm font-semibold text-[#132E24] truncate">Source Viewer</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close source viewer"
          className="p-1.5 text-[#55625B] hover:text-[#132E24] hover:bg-[#F2F4F1] rounded-sm"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto caseleaf-scroll p-4 space-y-4">
        {!targetDocId ? (
          <div className="py-12 text-center space-y-2 text-sm text-[#55625B]">
            <p className="font-medium text-[#132E24]">No source selected</p>
            <p className="text-xs leading-relaxed">
              Click any citation badge in a research answer or preview a file from the Knowledge Base to inspect the original page and highlighted quote here.
            </p>
          </div>
        ) : loading ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-5 w-3/4 bg-[#E3E7E2] rounded-sm" />
            <div className="h-4 w-1/2 bg-[#ECEFEB] rounded-sm" />
            <div className="h-40 w-full bg-[#ECEFEB] rounded-sm" />
          </div>
        ) : error ? (
          <div className="p-3 bg-[#FDF2F2] border border-[#EBC7C7] text-xs text-[#8F2424] rounded-md">
            {error}
          </div>
        ) : doc ? (
          <>
            {/* Document header */}
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-[#132E24] leading-snug">{doc.title}</h3>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#55625B]">
                <span>v{doc.currentVersion}</span>
                <span aria-hidden="true">·</span>
                <span className="capitalize">{doc.docKind.replace('_', ' ')}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {doc.pageCount} page{doc.pageCount === 1 ? '' : 's'}
                </span>
                {doc.documentDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{doc.documentDate}</span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                {signedUrl && (
                  <a
                    href={signedUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] hover:underline"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Expiring download link</span>
                  </a>
                )}
                {doc.sourceUrl && (
                  <a
                    href={doc.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#876926] hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Original webpage</span>
                  </a>
                )}
              </div>
            </div>

            {/* Active citation precision box */}
            {citation && citation.documentId === doc.id && (
              <div className="p-3 bg-[#FBF7EC] border border-[#E5D3A3] rounded-md space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-semibold text-[#876926]">
                    Citation [{citation.evidenceLabel}] · p.{citation.pageNumber}
                    {citation.mediaTimestamp ? ` · ${citation.mediaTimestamp}` : ''}
                  </span>
                  <span className="text-[11px] text-[#6E541A]">Verified quote</span>
                </div>
                <blockquote className="text-xs italic text-[#2A3730] leading-relaxed">
                  &ldquo;{citation.quote}&rdquo;
                </blockquote>
                <div className="text-[11px] text-[#6E541A]">{citation.precisionNote}</div>
              </div>
            )}

            {/* Uncertainty warning flags */}
            {currentPage && currentPage.uncertaintyFlags.length > 0 && (
              <div className="p-3 bg-[#FDF6EE] border border-[#E8CAA8] rounded-md space-y-1 text-xs text-[#7D4B16]">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Review flagged uncertainties</span>
                </div>
                {currentPage.uncertaintyFlags.map((f, i) => (
                  <p key={i}>
                    <strong>{f.term}:</strong> {f.reason}
                  </p>
                ))}
              </div>
            )}

            {/* Segmented mode tabs */}
            <div className="flex items-center gap-1 p-1 bg-[#EEF1EE] rounded-md border border-[#DCE1DA]">
              <button
                type="button"
                onClick={() => setViewTab('clean')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-sm transition-colors ${
                  viewTab === 'clean' ? 'bg-white text-[#132E24] border border-[#DCE1DA]' : 'text-[#55625B]'
                }`}
              >
                Cleaned
              </button>
              <button
                type="button"
                onClick={() => setViewTab('raw')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-sm transition-colors ${
                  viewTab === 'raw' ? 'bg-white text-[#132E24] border border-[#DCE1DA]' : 'text-[#55625B]'
                }`}
              >
                Raw OCR
              </button>
              {doc.mimeType.includes('pdf') && (
                <button
                  type="button"
                  onClick={() => setViewTab('pdf')}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-sm transition-colors ${
                    viewTab === 'pdf' ? 'bg-white text-[#132E24] border border-[#DCE1DA]' : 'text-[#55625B]'
                  }`}
                >
                  Original PDF
                </button>
              )}
            </div>

            {/* Page selector when multi-page */}
            {pages.length > 1 && (
              <div className="flex items-center justify-between text-xs text-[#55625B]">
                <span>Page {activePageNum} of {pages.length}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={activePageNum <= 1}
                    onClick={() => setActivePageNum((p) => Math.max(1, p - 1))}
                    className="py-1 px-2 border border-[#D4DAD2] bg-white rounded-sm disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={activePageNum >= pages.length}
                    onClick={() => setActivePageNum((p) => Math.min(pages.length, p + 1))}
                    className="py-1 px-2 border border-[#D4DAD2] bg-white rounded-sm disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}

            {/* Body */}
            {viewTab === 'pdf' ? (
              <div className="border border-[#DCE1DA] bg-white rounded-md p-2 space-y-2">
                {pdfRenderError ? (
                  <p className="text-xs text-[#55625B] p-2">{pdfRenderError}</p>
                ) : (
                  <canvas ref={canvasRef} className="w-full h-auto rounded-sm" />
                )}
              </div>
            ) : currentPage ? (
              <div className="space-y-3">
                <div className="p-4 bg-white border border-[#E3E7E2] rounded-md">
                  {renderHighlightedText(
                    viewTab === 'clean' ? currentPage.cleanedText : currentPage.rawText,
                    citation?.documentId === doc.id ? citation.quote : undefined
                  )}
                </div>

                <div className="text-[11px] text-[#55625B] space-y-1">
                  <div>
                    Source mode: {currentPage.ocrSource.replace('_', ' ')} · Quality score{' '}
                    <span className="font-mono tabular-nums">{Math.round(currentPage.qualityScore * 100)}%</span>
                  </div>
                  {currentPage.suppressedNoise.length > 0 && (
                    <div>
                      Suppressed noise in answers ({currentPage.suppressedNoise.length}):{' '}
                      <span className="font-mono text-[10.5px]">
                        {currentPage.suppressedNoise.slice(0, 4).join(' | ')}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#55625B]">No extracted page text available yet.</p>
            )}
          </>
        ) : null}
      </div>
    </aside>
  );
}
