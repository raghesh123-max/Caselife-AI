import React, { useState } from 'react';
import { Briefcase, Plus, Trash2, UserPlus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { deleteCaseInFirestore, syncCaseToFirestore } from '../lib/firebase';
import type { CaseRecord } from '../types';

interface CasesViewProps {
  cases: CaseRecord[];
  activeCaseId: string;
  currentUserId: string;
  onSelectCase: (id: string) => void;
  onRefresh: (selectId?: string) => void;
}

export function CasesView({ cases, activeCaseId, currentUserId, onSelectCase, onRefresh }: CasesViewProps) {
  const [title, setTitle] = useState('');
  const [referenceCode, setReferenceCode] = useState('');
  const [jurisdiction, setJurisdiction] = useState('India — Central');
  const [courtOrForum, setCourtOrForum] = useState('');
  const [caseType, setCaseType] = useState('Commercial');
  const [description, setDescription] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<'viewer' | 'editor'>('viewer');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ caseRecord: CaseRecord }>('/api/cases', {
        method: 'POST',
        body: JSON.stringify({ title, referenceCode, jurisdiction, courtOrForum, caseType, description }),
      });
      setTitle('');
      setReferenceCode('');
      setCourtOrForum('');
      setDescription('');
      setNotice(`Created "${res.caseRecord.title}".`);
      void syncCaseToFirestore(res.caseRecord).catch(() => {});
      onRefresh(res.caseRecord.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create case.');
    }
  };

  const handleLoadSample = async () => {
    setError('');
    try {
      const res = await apiRequest<{ caseRecord: CaseRecord }>('/api/cases/sample', { method: 'POST' });
      setNotice('Loaded fictional sample Indian dispute with contradictory evidence.');
      void syncCaseToFirestore(res.caseRecord).catch(() => {});
      onRefresh(res.caseRecord.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load sample case.');
    }
  };

  const handleAddMember = async (caseId: string) => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/cases/${caseId}/members`, {
        method: 'POST',
        body: JSON.stringify({ email: memberEmail, memberRole }),
      });
      setMemberEmail('');
      setNotice('Team member added to matter.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add member.');
    }
  };

  const handleDelete = async (caseId: string) => {
    setError('');
    try {
      await apiRequest(`/api/cases/${caseId}`, { method: 'DELETE' });
      void deleteCaseInFirestore(caseId).catch(() => {});
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete case.');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto caseleaf-scroll p-6 lg:p-8 bg-[#F7F8F6]">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-3xl text-[#132E24] font-medium">Cases &amp; Matter Isolation</h1>
            <p className="text-sm text-[#55625B]">
              Each case keeps its own documents, search index, chat history, citations, and team access permissions strictly separate.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLoadSample()}
            className="py-2 px-4 text-xs font-medium bg-white border border-[#B08D3B] text-[#6E541A] rounded-md hover:bg-[#FBF7EC] whitespace-nowrap shrink-0"
          >
            Load fictional sample case
          </button>
        </div>

        {error && <div className="p-3 bg-[#FDF2F2] border border-[#EBC7C7] text-xs text-[#8F2424] rounded-md">{error}</div>}
        {notice && <div className="p-3 bg-[#FBF7EC] border border-[#E5D3A3] text-xs text-[#6E541A] rounded-md">{notice}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Case list */}
          <div className="lg:col-span-7 space-y-3">
            {cases.map((c) => {
              const isOwner = c.ownerId === currentUserId;
              const isActive = c.id === activeCaseId;
              return (
                <div
                  key={c.id}
                  className={`p-5 bg-white border rounded-md space-y-3 ${
                    isActive ? 'border-[#1B4332]' : 'border-[#E3E7E2]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Briefcase className="w-4 h-4 text-[#876926] shrink-0" />
                        <h3 className="text-base font-semibold text-[#132E24]">{c.title}</h3>
                      </div>
                      <div className="text-xs text-[#55625B]">
                        {c.referenceCode ? `${c.referenceCode} · ` : ''}
                        {c.jurisdiction} · {c.caseType}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onSelectCase(c.id)}
                        className={`py-1.5 px-3 text-xs font-medium rounded-sm ${
                          isActive
                            ? 'bg-[#1B4332] text-white'
                            : 'border border-[#D4DAD2] text-[#132E24] hover:bg-[#F2F4F1]'
                        }`}
                      >
                        {isActive ? 'Active' : 'Open'}
                      </button>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(c.id)}
                          aria-label={`Delete ${c.title}`}
                          className="p-1.5 text-[#8F2424] hover:bg-[#FDF2F2] rounded-sm"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  {c.description && <p className="text-xs text-[#3A4740] leading-relaxed">{c.description}</p>}
                  <div className="pt-2 border-t border-[#ECEFEB] text-[11px] text-[#55625B]">
                    Members: {c.members.map((m) => `${m.email} (${m.memberRole})`).join(', ')}
                  </div>
                  {isOwner && isActive && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="email"
                        value={memberEmail}
                        onChange={(e) => setMemberEmail(e.target.value)}
                        placeholder="Add registered user email..."
                        className="flex-1 min-w-[160px] py-1.5 px-2.5 text-xs border border-[#D4DAD2] rounded-sm"
                      />
                      <select
                        value={memberRole}
                        onChange={(e) => setMemberRole(e.target.value as 'viewer' | 'editor')}
                        className="py-1.5 px-2 text-xs border border-[#D4DAD2] rounded-sm"
                      >
                        <option value="viewer">Viewer</option>
                        <option value="editor">Editor</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleAddMember(c.id)}
                        className="inline-flex items-center gap-1 py-1.5 px-3 text-xs font-medium bg-white border border-[#D4DAD2] rounded-sm hover:bg-[#F2F4F1]"
                      >
                        <UserPlus className="w-3.5 h-3.5" /> Add
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Create Case Form */}
          <form onSubmit={handleCreate} className="lg:col-span-5 p-5 bg-white border border-[#E3E7E2] rounded-md space-y-3.5">
            <h2 className="font-display text-xl text-[#132E24]">Create new matter</h2>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#3A4740]">Matter title</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Mehta v. State of Maharashtra"
                className="w-full px-3 py-2 text-sm border border-[#D4DAD2] rounded-md"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#3A4740]">Reference code</label>
                <input
                  value={referenceCode}
                  onChange={(e) => setReferenceCode(e.target.value)}
                  placeholder="CS-2026-104"
                  className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#3A4740]">Type</label>
                <select
                  value={caseType}
                  onChange={(e) => setCaseType(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
                >
                  <option>Commercial</option>
                  <option>Civil</option>
                  <option>Constitutional / Writ</option>
                  <option>Criminal</option>
                  <option>Arbitration</option>
                  <option>Student Moot / Study</option>
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#3A4740]">Jurisdiction</label>
              <input
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#3A4740]">Court or forum (optional)</label>
              <input
                value={courtOrForum}
                onChange={(e) => setCourtOrForum(e.target.value)}
                placeholder="e.g., Delhi High Court"
                className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#3A4740]">Short summary</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief note on parties, issues, or research goal..."
                className="w-full px-3 py-2 text-xs border border-[#D4DAD2] rounded-md"
              />
            </div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-medium bg-[#1B4332] text-white rounded-md hover:bg-[#143326]"
            >
              <Plus className="w-3.5 h-3.5" /> Create case
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
