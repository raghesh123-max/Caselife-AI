import React, { useState } from 'react';
import { Copy, Download, ExternalLink, Trash2 } from 'lucide-react';
import { downloadAuthenticatedFile } from '../lib/api';
import type { ChatThread, SavedAnswer } from '../types';

interface HistoryViewProps {
  threads: ChatThread[];
  onSearch: (q: string) => void;
  onOpenThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
}

export function HistoryView({ threads, onSearch, onOpenThread, onDeleteThread }: HistoryViewProps) {
  const [query, setQuery] = useState('');

  return (
    <div className="flex-1 overflow-y-auto caseleaf-scroll p-6 lg:p-8 bg-[#F7F8F6]">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-3xl text-[#132E24] font-medium">Searchable History</h1>
          <p className="text-sm text-[#55625B]">Only your own research threads inside this matter appear here.</p>
        </div>

        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            onSearch(e.target.value);
          }}
          placeholder="Search past questions and answers..."
          className="w-full max-w-md py-2 px-3.5 text-sm bg-white border border-[#D4DAD2] rounded-md focus:outline-none focus:border-[#1B4332]"
        />

        <div className="bg-white border border-[#E3E7E2] rounded-md divide-y divide-[#ECEFEB]">
          {threads.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#55625B]">No matching research threads found.</div>
          ) : (
            threads.map((t) => (
              <div key={t.id} className="p-4 flex items-center justify-between gap-4 hover:bg-[#FAFBF9]">
                <div className="min-w-0 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => onOpenThread(t.id)}
                    className="text-sm font-medium text-[#132E24] hover:underline text-left truncate block max-w-xl"
                  >
                    {t.title}
                  </button>
                  <div className="text-xs text-[#55625B]">
                    {t.mode.replace('_', ' ')} · {t.language} ·{' '}
                    <span className="tabular-nums">{new Date(t.updatedAt).toLocaleString()}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenThread(t.id)}
                    className="inline-flex items-center gap-1 py-1 px-2.5 text-xs border border-[#D4DAD2] rounded-sm hover:bg-[#F2F4F1]"
                  >
                    <ExternalLink className="w-3 h-3" /> Open
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteThread(t.id)}
                    aria-label="Delete thread"
                    className="p-1.5 text-[#8F2424] hover:bg-[#FDF2F2] rounded-sm"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

interface SavedAnswersViewProps {
  caseId: string;
  savedAnswers: SavedAnswer[];
  onDelete: (id: string) => void;
}

export function SavedAnswersView({ caseId, savedAnswers, onDelete }: SavedAnswersViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const exportItem = async (item: SavedAnswer, format: 'pdf' | 'docx') => {
    await downloadAuthenticatedFile(
      '/api/reports/export',
      {
        caseId,
        title: item.title,
        format,
        contentMarkdown: item.content,
        citations: item.citations || [],
      },
      `${item.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)}.${format}`
    );
  };

  return (
    <div className="flex-1 overflow-y-auto caseleaf-scroll p-6 lg:p-8 bg-[#F7F8F6]">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-3xl text-[#132E24] font-medium">Saved Answers</h1>
          <p className="text-sm text-[#55625B]">Bookmarked findings with verified references ready to copy or export.</p>
        </div>

        <div className="space-y-4">
          {savedAnswers.length === 0 ? (
            <div className="p-10 bg-white border border-[#E3E7E2] rounded-md text-center text-sm text-[#55625B]">
              No saved answers in this case yet. Click &ldquo;Save answer&rdquo; beneath any research reply.
            </div>
          ) : (
            savedAnswers.map((item) => (
              <article key={item.id} className="p-5 bg-white border border-[#E3E7E2] rounded-md space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-[#132E24]">{item.title}</h3>
                    <div className="text-xs text-[#55625B] tabular-nums">
                      Saved {new Date(item.createdAt).toLocaleString()} · {item.citations.length} citation{item.citations.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(item.content);
                        setCopiedId(item.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 py-1 px-2.5 text-xs border border-[#D4DAD2] rounded-sm hover:bg-[#F2F4F1]"
                    >
                      <Copy className="w-3 h-3" /> {copiedId === item.id ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void exportItem(item, 'pdf')}
                      className="inline-flex items-center gap-1 py-1 px-2.5 text-xs border border-[#D4DAD2] rounded-sm hover:bg-[#F2F4F1]"
                    >
                      <Download className="w-3 h-3" /> PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => void exportItem(item, 'docx')}
                      className="inline-flex items-center gap-1 py-1 px-2.5 text-xs border border-[#D4DAD2] rounded-sm hover:bg-[#F2F4F1]"
                    >
                      <Download className="w-3 h-3" /> DOCX
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(item.id)}
                      className="p-1.5 text-[#8F2424] hover:bg-[#FDF2F2] rounded-sm"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-sm text-[#2A3730] leading-relaxed whitespace-pre-wrap">{item.content}</p>
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
