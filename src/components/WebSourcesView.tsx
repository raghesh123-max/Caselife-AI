import React, { useState } from 'react';
import { Check, Globe, RefreshCw, Trash2, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { WebSourceRecord } from '../types';

interface WebSourcesViewProps {
  caseId: string;
  webSources: WebSourceRecord[];
  onRefresh: () => void;
}

export function WebSourcesView({ caseId, webSources, onRefresh }: WebSourcesViewProps) {
  const [url, setUrl] = useState('');
  const [sourceKind, setSourceKind] = useState<'page' | 'sitemap'>('page');
  const [schedule, setSchedule] = useState<'manual' | 'daily' | 'weekly' | 'monthly'>('manual');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [comparing, setComparing] = useState<WebSourceRecord | null>(null);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await apiRequest(`/api/cases/${caseId}/web-sources`, {
        method: 'POST',
        body: JSON.stringify({ url, sourceKind, refreshSchedule: schedule }),
      });
      setUrl('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import URL.');
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshSource = async (id: string) => {
    setError('');
    try {
      await apiRequest(`/api/web-sources/${id}/refresh`, { method: 'POST' });
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh failed.');
    }
  };

  const handleApprove = async (id: string, versionNumber: number, action: 'approved' | 'rejected') => {
    await apiRequest(`/api/web-sources/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ versionNumber, action }),
    });
    setComparing(null);
    onRefresh();
  };

  const handleDelete = async (id: string) => {
    await apiRequest(`/api/web-sources/${id}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="flex-1 overflow-y-auto caseleaf-scroll p-6 lg:p-8 bg-[#F7F8F6]">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-3xl text-[#132E24] font-medium">Website Sources</h1>
          <p className="text-sm text-[#55625B]">
            Import permitted public web pages or XML sitemaps as versioned snapshots. Private and local network addresses are blocked automatically.
          </p>
        </div>

        <form onSubmit={handleImport} className="p-5 bg-white border border-[#E3E7E2] rounded-md space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <input
              required
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.gov.in/circular-2024"
              className="md:col-span-6 px-3 py-2 text-sm border border-[#D4DAD2] rounded-md focus:outline-none focus:border-[#1B4332]"
            />
            <select
              value={sourceKind}
              onChange={(e) => setSourceKind(e.target.value as 'page' | 'sitemap')}
              className="md:col-span-2 px-2.5 py-2 text-xs border border-[#D4DAD2] rounded-md"
            >
              <option value="page">Public page</option>
              <option value="sitemap">XML sitemap</option>
            </select>
            <select
              value={schedule}
              onChange={(e) => setSchedule(e.target.value as 'manual' | 'daily' | 'weekly' | 'monthly')}
              className="md:col-span-2 px-2.5 py-2 text-xs border border-[#D4DAD2] rounded-md"
            >
              <option value="manual">Manual refresh</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
            <button
              type="submit"
              disabled={loading}
              className="md:col-span-2 py-2 px-4 text-xs font-medium bg-[#1B4332] text-white rounded-md hover:bg-[#143326] disabled:opacity-50"
            >
              {loading ? 'Fetching...' : 'Import'}
            </button>
          </div>
          {error && <p role="alert" className="text-xs text-[#8F2424]">{error}</p>}
        </form>

        <div className="space-y-3">
          {webSources.length === 0 ? (
            <div className="p-10 bg-white border border-[#E3E7E2] rounded-md text-center text-sm text-[#55625B]">
              No authorised web sources added to this case yet.
            </div>
          ) : (
            webSources.map((ws) => (
              <div key={ws.id} className="p-5 bg-white border border-[#E3E7E2] rounded-md space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-[#876926] shrink-0" />
                      <h3 className="text-sm font-semibold text-[#132E24] truncate">{ws.title}</h3>
                    </div>
                    <div className="text-xs text-[#55625B] truncate">{ws.url}</div>
                    <div className="text-[11px] text-[#69756E]">
                      {ws.sourceKind} · v{ws.latestVersion} · Schedule: {ws.refreshSchedule} · Status:{' '}
                      <span className="capitalize font-medium text-[#132E24]">{ws.approvalStatus}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {ws.snapshots.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setComparing(ws)}
                        className="py-1 px-2.5 text-xs border border-[#B08D3B] text-[#6E541A] rounded-sm hover:bg-[#FBF7EC]"
                      >
                        Compare versions
                      </button>
                    )}
                    {ws.approvalStatus === 'pending' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleApprove(ws.id, ws.latestVersion, 'approved')}
                          className="inline-flex items-center gap-1 py-1 px-2.5 text-xs bg-[#1B4332] text-white rounded-sm"
                        >
                          <Check className="w-3 h-3" /> Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleApprove(ws.id, ws.latestVersion, 'rejected')}
                          className="inline-flex items-center gap-1 py-1 px-2.5 text-xs border border-[#EBC7C7] text-[#8F2424] rounded-sm"
                        >
                          <X className="w-3 h-3" /> Reject
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRefreshSource(ws.id)}
                      className="p-1.5 text-[#3A4740] hover:bg-[#F2F4F1] rounded-sm"
                      title="Fetch latest snapshot"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(ws.id)}
                      className="p-1.5 text-[#8F2424] hover:bg-[#FDF2F2] rounded-sm"
                      title="Remove source"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {ws.lastError && <p className="text-xs text-[#8F2424]">{ws.lastError}</p>}
                {ws.discoveredUrls && ws.discoveredUrls.length > 0 && (
                  <div className="text-[11px] text-[#55625B]">
                    Discovered {ws.discoveredUrls.length} URL(s) in sitemap XML.
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {comparing && (
        <div className="fixed inset-0 z-50 bg-[#0D2119]/45 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl bg-white border border-[#DCE1DA] rounded-md p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <h2 className="font-display text-2xl text-[#132E24]">Snapshot version comparison</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {comparing.snapshots.slice(-2).map((snap) => (
                <div key={snap.id} className="border border-[#E3E7E2] rounded-md p-3 space-y-2 bg-[#FAFBF9]">
                  <div className="font-semibold text-[#132E24]">
                    v{snap.versionNumber} · {snap.approvalStatus} · {new Date(snap.fetchedAt).toLocaleString()}
                  </div>
                  <p className="whitespace-pre-wrap text-[#2A3730] max-h-80 overflow-y-auto">
                    {snap.extractedText.slice(0, 3000)}
                  </p>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setComparing(null)}
                className="py-1.5 px-4 text-xs border border-[#D4DAD2] rounded-md"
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
