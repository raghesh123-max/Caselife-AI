import React, { useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  Paperclip,
  RotateCcw,
  Send,
  Trash2,
  X,
  AlertTriangle,
} from 'lucide-react';
import type {
  ChatMessage,
  ClaimKind,
  CustomTemplate,
  DocumentRecord,
  ResearchLanguage,
  ResearchMode,
  VerifiedCitation,
} from '../types';

interface ChatWorkspaceProps {
  messages: ChatMessage[];
  documents: DocumentRecord[];
  templates: CustomTemplate[];
  mode: ResearchMode;
  language: ResearchLanguage;
  customTemplateId: string;
  loading: boolean;
  error: string;
  providerNotice: string;
  onChangeMode: (m: ResearchMode) => void;
  onChangeLanguage: (l: ResearchLanguage) => void;
  onChangeTemplate: (id: string) => void;
  onToggleDocSelected: (docId: string, selected: boolean) => void;
  onSend: (question: string, options?: { forceLocal?: boolean }) => void;
  onEditMessage: (messageId: string, content: string) => void;
  onRetryMessage: (messageId: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onSaveAnswer: (msg: ChatMessage) => void;
  onOpenCitation: (citation: VerifiedCitation) => void;
  onGoToUpload: () => void;
}

const CLAIM_LABELS: Record<ClaimKind, string> = {
  allegation: 'Allegation',
  finding: 'Finding',
  obligation: 'Obligation',
  optional_service: 'Optional service',
  target: 'Internal target',
  proposal: 'Proposal',
  statute: 'Statute',
  fact: 'Record fact',
  uncertain: 'Uncertain / review',
};

const MODE_OPTIONS: Array<{ value: ResearchMode; label: string }> = [
  { value: 'research', label: 'Legal Research' },
  { value: 'agreement_review', label: 'Agreement Review' },
  { value: 'legal_risks', label: 'Legal Risks' },
  { value: 'student_explanation', label: 'Student Explanation' },
  { value: 'timeline', label: 'Chronology Timeline' },
  { value: 'opposing_arguments', label: 'Opposing Arguments' },
  { value: 'custom', label: 'Custom Template' },
];

export function ChatWorkspace({
  messages,
  documents,
  templates,
  mode,
  language,
  customTemplateId,
  loading,
  error,
  providerNotice,
  onChangeMode,
  onChangeLanguage,
  onChangeTemplate,
  onToggleDocSelected,
  onSend,
  onEditMessage,
  onRetryMessage,
  onDeleteMessage,
  onSaveAnswer,
  onOpenCitation,
  onGoToUpload,
}: ChatWorkspaceProps) {
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const selectedDocs = useMemo(
    () => documents.filter((d) => d.isSelected && !d.isDisabled && d.status === 'ready'),
    [documents]
  );

  // Suggest questions tailored dynamically to the selected documents
  const suggestedQuestions = useMemo(() => {
    const names = selectedDocs.map((d) => d.title.toLowerCase()).join(' ');
    const list: string[] = [];
    if (names.includes('invoice') || names.includes('annex') || names.includes('agreement')) {
      list.push('What is the agreed freight price in Annex C, and is the Agreement signed by both parties?');
      list.push('Compare the Legal Notice allegations against the Respondent Reply on Force Majeure timing.');
    }
    if (names.includes('contract act') || names.includes('section')) {
      list.push('Explain Sections 56 and 73 of the Indian Contract Act for a law student using these facts.');
    }
    if (names.includes('audio') || names.includes('transcript')) {
      list.push('Summarize the contradictions and admissions in the board review audio transcript with timestamps.');
    }
    if (list.length === 0 && selectedDocs.length > 0) {
      list.push('Summarize the key obligations, exceptions, and any missing or uncertain terms across selected documents.');
      list.push('List all dates in chronological order and flag any conflicting claims.');
      list.push('Draft opposing arguments for both sides based strictly on the uploaded material.');
    }
    if (list.length > 0) {
      list.push('Is case mein Force Majeure notice ka main contradiction Hinglish mein samjhao.');
    }
    return list.slice(0, 4);
  }, [selectedDocs]);

  const handleSubmit = (e?: React.FormEvent, forceLocal = false) => {
    if (e) e.preventDefault();
    const q = draft.trim();
    if (!q || loading) return;
    setDraft('');
    onSend(q, { forceLocal });
  };

  const handleCopy = (msg: ChatMessage) => {
    const lines = [msg.summaryLead || msg.content];
    if (msg.findings?.length) {
      for (const f of msg.findings) {
        lines.push(`\n${f.heading} (${CLAIM_LABELS[f.claimKind]})\n${f.summary}`);
        f.details.forEach((d) => lines.push(`- ${d}`));
      }
    }
    if (msg.citations?.length) {
      lines.push('\nReferences:');
      msg.citations.forEach((c) => {
        lines.push(`[${c.evidenceLabel}] ${c.documentTitle} (v${c.versionNumber}, p.${c.pageNumber}): "${c.quote}"`);
      });
    }
    void navigator.clipboard.writeText(lines.join('\n'));
    setCopiedId(msg.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      {/* Scrollable conversation area */}
      <div className="flex-1 overflow-y-auto caseleaf-scroll px-4 sm:px-8 py-6">
        <div className="max-w-3xl mx-auto space-y-8">
          {providerNotice && (
            <div className="p-3 bg-[#FBF7EC] border border-[#E5D3A3] rounded-md text-xs text-[#6E541A] flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#A38030]" />
              <span>{providerNotice}</span>
            </div>
          )}

          {error && (
            <div role="alert" className="p-3.5 bg-[#FDF2F2] border border-[#EBC7C7] rounded-md text-sm text-[#8F2424]">
              {error}
            </div>
          )}

          {messages.length === 0 ? (
            <div className="py-8 sm:py-14 space-y-8">
              <div className="space-y-3">
                <h1 className="font-display text-3xl sm:text-4xl text-[#132E24] font-medium leading-tight">
                  Ask a question grounded in your case files.
                </h1>
                <p className="text-[15px] text-[#55625B] max-w-2xl leading-relaxed">
                  Caseleaf AI answers strictly from your selected, ready documents—distinguishing allegations from obligations, flagging missing prices or unsigned copies, and linking every claim to the source passage.
                </p>
              </div>

              {selectedDocs.length === 0 ? (
                <div className="p-6 border border-[#E3E7E2] bg-[#F7F8F6] rounded-md space-y-3">
                  <div className="text-sm font-medium text-[#132E24]">No ready sources are selected yet</div>
                  <p className="text-sm text-[#55625B]">
                    Upload PDFs, scanned bills, DOCX agreements, spreadsheets, or audio files in the Knowledge Base to begin cited research.
                  </p>
                  <button
                    type="button"
                    onClick={onGoToUpload}
                    className="py-2 px-4 text-xs font-medium bg-[#1B4332] text-white rounded-md hover:bg-[#143326] transition-colors"
                  >
                    Open Knowledge Base
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="text-xs font-medium text-[#55625B]">
                    Suggested questions for your {selectedDocs.length} selected source{selectedDocs.length === 1 ? '' : 's'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {suggestedQuestions.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => onSend(q)}
                        className="text-left p-4 border border-[#E3E7E2] hover:border-[#B08D3B] hover:bg-[#FBF7EC]/40 rounded-md transition-colors text-sm text-[#18241E] leading-snug"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <article
                  key={msg.id}
                  className={isUser ? 'flex justify-end' : 'space-y-4 pb-6 border-b border-[#ECEFEB]'}
                >
                  {isUser ? (
                    <div className="max-w-[85%] bg-[#F2F5F3] border border-[#DCE3DE] rounded-md px-4 py-3 space-y-2">
                      {editingId === msg.id ? (
                        <div className="space-y-2 min-w-[260px]">
                          <textarea
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            rows={3}
                            className="w-full p-2 text-sm bg-white border border-[#C8D1CB] rounded-sm focus:outline-none focus:border-[#1B4332]"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="py-1 px-2.5 text-xs text-[#55625B] hover:text-[#18241E]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onEditMessage(msg.id, editText.trim());
                                setEditingId(null);
                              }}
                              className="py-1 px-3 text-xs font-medium bg-[#1B4332] text-white rounded-sm"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-[15px] text-[#132E24] leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                      )}
                      <div className="flex items-center justify-end gap-3 text-[11px] text-[#5F6D65]">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(msg.id);
                            setEditText(msg.content);
                          }}
                          className="hover:text-[#132E24] flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => onRetryMessage(msg.id)}
                          className="hover:text-[#132E24] flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" /> Retry
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMessage(msg.id)}
                          className="hover:text-[#8F2424] flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Header metadata line (clean unboxed text) */}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#55625B]">
                        <span className="font-semibold text-[#132E24]">Caseleaf AI</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {msg.provider === 'gemini'
                            ? `Gemini (${msg.modelUsed || 'gemini-helium'})`
                            : 'Local passage search (Gemini not used)'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {msg.citations?.length || 0} verified citation{msg.citations?.length === 1 ? '' : 's'}
                        </span>
                      </div>

                      {/* Direct answer first */}
                      <p className="text-[15.5px] leading-relaxed text-[#18241E]">
                        {msg.summaryLead || msg.content}
                      </p>

                      {/* Grouped findings */}
                      {msg.findings && msg.findings.length > 0 && (
                        <div className="space-y-3.5 pt-1">
                          {msg.findings.map((f, idx) => (
                            <div
                              key={`${msg.id}_f_${idx}`}
                              className="p-4 border border-[#E3E7E2] rounded-md bg-[#FAFBF9] space-y-2"
                            >
                              <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <h3 className="text-sm font-semibold text-[#132E24]">{f.heading}</h3>
                                <span className="text-xs text-[#876926] font-medium">
                                  {CLAIM_LABELS[f.claimKind] || f.claimKind}
                                </span>
                              </div>
                              <p className="text-sm text-[#2A3730] leading-relaxed">{f.summary}</p>
                              {f.details.length > 0 && (
                                <ul className="list-disc pl-5 space-y-1 text-[13px] text-[#4B5851]">
                                  {f.details.map((d, dIdx) => (
                                    <li key={dIdx}>{d}</li>
                                  ))}
                                </ul>
                              )}
                              {f.citationLabels.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  {f.citationLabels.map((lbl) => {
                                    const cit = msg.citations?.find((c) => c.evidenceLabel === lbl);
                                    if (!cit) return null;
                                    return (
                                      <button
                                        key={cit.id}
                                        type="button"
                                        onClick={() => onOpenCitation(cit)}
                                        className="inline-flex items-center gap-1 py-0.5 px-2 text-xs font-mono tabular-nums bg-[#FBF7EC] text-[#6E541A] border border-[#E5D3A3] rounded-sm hover:border-[#B08D3B] transition-colors"
                                        title={`Open ${cit.documentTitle}, p. ${cit.pageNumber}`}
                                      >
                                        <span>[{lbl}]</span>
                                        <span className="font-sans text-[11px] truncate max-w-[160px]">
                                          {cit.documentTitle} · p.{cit.pageNumber}
                                          {cit.mediaTimestamp ? ` · ${cit.mediaTimestamp}` : ''}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Comparison Table */}
                      {msg.comparisonTable && msg.comparisonTable.length > 0 && (
                        <div className="overflow-x-auto border border-[#E3E7E2] rounded-md">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-[#F4F7F5] border-b border-[#E3E7E2] text-[#132E24]">
                                <th className="py-2.5 px-3 font-semibold">Topic</th>
                                <th className="py-2.5 px-3 font-semibold">Source A</th>
                                <th className="py-2.5 px-3 font-semibold">Source B</th>
                                <th className="py-2.5 px-3 font-semibold">Note</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#ECEFEB] text-[#2A3730]">
                              {msg.comparisonTable.map((row, rIdx) => (
                                <tr key={rIdx}>
                                  <td className="py-2.5 px-3 font-medium">{row.topic}</td>
                                  <td className="py-2.5 px-3">{row.sourceA}</td>
                                  <td className="py-2.5 px-3">{row.sourceB}</td>
                                  <td className="py-2.5 px-3 text-[#55625B]">{row.note}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Contrary evidence & gaps */}
                      {msg.contraryNotes && msg.contraryNotes.length > 0 && (
                        <div className="p-3.5 bg-[#F7F8F6] border border-[#DCE2DC] rounded-md space-y-1 text-xs text-[#3A4740]">
                          <div className="font-semibold text-[#132E24]">Contrary or qualifying evidence</div>
                          {msg.contraryNotes.map((note, idx) => (
                            <p key={idx}>{note}</p>
                          ))}
                        </div>
                      )}

                      {msg.gaps && msg.gaps.length > 0 && (
                        <div className="p-3.5 bg-[#FBF7EC] border border-[#E5D3A3] rounded-md space-y-1 text-xs text-[#6E541A]">
                          <div className="font-semibold">Uncertainties &amp; evidence gaps</div>
                          {msg.gaps.map((g, idx) => (
                            <p key={idx}>{g}</p>
                          ))}
                        </div>
                      )}

                      {/* Compact clickable references row */}
                      {msg.citations && msg.citations.length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          <div className="text-[11px] font-medium text-[#55625B]">Click any citation to inspect original passage</div>
                          <div className="flex flex-wrap gap-2">
                            {msg.citations.map((cit) => (
                              <button
                                key={cit.id}
                                type="button"
                                onClick={() => onOpenCitation(cit)}
                                className="inline-flex items-center gap-1.5 py-1 px-2.5 text-xs border border-[#DCE1DA] hover:border-[#B08D3B] bg-white rounded-sm text-[#132E24] transition-colors"
                              >
                                <span className="font-mono font-medium text-[#876926]">[{cit.evidenceLabel}]</span>
                                <span className="truncate max-w-[180px]">{cit.documentTitle}</span>
                                <span className="text-[#69756E] tabular-nums">
                                  p.{cit.pageNumber}
                                  {cit.mediaTimestamp ? ` · ${cit.mediaTimestamp}` : ''}
                                </span>
                                <ExternalLink className="w-3 h-3 text-[#69756E]" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Action bar */}
                      <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#55625B]">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg)}
                          className="inline-flex items-center gap-1 hover:text-[#132E24]"
                        >
                          {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-[#1B4332]" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSaveAnswer(msg);
                            setSavedIds((prev) => new Set(prev).add(msg.id));
                          }}
                          className="inline-flex items-center gap-1 hover:text-[#132E24]"
                        >
                          <Bookmark className="w-3.5 h-3.5" />
                          <span>{savedIds.has(msg.id) ? 'Saved' : 'Save answer'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMessage(msg.id)}
                          className="inline-flex items-center gap-1 hover:text-[#8F2424]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}

          {loading && (
            <div className="p-4 border border-[#E3E7E2] rounded-md bg-[#FAFBF9] space-y-2.5 animate-pulse">
              <div className="h-3 w-36 bg-[#DCE2DC] rounded-sm" />
              <div className="h-4 w-full bg-[#E6EBE6] rounded-sm" />
              <div className="h-4 w-4/5 bg-[#E6EBE6] rounded-sm" />
            </div>
          )}
        </div>
      </div>

      {/* Bottom Composer */}
      <div className="shrink-0 border-t border-[#E3E7E2] bg-[#FAFBF9] px-4 sm:px-8 py-3.5">
        <form onSubmit={(e) => handleSubmit(e, false)} className="max-w-3xl mx-auto space-y-2.5">
          {/* Interactive selected source chips */}
          {selectedDocs.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#55625B] mr-1">Selected:</span>
              {selectedDocs.slice(0, 4).map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => onToggleDocSelected(doc.id, false)}
                  className="inline-flex items-center gap-1 py-0.5 px-2 text-[11px] bg-white border border-[#DCE1DA] text-[#18241E] rounded-sm hover:border-[#8F2424]/50 transition-colors"
                  title="Click to remove from this query"
                >
                  <span className="truncate max-w-[140px]">{doc.title}</span>
                  <X className="w-3 h-3 text-[#69756E]" />
                </button>
              ))}
              {selectedDocs.length > 4 && (
                <span className="text-[11px] text-[#55625B] tabular-nums">
                  +{selectedDocs.length - 4} more
                </span>
              )}
            </div>
          )}

          {/* Mode, Language & Template row */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Research mode"
              value={mode}
              onChange={(e) => onChangeMode(e.target.value as ResearchMode)}
              className="py-1.5 px-2.5 text-xs bg-white border border-[#D4DAD2] rounded-sm text-[#18241E] focus:outline-none focus:border-[#1B4332]"
            >
              {MODE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>

            <select
              aria-label="Answer language"
              value={language}
              onChange={(e) => onChangeLanguage(e.target.value as ResearchLanguage)}
              className="py-1.5 px-2.5 text-xs bg-white border border-[#D4DAD2] rounded-sm text-[#18241E] focus:outline-none focus:border-[#1B4332]"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi (हिन्दी)</option>
              <option value="Hinglish">Hinglish</option>
            </select>

            {mode === 'custom' && templates.length > 0 && (
              <select
                aria-label="Custom template"
                value={customTemplateId}
                onChange={(e) => onChangeTemplate(e.target.value)}
                className="py-1.5 px-2.5 text-xs bg-white border border-[#D4DAD2] rounded-sm text-[#18241E] focus:outline-none focus:border-[#1B4332]"
              >
                <option value="">Choose template...</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={onGoToUpload}
              className="ml-auto inline-flex items-center gap-1 py-1.5 px-2.5 text-xs text-[#3A4740] hover:text-[#132E24] whitespace-nowrap shrink-0"
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span>Manage sources</span>
            </button>
          </div>

          <div className="flex items-end gap-2 bg-white border border-[#CFD6CE] focus-within:border-[#1B4332] focus-within:ring-2 focus-within:ring-[#1B4332]/12 rounded-md p-2">
            <textarea
              ref={composerRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              rows={2}
              placeholder="Ask about clauses, contradictions, dates, statutes, or follow up on your previous answer..."
              className="flex-1 resize-none text-sm text-[#18241E] placeholder:text-[#7E8983] focus:outline-none px-1.5 py-1 max-h-36"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={!draft.trim() || loading}
                onClick={() => handleSubmit(undefined, true)}
                className="py-2 px-2.5 text-xs font-medium text-[#3A4740] border border-[#D4DAD2] rounded-sm hover:bg-[#F2F4F1] disabled:opacity-40 whitespace-nowrap shrink-0"
                title="Run local keyword search without calling Gemini"
              >
                Local search
              </button>
              <button
                type="submit"
                disabled={!draft.trim() || loading}
                aria-label="Send research question"
                className="inline-flex items-center gap-1.5 py-2 px-3.5 text-xs font-medium bg-[#1B4332] text-white rounded-sm hover:bg-[#143326] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Ask</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
