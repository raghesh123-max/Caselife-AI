import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Edit3,
  Eye,
  FilePlus,
  FolderPlus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { CollectionRecord, DocumentPage, DocumentRecord, IngestionJob } from '../types';

interface KnowledgeBaseViewProps {
  caseId: string;
  collections: CollectionRecord[];
  documents: DocumentRecord[];
  jobs: IngestionJob[];
  onRefresh: () => void;
  onPreviewDocument: (docId: string) => void;
}

export function KnowledgeBaseView({
  caseId,
  collections,
  documents,
  jobs,
  onRefresh,
  onPreviewDocument,
}: KnowledgeBaseViewProps) {
  const [dragging, setDragging] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedCollection, setSelectedCollection] = useState<string>('all');
  const [uploadStatus, setUploadStatus] = useState('');
  const [error, setError] = useState('');
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteTags, setPasteTags] = useState('');
  const [newCollectionName, setNewCollectionName] = useState('');
  const [correctingDoc, setCorrectingDoc] = useState<{ doc: DocumentRecord; page: DocumentPage } | null>(null);
  const [correctedText, setCorrectedText] = useState('');
  const [correctionNote, setCorrectionNote] = useState('');
  const [versionDrawerDoc, setVersionDrawerDoc] = useState<DocumentRecord | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredDocs = useMemo(() => {
    const q = search.toLowerCase().trim();
    return documents.filter((d) => {
      if (selectedCollection !== 'all' && d.collectionId !== selectedCollection) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.tags.some((t) => t.toLowerCase().includes(q)) ||
        d.docKind.toLowerCase().includes(q)
      );
    });
  }, [documents, search, selectedCollection]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || !fileList.length || !caseId) return;
    setError('');
    setUploadStatus(`Uploading ${fileList.length} file${fileList.length === 1 ? '' : 's'}...`);
    let duplicates = 0;
    try {
      for (const file of Array.from(fileList)) {
        const fd = new FormData();
        fd.append('file', file);
        if (selectedCollection !== 'all') fd.append('collectionId', selectedCollection);
        const res = await apiRequest<{ duplicateWarning: string | null }>(
          `/api/cases/${caseId}/documents/upload`,
          { method: 'POST', body: fd }
        );
        if (res.duplicateWarning) duplicates++;
      }
      setUploadStatus(
        duplicates > 0
          ? `Uploaded. Note: ${duplicates} file(s) matched existing content and were flagged as duplicates.`
          : 'Upload queued for extraction, cleaning, and indexing.'
      );
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
      setUploadStatus('');
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest(`/api/cases/${caseId}/documents/paste`, {
        method: 'POST',
        body: JSON.stringify({
          title: pasteTitle,
          text: pasteText,
          tags: pasteTags.split(',').map((t) => t.trim()).filter(Boolean),
          collectionId: selectedCollection !== 'all' ? selectedCollection : undefined,
        }),
      });
      setPasteTitle('');
      setPasteText('');
      setPasteTags('');
      setShowPasteModal(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save pasted text.');
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCollectionName.trim()) return;
    try {
      await apiRequest(`/api/cases/${caseId}/collections`, {
        method: 'POST',
        body: JSON.stringify({ name: newCollectionName.trim() }),
      });
      setNewCollectionName('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create collection.');
    }
  };

  const toggleSelect = async (doc: DocumentRecord) => {
    await apiRequest(`/api/documents/${doc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isSelected: !doc.isSelected }),
    });
    onRefresh();
  };

  const toggleDisable = async (doc: DocumentRecord) => {
    await apiRequest(`/api/documents/${doc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isDisabled: !doc.isDisabled }),
    });
    onRefresh();
  };

  const handleReprocess = async (docId: string) => {
    await apiRequest(`/api/documents/${docId}/reprocess`, { method: 'POST' });
    onRefresh();
  };

  const handleDelete = async (doc: DocumentRecord) => {
    await apiRequest(`/api/documents/${doc.id}`, { method: 'DELETE' });
    onRefresh();
  };

  const openCorrection = async (doc: DocumentRecord) => {
    try {
      const res = await apiRequest<{ document: DocumentRecord; pages: DocumentPage[] }>(
        `/api/documents/${doc.id}/preview`
      );
      if (res.pages[0]) {
        setCorrectingDoc({ doc: res.document, page: res.pages[0] });
        setCorrectedText(res.pages[0].cleanedText || res.pages[0].rawText);
        setCorrectionNote('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open document text.');
    }
  };

  const saveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingDoc) return;
    try {
      await apiRequest(`/api/documents/${correctingDoc.doc.id}/correct`, {
        method: 'POST',
        body: JSON.stringify({
          pageNumber: correctingDoc.page.pageNumber,
          correctedText,
          note: correctionNote || 'Corrected OCR text',
        }),
      });
      setCorrectingDoc(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save correction.');
    }
  };

  const formatBytes = (b: number) => {
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="flex-1 overflow-y-auto caseleaf-scroll p-6 lg:p-8 bg-[#F7F8F6]">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-3xl text-[#132E24] font-medium">Knowledge Base</h1>
            <p className="text-sm text-[#55625B]">
              Upload PDFs, scanned bills, DOCX, TXT, Markdown, spreadsheets, images, or audio/video. Files are marked Ready only after indexing completes.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPasteModal(true)}
              className="inline-flex items-center gap-1.5 py-2 px-3.5 text-xs font-medium bg-white text-[#132E24] border border-[#D4DAD2] rounded-md hover:bg-[#F2F4F1] whitespace-nowrap shrink-0"
            >
              <FilePlus className="w-3.5 h-3.5" />
              <span>Paste text</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 py-2 px-3.5 text-xs font-medium bg-[#1B4332] text-white rounded-md hover:bg-[#143326] whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload files</span>
            </button>
          </div>
        </div>

        {/* Drag and drop zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={`p-6 border border-dashed rounded-md text-center transition-colors ${
            dragging ? 'border-[#1B4332] bg-[#EAF0EC]' : 'border-[#C6CEC4] bg-white'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.webm,.mp4"
            onChange={(e) => void handleFiles(e.target.files)}
          />
          <p className="text-sm font-medium text-[#132E24]">
            Drag and drop case documents here (max 25 MB per file)
          </p>
          <p className="text-xs text-[#55625B] mt-1">
            PDF · Scanned PDF · DOCX · TXT · Markdown · XLSX/CSV · PNG/JPG · MP3/WAV/MP4
          </p>
          {uploadStatus && <p className="text-xs text-[#1B4332] font-medium mt-2">{uploadStatus}</p>}
        </div>

        {error && (
          <div role="alert" className="p-3 bg-[#FDF2F2] border border-[#EBC7C7] text-xs text-[#8F2424] rounded-md">
            {error}
          </div>
        )}

        {/* Filters & Collections */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by collection"
              value={selectedCollection}
              onChange={(e) => setSelectedCollection(e.target.value)}
              className="py-1.5 px-3 text-xs bg-white border border-[#D4DAD2] rounded-md"
            >
              <option value="all">All collections ({documents.length})</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, tag, or type..."
              className="py-1.5 px-3 text-xs bg-white border border-[#D4DAD2] rounded-md w-56 focus:outline-none focus:border-[#1B4332]"
            />
          </div>

          <form onSubmit={handleCreateCollection} className="flex items-center gap-1.5">
            <input
              type="text"
              value={newCollectionName}
              onChange={(e) => setNewCollectionName(e.target.value)}
              placeholder="New collection..."
              className="py-1.5 px-2.5 text-xs bg-white border border-[#D4DAD2] rounded-md w-40"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 py-1.5 px-2.5 text-xs font-medium bg-white border border-[#D4DAD2] rounded-md hover:bg-[#F2F4F1]"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </form>
        </div>

        {/* Document table */}
        <div className="bg-white border border-[#E3E7E2] rounded-md overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E3E7E2] bg-[#FAFBF9] text-[#4B5851]">
                <th className="py-3 px-3 w-10">Use</th>
                <th className="py-3 px-3 font-semibold">Document</th>
                <th className="py-3 px-3 font-semibold">Status &amp; progress</th>
                <th className="py-3 px-3 font-semibold text-right">Size / Pages</th>
                <th className="py-3 px-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFEB]">
              {filteredDocs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-[#55625B]">
                    No documents match your filter yet. Upload a file or paste text above.
                  </td>
                </tr>
              ) : (
                filteredDocs.map((doc) => {
                  const job = jobs.find((j) => j.documentId === doc.id);
                  return (
                    <tr key={doc.id} className="hover:bg-[#FAFBF9] transition-colors">
                      <td className="py-3 px-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${doc.title} for research`}
                          checked={doc.isSelected && !doc.isDisabled}
                          disabled={doc.isDisabled || doc.status !== 'ready'}
                          onChange={() => void toggleSelect(doc)}
                          className="accent-[#1B4332] w-4 h-4"
                        />
                      </td>
                      <td className="py-3 px-3 space-y-0.5 min-w-[220px]">
                        <div className="font-medium text-[#132E24] text-[13px]">{doc.title}</div>
                        <div className="text-[11px] text-[#55625B]">
                          <span className="capitalize">{doc.docKind.replace('_', ' ')}</span>
                          <span aria-hidden="true"> · </span>
                          <button
                            type="button"
                            onClick={() => setVersionDrawerDoc(doc)}
                            className="hover:underline text-[#1B4332]"
                          >
                            v{doc.currentVersion}
                          </button>
                          {doc.tags.length > 0 && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span>{doc.tags.join(', ')}</span>
                            </>
                          )}
                        </div>
                        {doc.duplicateOfId && (
                          <div className="text-[11px] text-[#876926]">Duplicate content detected</div>
                        )}
                        {doc.hasUncertaintyFlags && (
                          <div className="inline-flex items-center gap-1 text-[11px] text-[#7D4B16]">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Flagged for manual review (uncertain amount / unsigned / missing annex)</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 min-w-[160px]">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span
                              className={`font-medium capitalize ${
                                doc.status === 'ready'
                                  ? 'text-[#1B4332]'
                                  : doc.status === 'failed'
                                    ? 'text-[#8F2424]'
                                    : doc.status === 'disabled'
                                      ? 'text-[#69756E]'
                                      : 'text-[#876926]'
                              }`}
                            >
                              {doc.status}
                            </span>
                            <span className="font-mono tabular-nums text-[#55625B]">{doc.progressPct}%</span>
                          </div>
                          {doc.status !== 'ready' && doc.status !== 'disabled' && (
                            <div className="w-full h-1.5 bg-[#E6EBE6] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#1B4332] transition-all"
                                style={{ width: `${doc.progressPct}%` }}
                              />
                            </div>
                          )}
                          {(doc.lastError || job?.lastError) && (
                            <div className="text-[11px] text-[#8F2424]">{doc.lastError || job?.lastError}</div>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#55625B] whitespace-nowrap">
                        <div>{formatBytes(doc.fileSizeBytes)}</div>
                        <div className="text-[11px]">{doc.pageCount || '—'} pg</div>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onPreviewDocument(doc.id)}
                            title="Preview in source viewer"
                            className="p-1.5 text-[#3A4740] hover:text-[#132E24] hover:bg-[#EDF1EE] rounded-sm"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void openCorrection(doc)}
                            title="Correct extracted text"
                            className="p-1.5 text-[#3A4740] hover:text-[#132E24] hover:bg-[#EDF1EE] rounded-sm"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReprocess(doc.id)}
                            title="Reprocess / retry indexing"
                            className="p-1.5 text-[#3A4740] hover:text-[#132E24] hover:bg-[#EDF1EE] rounded-sm"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleDisable(doc)}
                            title={doc.isDisabled ? 'Re-enable source' : 'Disable immediately & purge chunks'}
                            className="p-1.5 text-[#6E541A] hover:bg-[#FBF7EC] rounded-sm"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(doc)}
                            title="Delete permanently"
                            className="p-1.5 text-[#8F2424] hover:bg-[#FDF2F2] rounded-sm"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Paste Text Modal */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 bg-[#0D2119]/45 flex items-center justify-center p-4">
          <form onSubmit={handlePasteSubmit} className="w-full max-w-lg bg-white border border-[#DCE1DA] rounded-md p-6 space-y-4">
            <h2 className="font-display text-2xl text-[#132E24]">Add pasted legal text</h2>
            <input
              required
              value={pasteTitle}
              onChange={(e) => setPasteTitle(e.target.value)}
              placeholder="Document title (e.g., Clause 12 Extract)"
              className="w-full px-3 py-2 text-sm border border-[#D4DAD2] rounded-md"
            />
            <textarea
              required
              rows={8}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste contract clause, judgment excerpt, or statutory text..."
              className="w-full px-3 py-2 text-sm border border-[#D4DAD2] rounded-md"
            />
            <input
              value={pasteTags}
              onChange={(e) => setPasteTags(e.target.value)}
              placeholder="Tags (comma separated, optional)"
              className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="py-2 px-4 text-xs text-[#55625B] border border-[#D4DAD2] rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="py-2 px-4 text-xs font-medium bg-[#1B4332] text-white rounded-md"
              >
                Save &amp; index
              </button>
            </div>
          </form>
        </div>
      )}

      {/* OCR Correction Modal */}
      {correctingDoc && (
        <div className="fixed inset-0 z-50 bg-[#0D2119]/45 flex items-center justify-center p-4">
          <form onSubmit={saveCorrection} className="w-full max-w-2xl bg-white border border-[#DCE1DA] rounded-md p-6 space-y-4">
            <div>
              <h2 className="font-display text-2xl text-[#132E24]">Correct extracted text</h2>
              <p className="text-xs text-[#55625B]">
                {correctingDoc.doc.title} · Page {correctingDoc.page.pageNumber}. Saving creates version v{correctingDoc.doc.currentVersion + 1} while preserving the original raw OCR.
              </p>
            </div>
            <textarea
              rows={10}
              value={correctedText}
              onChange={(e) => setCorrectedText(e.target.value)}
              className="w-full p-3 text-sm font-mono border border-[#D4DAD2] rounded-md"
            />
            <input
              value={correctionNote}
              onChange={(e) => setCorrectionNote(e.target.value)}
              placeholder="Version note (e.g., Fixed blurred invoice amount after checking bank copy)"
              className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCorrectingDoc(null)}
                className="py-2 px-4 text-xs text-[#55625B] border border-[#D4DAD2] rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="py-2 px-4 text-xs font-medium bg-[#1B4332] text-white rounded-md"
              >
                Save new version &amp; re-index
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Version History Modal */}
      {versionDrawerDoc && (
        <div className="fixed inset-0 z-50 bg-[#0D2119]/45 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#DCE1DA] rounded-md p-6 space-y-4">
            <h2 className="font-display text-xl text-[#132E24]">Version history</h2>
            <p className="text-xs text-[#55625B]">{versionDrawerDoc.title}</p>
            <div className="divide-y divide-[#ECEFEB] border-t border-b border-[#ECEFEB]">
              {versionDrawerDoc.versions.map((v) => (
                <div key={v.versionNumber} className="py-2.5 text-xs space-y-0.5">
                  <div className="font-medium text-[#132E24]">
                    Version {v.versionNumber} · {new Date(v.createdAt).toLocaleString()}
                  </div>
                  <div className="text-[#55625B]">{v.note}</div>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setVersionDrawerDoc(null)}
                className="py-1.5 px-4 text-xs bg-[#1B4332] text-white rounded-md"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
