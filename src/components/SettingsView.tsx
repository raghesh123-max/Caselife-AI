import React, { useState } from 'react';
import { CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { syncSettingsToFirestore } from '../lib/firebase';
import type { AppSettings, DiscoveredModel, PublicEnvStatus, ResearchLanguage } from '../types';

interface SettingsViewProps {
  settings: AppSettings | null;
  models: DiscoveredModel[];
  envStatus: PublicEnvStatus | null;
  onRefresh: () => void;
}

export function SettingsView({ settings, models, envStatus, onRefresh }: SettingsViewProps) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; model: string } | null>(null);
  const [error, setError] = useState('');

  const updateSetting = async (patch: Partial<Pick<AppSettings, 'selectedGeminiModel' | 'useLocalSearchOnly' | 'preferredLanguage'>>) => {
    setError('');
    try {
      await apiRequest('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      void syncSettingsToFirestore({
        selectedGeminiModel: patch.selectedGeminiModel ?? settings?.selectedGeminiModel ?? 'gemini-helium',
        useLocalSearchOnly: patch.useLocalSearchOnly ?? Boolean(settings?.useLocalSearchOnly),
        preferredLanguage: patch.preferredLanguage ?? settings?.preferredLanguage ?? 'English',
      }).catch(() => {});
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update settings.');
    }
  };

  const runTestConnection = async () => {
    setTesting(true);
    setError('');
    setTestResult(null);
    try {
      const res = await apiRequest<{ ok: boolean; model: string; message: string }>(
        '/api/settings/test-gemini',
        {
          method: 'POST',
          body: JSON.stringify({ modelId: settings?.selectedGeminiModel || 'gemini-helium' }),
        }
      );
      setTestResult(res);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto caseleaf-scroll p-6 lg:p-8 bg-[#F7F8F6]">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-3xl text-[#132E24] font-medium">Settings &amp; Model Connection</h1>
          <p className="text-sm text-[#55625B]">
            Choose your preferred Gemini model, test server connectivity, or switch to offline Local Search Only. Secret keys are managed exclusively through server environment variables—never in this screen.
          </p>
        </div>

        {error && (
          <div role="alert" className="p-3 bg-[#FDF2F2] border border-[#EBC7C7] text-xs text-[#8F2424] rounded-md">
            {error}
          </div>
        )}

        {/* Gemini Model Discovery & Test */}
        <section className="p-6 bg-white border border-[#E3E7E2] rounded-md space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl text-[#132E24]">Gemini model selection</h2>
            <p className="text-xs text-[#55625B]">
              {envStatus?.geminiConfigured
                ? 'GEMINI_API_KEY is detected on the server. Caseleaf AI uses Gemini by default for grounded legal synthesis.'
                : 'GEMINI_API_KEY is not configured yet on the server. Local passage search remains available without an API key.'}
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="model-select" className="block text-xs font-medium text-[#3A4740]">
              Discovered models
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <select
                id="model-select"
                value={settings?.selectedGeminiModel || 'gemini-helium'}
                onChange={(e) => void updateSetting({ selectedGeminiModel: e.target.value })}
                className="flex-1 min-w-[240px] px-3 py-2 text-sm bg-white border border-[#D4DAD2] rounded-md"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} ({m.id}){m.recommended ? ' — Recommended' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={testing}
                onClick={() => void runTestConnection()}
                className="inline-flex items-center gap-1.5 py-2 px-4 text-xs font-medium bg-[#1B4332] text-white rounded-md hover:bg-[#143326] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
                <span>{testing ? 'Testing...' : 'Test connection'}</span>
              </button>
            </div>
            {models.find((m) => m.id === (settings?.selectedGeminiModel || 'gemini-helium')) && (
              <p className="text-xs text-[#55625B]">
                {models.find((m) => m.id === (settings?.selectedGeminiModel || 'gemini-helium'))!.description}
              </p>
            )}
          </div>

          {(testResult || settings?.lastConnectionCheck) && (
            <div
              className={`flex items-start gap-2.5 p-3.5 rounded-md text-xs border ${
                (testResult || settings?.lastConnectionCheck)?.ok
                  ? 'bg-[#F4F7F5] border-[#BFD1C6] text-[#1B4332]'
                  : 'bg-[#FDF2F2] border-[#EBC7C7] text-[#8F2424]'
              }`}
            >
              {(testResult || settings?.lastConnectionCheck)?.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{(testResult || settings?.lastConnectionCheck)?.message}</span>
            </div>
          )}

          <div className="pt-3 border-t border-[#ECEFEB] flex flex-wrap items-center justify-between gap-4">
            <label className="flex items-center gap-2.5 text-sm text-[#18241E]">
              <input
                type="checkbox"
                checked={Boolean(settings?.useLocalSearchOnly)}
                onChange={(e) => void updateSetting({ useLocalSearchOnly: e.target.checked })}
                className="accent-[#1B4332] w-4 h-4"
              />
              <span>Use Local Search Only (keeps all queries off external AI calls)</span>
            </label>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-[#55625B]">Default language:</span>
              <select
                value={settings?.preferredLanguage || 'English'}
                onChange={(e) => void updateSetting({ preferredLanguage: e.target.value as ResearchLanguage })}
                className="py-1 px-2 border border-[#D4DAD2] rounded-sm"
              >
                <option value="English">English</option>
                <option value="Hindi">Hindi</option>
                <option value="Hinglish">Hinglish</option>
              </select>
            </div>
          </div>
        </section>

        {/* Cloud Status Confirmation */}
        <section className="p-6 bg-white border border-[#E3E7E2] rounded-md space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl text-[#132E24]">Active cloud services</h2>
            <p className="text-xs text-[#55625B]">
              {envStatus?.firebaseConnected
                ? 'Your managed cloud database (Firebase Firestore), Google sign-in, and Gemini AI server connection are active and ready to use.'
                : 'Check the status of each configured service below.'}
            </p>
          </div>
          <div className="border border-[#ECEFEB] rounded-md divide-y divide-[#ECEFEB] text-xs">
            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <span className="font-medium text-[#132E24]">Cloud Database &amp; Google Sign-In (Firebase Firestore)</span>
              <span className={`font-medium ${envStatus?.firebaseConnected ? 'text-[#1B4332]' : 'text-[#876926]'}`}>
                {envStatus?.firebaseConnected ? 'Connected' : 'Not connected'}
              </span>
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <span className="font-medium text-[#132E24]">Gemini AI Analysis &amp; Embeddings (Server)</span>
              <span className={`font-medium ${envStatus?.geminiConfigured ? 'text-[#1B4332]' : 'text-[#876926]'}`}>
                {envStatus?.geminiConfigured ? 'Connected' : 'Not configured'}
              </span>
            </div>
          </div>
        </section>

        {/* Read-only Environment Variable Checklist (exact 4 required Vercel names) */}
        <section className="p-6 bg-white border border-[#E3E7E2] rounded-md space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl text-[#132E24]">Optional Vercel / Supabase migration variables</h2>
            <p className="text-xs text-[#55625B]">
              If you later deploy a separate copy on Vercel with Supabase, set these exact four variables there. Values are never displayed in the browser. See <span className="font-mono">BEGINNER.md</span> and <span className="font-mono">SETUP.sql</span>.
            </p>
          </div>
          <div className="border border-[#ECEFEB] rounded-md divide-y divide-[#ECEFEB]">
            {(envStatus?.variables || []).map((v, i) => (
              <div key={v.name} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono tabular-nums text-[#69756E]">{i + 1}.</span>
                  <span className="font-mono font-medium text-[#132E24] break-all">{v.name}</span>
                  <span className="text-[#69756E]">({v.visibility})</span>
                </div>
                <span className={`font-medium ${v.configured ? 'text-[#1B4332]' : 'text-[#876926]'}`}>
                  {v.configured ? 'Configured' : 'Not configured'}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
