import React, { useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { syncReportToFirestore, syncTemplateToFirestore } from '../lib/firebase';
import type { ChatMessage, CustomTemplate, ResearchMode, ResearchReport } from '../types';

interface ReportsViewProps {
  caseId: string;
  caseTitle: string;
  messages: ChatMessage[];
  reports: ResearchReport[];
  templates: CustomTemplate[];
  onRefresh: () => void;
}

export function ReportsView({ caseId, caseTitle, messages, reports, templates, onRefresh }: ReportsViewProps) {
  const [title, setTitle] = useState(`${caseTitle || 'Matter'} — Research Brief`);
  const [reportType, setReportType] = useState<ResearchMode>('agreement_review');
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [tplInstructions, setTplInstructions] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const assistantMessages = messages.filter((m) => m.role === 'assistant');

  const compileMarkdown = () => {
    if (assistantMessages.length === 0) {
      return `## Matter Overview\n${caseTitle}\n\nNo research answers have been generated yet in the current thread. Run questions in Research Chat to compile cited findings.`;
    }
    return assistantMessages
      .map((m, idx) => {
        const parts = [`## Finding Set ${idx + 1}`, m.summaryLead || m.content];
        m.findings?.forEach((f) => {
          parts.push(`\n**${f.heading} (${f.claimKind})**\n${f.summary}`);
          f.details.forEach((d) => parts.push(`- ${d}`));
        });
        if (m.gaps?.length) {
          parts.push('\nGaps & Uncertainties:');
          m.gaps.forEach((g) => parts.push(`- ${g}`));
        }
        return parts.join('\n');
      })
      .join('\n\n');
  };

  const allCitations = assistantMessages.flatMap((m) => m.citations || []);

  const handleExport = async (format: 'pdf' | 'docx', customContent?: string, customTitle?: string, customCits = allCitations) => {
    setError('');
    setStatusMsg(`Generating ${format.toUpperCase()}...`);
    try {
      const targetTitle = customTitle || title;
      await downloadAuthenticatedFile(
        '/api/reports/export',
        {
          caseId,
          title: targetTitle,
          format,
          contentMarkdown: customContent || compileMarkdown(),
          citations: customCits,
          saveToCase: !customContent,
          reportType,
        },
        `${targetTitle.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 44)}.${format}`
      );
      setStatusMsg(`Downloaded ${format.toUpperCase()} with verified references.`);
      if (!customContent) {
        void syncReportToFirestore({
          caseId,
          reportId: `rpt_${Date.now()}`,
          title: targetTitle,
          reportType,
          contentMarkdown: compileMarkdown(),
        }).catch(() => {});
        onRefresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
      setStatusMsg('');
    }
  };

  const handleAddTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest<{ template: CustomTemplate }>('/api/templates', {
        method: 'POST',
        body: JSON.stringify({ name: tplName, description: tplDesc, instructions: tplInstructions }),
      });
      if (res.template) {
        void syncTemplateToFirestore(res.template).catch(() => {});
      }
      setTplName('');
      setTplDesc('');
      setTplInstructions('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save template.');
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    await apiRequest(`/api/templates/${id}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="flex-1 overflow-y-auto caseleaf-scroll p-6 lg:p-8 bg-[#F7F8F6]">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="space-y-1">
          <h1 className="font-display text-3xl text-[#132E24] font-medium">Reports, Templates &amp; Exports</h1>
          <p className="text-sm text-[#55625B]">
            Export verified research briefs to real PDF or DOCX files with embedded citations, and maintain custom legal review templates.
          </p>
        </div>

        {error && <div className="p-3 bg-[#FDF2F2] border border-[#EBC7C7] text-xs text-[#8F2424] rounded-md">{error}</div>}
        {statusMsg && <div className="p-3 bg-[#FBF7EC] border border-[#E5D3A3] text-xs text-[#6E541A] rounded-md">{statusMsg}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Export generator */}
          <div className="lg:col-span-7 space-y-6">
            <div className="p-5 bg-white border border-[#E3E7E2] rounded-md space-y-4">
              <h2 className="font-display text-xl text-[#132E24]">Export current research thread</h2>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#3A4740]">Report title</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#D4DAD2] rounded-md"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#3A4740]">Report focus</label>
                <select
                  value={reportType}
                  onChange={(e) => setReportType(e.target.value as ResearchMode)}
                  className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
                >
                  <option value="agreement_review">Agreement Review</option>
                  <option value="legal_risks">Legal Risks Assessment</option>
                  <option value="student_explanation">Student Explanation Brief</option>
                  <option value="timeline">Chronology Timeline</option>
                  <option value="opposing_arguments">Opposing Arguments Memo</option>
                  <option value="research">General Research Note</option>
                </select>
              </div>
              <div className="text-xs text-[#55625B] tabular-nums">
                Includes {assistantMessages.length} answer block(s) and {allCitations.length} verified citation(s).
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleExport('pdf')}
                  className="inline-flex items-center gap-1.5 py-2 px-4 text-xs font-medium bg-[#1B4332] text-white rounded-md hover:bg-[#143326]"
                >
                  <Download className="w-3.5 h-3.5" /> Export PDF
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('docx')}
                  className="inline-flex items-center gap-1.5 py-2 px-4 text-xs font-medium bg-white border border-[#1B4332] text-[#1B4332] rounded-md hover:bg-[#F4F7F5]"
                >
                  <Download className="w-3.5 h-3.5" /> Export DOCX
                </button>
              </div>
            </div>

            {reports.length > 0 && (
              <div className="bg-white border border-[#E3E7E2] rounded-md divide-y divide-[#ECEFEB]">
                <div className="p-4 text-sm font-semibold text-[#132E24]">Saved case reports</div>
                {reports.map((r) => (
                  <div key={r.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#132E24] truncate">{r.title}</div>
                      <div className="text-xs text-[#55625B] tabular-nums">
                        {r.reportType.replace('_', ' ')} · {new Date(r.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleExport('pdf', r.contentMarkdown, r.title, r.citations)}
                        className="py-1 px-2.5 text-xs border border-[#D4DAD2] rounded-sm"
                      >
                        PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleExport('docx', r.contentMarkdown, r.title, r.citations)}
                        className="py-1 px-2.5 text-xs border border-[#D4DAD2] rounded-sm"
                      >
                        DOCX
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Custom templates */}
          <div className="lg:col-span-5 space-y-4">
            <form onSubmit={handleAddTemplate} className="p-5 bg-white border border-[#E3E7E2] rounded-md space-y-3">
              <h2 className="font-display text-xl text-[#132E24]">Custom templates</h2>
              <input
                required
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="Template name (e.g., Moot Court Brief)"
                className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
              />
              <input
                value={tplDesc}
                onChange={(e) => setTplDesc(e.target.value)}
                placeholder="Short description"
                className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
              />
              <textarea
                required
                rows={4}
                value={tplInstructions}
                onChange={(e) => setTplInstructions(e.target.value)}
                placeholder="Instructions for how answers should be structured (e.g., Issues, Relevant Law, Application, Relief)..."
                className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
              />
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-medium bg-[#1B4332] text-white rounded-md"
              >
                <Plus className="w-3.5 h-3.5" /> Save template
              </button>
            </form>

            {templates.length > 0 && (
              <div className="bg-white border border-[#E3E7E2] rounded-md divide-y divide-[#ECEFEB]">
                {templates.map((t) => (
                  <div key={t.id} className="p-4 flex items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-semibold text-[#132E24]">{t.name}</div>
                      <p className="text-[11px] text-[#55625B] line-clamp-2">{t.instructions}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteTemplate(t.id)}
                      className="p-1 text-[#8F2424] hover:bg-[#FDF2F2] rounded-sm"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
