/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { apiRequest, setAuthToken } from './lib/api';
import {
  auth,
  syncSavedAnswerToFirestore,
  syncUserProfileToFirestore,
  testConnection,
} from './lib/firebase';
import { AuthScreen } from './components/AuthScreen';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { ChatWorkspace } from './components/ChatWorkspace';
import { SourceViewer } from './components/SourceViewer';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { CasesView } from './components/CasesView';
import { HistoryView, SavedAnswersView } from './components/HistoryAndSavedView';
import { WebSourcesView } from './components/WebSourcesView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import type {
  AppSettings,
  CaseRecord,
  ChatMessage,
  ChatThread,
  CollectionRecord,
  CustomTemplate,
  DiscoveredModel,
  DocumentRecord,
  IngestionJob,
  NavSection,
  PublicEnvStatus,
  ResearchLanguage,
  ResearchMode,
  ResearchReport,
  SafeUser,
  SavedAnswer,
  VerifiedCitation,
  WebSourceRecord,
} from './types';

export default function App() {
  const [envStatus, setEnvStatus] = useState<PublicEnvStatus | null>(null);
  const [models, setModels] = useState<DiscoveredModel[]>([]);
  const [user, setUser] = useState<SafeUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sourceViewerOpen, setSourceViewerOpen] = useState(true);
  const [activeSection, setActiveSection] = useState<NavSection>('chat');

  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<string>('');
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [jobs, setJobs] = useState<IngestionJob[]>([]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([]);
  const [webSources, setWebSources] = useState<WebSourceRecord[]>([]);
  const [reports, setReports] = useState<ResearchReport[]>([]);
  const [templates, setTemplates] = useState<CustomTemplate[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const [mode, setMode] = useState<ResearchMode>('research');
  const [language, setLanguage] = useState<ResearchLanguage>('English');
  const [customTemplateId, setCustomTemplateId] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');

  const [activeCitation, setActiveCitation] = useState<VerifiedCitation | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  // Load public server status on boot (no secrets) and verify Firestore connectivity
  useEffect(() => {
    void testConnection();
    apiRequest<PublicEnvStatus & { models: DiscoveredModel[] }>('/api/status')
      .then((res) => {
        setEnvStatus(res);
        setModels(res.models || []);
      })
      .catch(() => {
        // leave null
      });
  }, []);

  // Restore Firebase Google session across page reloads without overriding local preview sign-ins
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          setAuthToken(idToken);
          const safeUser: SafeUser = {
            id: fbUser.uid,
            email: fbUser.email || '',
            fullName: fbUser.displayName || fbUser.email?.split('@')[0] || 'Researcher',
            role: 'researcher',
            preferredLanguage: 'English',
            emailConfirmed: fbUser.emailVerified,
            authMode: 'firebase',
            createdAt: new Date().toISOString(),
          };
          setUser(safeUser);
          void syncUserProfileToFirestore(safeUser).catch(() => {});
        } catch {
          // leave existing state unchanged if token refresh fails transiently
        }
      } else {
        setUser((prev) => {
          if (prev?.authMode === 'firebase') {
            setAuthToken(null);
            return null;
          }
          return prev;
        });
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  // Keep Firebase ID token fresh in memory before expiry
  useEffect(() => {
    if (user?.authMode !== 'firebase') return;
    const refresh = () => {
      const current = auth.currentUser;
      if (current) {
        current
          .getIdToken(false)
          .then((token) => setAuthToken(token))
          .catch(() => {});
      }
    };
    const interval = setInterval(refresh, 45 * 60 * 1000);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', refresh);
    };
  }, [user?.authMode]);

  const loadSettingsAndTemplates = useCallback(async () => {
    if (!user) return;
    const [sRes, tRes] = await Promise.all([
      apiRequest<{ settings: AppSettings; models: DiscoveredModel[]; envStatus: PublicEnvStatus }>('/api/settings'),
      apiRequest<{ templates: CustomTemplate[] }>('/api/templates'),
    ]);
    setSettings(sRes.settings);
    setModels(sRes.models);
    setEnvStatus(sRes.envStatus);
    setLanguage(sRes.settings.preferredLanguage || 'English');
    setTemplates(tRes.templates);
  }, [user]);

  const loadCases = useCallback(
    async (preferId?: string) => {
      if (!user) return;
      const res = await apiRequest<{ cases: CaseRecord[] }>('/api/cases');
      setCases(res.cases);
      if (preferId && res.cases.some((c) => c.id === preferId)) {
        setActiveCaseId(preferId);
      } else if (!res.cases.some((c) => c.id === activeCaseId)) {
        setActiveCaseId(res.cases[0]?.id || '');
      }
    },
    [user, activeCaseId]
  );

  const loadCaseData = useCallback(
    async (caseId: string) => {
      if (!user || !caseId) return;
      const [kRes, thRes, savRes, webRes, rptRes] = await Promise.all([
        apiRequest<{ collections: CollectionRecord[]; documents: DocumentRecord[]; jobs: IngestionJob[] }>(
          `/api/cases/${caseId}/knowledge`
        ),
        apiRequest<{ threads: ChatThread[] }>(`/api/cases/${caseId}/threads`),
        apiRequest<{ savedAnswers: SavedAnswer[] }>(`/api/saved-answers?caseId=${encodeURIComponent(caseId)}`),
        apiRequest<{ webSources: WebSourceRecord[] }>(`/api/cases/${caseId}/web-sources`),
        apiRequest<{ reports: ResearchReport[] }>(`/api/cases/${caseId}/reports`),
      ]);
      setCollections(kRes.collections);
      setDocuments(kRes.documents);
      setJobs(kRes.jobs);
      setThreads(thRes.threads);
      setSavedAnswers(savRes.savedAnswers);
      setWebSources(webRes.webSources);
      setReports(rptRes.reports);
    },
    [user]
  );

  useEffect(() => {
    if (user) {
      void loadCases();
      void loadSettingsAndTemplates();
    }
  }, [user]);

  useEffect(() => {
    if (user && activeCaseId) {
      setActiveThreadId(null);
      setMessages([]);
      setActiveCitation(null);
      setPreviewDocId(null);
      void loadCaseData(activeCaseId);
    }
  }, [user, activeCaseId, loadCaseData]);

  // Poll gently while background ingestion jobs are still processing
  useEffect(() => {
    const hasPending = documents.some(
      (d) => d.status === 'queued' || d.status === 'extracting' || d.status === 'cleaning' || d.status === 'indexing'
    );
    if (!user || !activeCaseId || !hasPending) return;
    const timer = setTimeout(() => {
      void loadCaseData(activeCaseId);
    }, 1400);
    return () => clearTimeout(timer);
  }, [documents, user, activeCaseId, loadCaseData]);

  const handleOpenThread = async (threadId: string) => {
    const res = await apiRequest<{ thread: ChatThread; messages: ChatMessage[] }>(`/api/threads/${threadId}`);
    setActiveThreadId(res.thread.id);
    setMessages(res.messages);
    setMode(res.thread.mode);
    setLanguage(res.thread.language);
    setActiveSection('chat');
  };

  const handleNewResearch = () => {
    setActiveThreadId(null);
    setMessages([]);
    setActiveCitation(null);
    setChatError('');
    setActiveSection('chat');
  };

  const handleToggleDocSelected = async (docId: string, selected: boolean) => {
    await apiRequest(`/api/documents/${docId}`, {
      method: 'PATCH',
      body: JSON.stringify({ isSelected: selected }),
    });
    if (activeCaseId) void loadCaseData(activeCaseId);
  };

  const handleSendQuestion = async (question: string, options?: { forceLocal?: boolean }) => {
    if (!activeCaseId) {
      setChatError('Create or open a case first.');
      return;
    }
    setChatLoading(true);
    setChatError('');
    const selectedDocumentIds = documents
      .filter((d) => d.isSelected && !d.isDisabled && d.status === 'ready')
      .map((d) => d.id);

    try {
      const res = await apiRequest<{
        thread: ChatThread;
        userMessage: ChatMessage;
        assistantMessage: ChatMessage;
      }>('/api/chat/ask', {
        method: 'POST',
        body: JSON.stringify({
          caseId: activeCaseId,
          threadId: activeThreadId || undefined,
          question,
          mode,
          language,
          selectedDocumentIds,
          customTemplateId: mode === 'custom' ? customTemplateId || undefined : undefined,
          forceLocalSearch: options?.forceLocal,
        }),
      });
      setActiveThreadId(res.thread.id);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      if (res.assistantMessage.citations?.[0]) {
        setActiveCitation(res.assistantMessage.citations[0]);
      }
      void loadCaseData(activeCaseId);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to answer right now.');
    } finally {
      setChatLoading(false);
    }
  };

  const handleEditMessage = async (messageId: string, content: string) => {
    await apiRequest(`/api/messages/${messageId}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    });
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, content } : m)));
  };

  const handleRetryMessage = (messageId: string) => {
    const target = messages.find((m) => m.id === messageId && m.role === 'user');
    if (target) void handleSendQuestion(target.content);
  };

  const handleDeleteMessage = async (messageId: string) => {
    await apiRequest(`/api/messages/${messageId}`, { method: 'DELETE' });
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
  };

  const handleSaveAnswer = async (msg: ChatMessage) => {
    if (!activeCaseId) return;
    const res = await apiRequest<{ savedAnswer: SavedAnswer }>('/api/saved-answers', {
      method: 'POST',
      body: JSON.stringify({
        caseId: activeCaseId,
        messageId: msg.id,
        title: (msg.summaryLead || msg.content).slice(0, 72),
        content: msg.summaryLead || msg.content,
        citations: msg.citations || [],
      }),
    });
    if (user?.authMode === 'firebase' && res.savedAnswer) {
      void syncSavedAnswerToFirestore({
        caseId: activeCaseId,
        answerId: res.savedAnswer.id,
        title: res.savedAnswer.title,
        content: res.savedAnswer.content,
        citationCount: res.savedAnswer.citations?.length || 0,
      }).catch(() => {});
    }
    void loadCaseData(activeCaseId);
  };

  const handleSearchHistory = async (q: string) => {
    if (!activeCaseId) return;
    const res = await apiRequest<{ threads: ChatThread[] }>(
      `/api/cases/${activeCaseId}/threads?q=${encodeURIComponent(q)}`
    );
    setThreads(res.threads);
  };

  const handleDeleteThread = async (threadId: string) => {
    await apiRequest(`/api/threads/${threadId}`, { method: 'DELETE' });
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
      setMessages([]);
    }
    if (activeCaseId) void loadCaseData(activeCaseId);
  };

  const handleLogout = async () => {
    if (user?.authMode === 'firebase') {
      try {
        await signOut(auth);
      } catch {
        // ignore
      }
    } else {
      try {
        await apiRequest('/api/auth/logout', { method: 'POST' });
      } catch {
        // ignore
      }
    }
    setAuthToken(null);
    setUser(null);
    setCases([]);
    setActiveCaseId('');
    setMessages([]);
    setActiveThreadId(null);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-[#F7F8F6] text-[#132E24]">
        <div className="text-sm text-[#55625B]">Opening Caseleaf AI workspace…</div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen envStatus={envStatus} onAuthenticated={(u) => setUser(u)} />;
  }

  const activeCase = cases.find((c) => c.id === activeCaseId);
  const selectedDocCount = documents.filter((d) => d.isSelected && !d.isDisabled && d.status === 'ready').length;
  const providerNotice = settings?.useLocalSearchOnly
    ? 'Local Search Only mode is enabled in Settings. Answers display verbatim excerpts without calling Gemini.'
    : !envStatus?.geminiConfigured
      ? 'GEMINI_API_KEY is not configured on the server yet. Queries run local passage search until connected.'
      : '';

  const providerLabel = settings?.useLocalSearchOnly
    ? 'Local search'
    : envStatus?.geminiConfigured
      ? settings?.selectedGeminiModel || 'gemini-helium'
      : 'Gemini unavailable · Local search';

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#F7F8F6] text-[#18241E]">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(true)}
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        cases={cases}
        activeCaseId={activeCaseId}
        onSelectCase={setActiveCaseId}
        onNewResearch={handleNewResearch}
        recentThreads={threads}
        activeThreadId={activeThreadId}
        onOpenThread={(id) => void handleOpenThread(id)}
        selectedDocCount={selectedDocCount}
        user={user}
        onLogout={() => void handleLogout()}
      />

      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <TopBar
          sidebarCollapsed={sidebarCollapsed}
          onExpandSidebar={() => setSidebarCollapsed(false)}
          caseTitle={activeCase?.title || 'Select a matter'}
          activeSection={activeSection}
          sourceViewerOpen={sourceViewerOpen}
          onToggleSourceViewer={() => setSourceViewerOpen((v) => !v)}
          providerLabel={providerLabel}
        />

        <main className="flex-1 flex min-h-0 overflow-hidden">
          {activeSection === 'chat' && (
            <ChatWorkspace
              messages={messages}
              documents={documents}
              templates={templates}
              mode={mode}
              language={language}
              customTemplateId={customTemplateId}
              loading={chatLoading}
              error={chatError}
              providerNotice={providerNotice}
              onChangeMode={setMode}
              onChangeLanguage={setLanguage}
              onChangeTemplate={setCustomTemplateId}
              onToggleDocSelected={(id, sel) => void handleToggleDocSelected(id, sel)}
              onSend={(q, opts) => void handleSendQuestion(q, opts)}
              onEditMessage={(id, c) => void handleEditMessage(id, c)}
              onRetryMessage={handleRetryMessage}
              onDeleteMessage={(id) => void handleDeleteMessage(id)}
              onSaveAnswer={(m) => void handleSaveAnswer(m)}
              onOpenCitation={(cit) => {
                setActiveCitation(cit);
                setPreviewDocId(cit.documentId);
                setSourceViewerOpen(true);
              }}
              onGoToUpload={() => setActiveSection('knowledge')}
            />
          )}

          {activeSection === 'knowledge' && (
            <KnowledgeBaseView
              caseId={activeCaseId}
              collections={collections}
              documents={documents}
              jobs={jobs}
              onRefresh={() => void loadCaseData(activeCaseId)}
              onPreviewDocument={(docId) => {
                setActiveCitation(null);
                setPreviewDocId(docId);
                setSourceViewerOpen(true);
              }}
            />
          )}

          {activeSection === 'cases' && (
            <CasesView
              cases={cases}
              activeCaseId={activeCaseId}
              currentUserId={user.id}
              onSelectCase={(id) => {
                setActiveCaseId(id);
                setActiveSection('chat');
              }}
              onRefresh={(preferId) => void loadCases(preferId)}
            />
          )}

          {activeSection === 'saved' && (
            <SavedAnswersView
              caseId={activeCaseId}
              savedAnswers={savedAnswers}
              onDelete={async (id) => {
                await apiRequest(`/api/saved-answers/${id}`, { method: 'DELETE' });
                void loadCaseData(activeCaseId);
              }}
            />
          )}

          {activeSection === 'history' && (
            <HistoryView
              threads={threads}
              onSearch={(q) => void handleSearchHistory(q)}
              onOpenThread={(id) => void handleOpenThread(id)}
              onDeleteThread={(id) => void handleDeleteThread(id)}
            />
          )}

          {activeSection === 'web' && (
            <WebSourcesView
              caseId={activeCaseId}
              webSources={webSources}
              onRefresh={() => void loadCaseData(activeCaseId)}
            />
          )}

          {activeSection === 'reports' && (
            <ReportsView
              caseId={activeCaseId}
              caseTitle={activeCase?.title || ''}
              messages={messages}
              reports={reports}
              templates={templates}
              onRefresh={() => {
                void loadCaseData(activeCaseId);
                void loadSettingsAndTemplates();
              }}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              settings={settings}
              models={models}
              envStatus={envStatus}
              onRefresh={() => void loadSettingsAndTemplates()}
            />
          )}

          <SourceViewer
            open={sourceViewerOpen}
            onClose={() => setSourceViewerOpen(false)}
            citation={activeCitation}
            activeDocumentId={previewDocId}
          />
        </main>
      </div>
    </div>
  );
}
