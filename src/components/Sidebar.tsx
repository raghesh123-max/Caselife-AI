import React from 'react';
import {
  BookOpen,
  Briefcase,
  BookmarkCheck,
  Clock,
  FileText,
  FolderOpen,
  Globe,
  LogOut,
  MessageSquarePlus,
  PanelLeftClose,
  Settings,
  MessageSquare,
} from 'lucide-react';
import type { CaseRecord, ChatThread, NavSection, SafeUser } from '../types';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  cases: CaseRecord[];
  activeCaseId: string;
  onSelectCase: (caseId: string) => void;
  onNewResearch: () => void;
  recentThreads: ChatThread[];
  activeThreadId: string | null;
  onOpenThread: (threadId: string) => void;
  selectedDocCount: number;
  user: SafeUser;
  onLogout: () => void;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'chat', label: 'Research Chat', icon: MessageSquare },
  { id: 'knowledge', label: 'Knowledge Base', icon: FolderOpen },
  { id: 'cases', label: 'Cases', icon: Briefcase },
  { id: 'saved', label: 'Saved Answers', icon: BookmarkCheck },
  { id: 'history', label: 'History', icon: Clock },
  { id: 'web', label: 'Website Sources', icon: Globe },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  collapsed,
  onToggleCollapse,
  activeSection,
  onSelectSection,
  cases,
  activeCaseId,
  onSelectCase,
  onNewResearch,
  recentThreads,
  activeThreadId,
  onOpenThread,
  selectedDocCount,
  user,
  onLogout,
}: SidebarProps) {
  if (collapsed) return null;

  return (
    <aside
      aria-label="Workspace navigation"
      className="w-[264px] shrink-0 h-screen bg-[#132E24] text-[#F4F6F4] flex flex-col border-r border-[#1F4537]"
    >
      {/* Brand row */}
      <div className="px-4 h-14 flex items-center justify-between border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 border border-[#C5A252]/70 rounded-sm flex items-center justify-center shrink-0">
            <BookOpen className="w-3.5 h-3.5 text-[#C5A252]" />
          </div>
          <span className="font-display text-lg tracking-tight text-white whitespace-nowrap shrink-0">
            Caseleaf AI
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse sidebar"
          className="p-1.5 text-[#B4C3BC] hover:text-white rounded-sm hover:bg-white/10 transition-colors"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* Case switcher & New Research */}
      <div className="p-4 space-y-3 border-b border-white/10">
        <div className="space-y-1">
          <label htmlFor="case-switcher" className="block text-[11px] font-medium text-[#A9BAB1]">
            Active matter
          </label>
          <select
            id="case-switcher"
            value={activeCaseId}
            onChange={(e) => onSelectCase(e.target.value)}
            className="w-full px-2.5 py-2 text-xs bg-[#0E241C] border border-white/15 rounded-md text-white focus:outline-none focus:border-[#C5A252] truncate"
          >
            {cases.length === 0 && <option value="">No cases yet</option>}
            {cases.map((c) => (
              <option key={c.id} value={c.id} className="bg-[#132E24] text-white">
                {c.title}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={onNewResearch}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium bg-[#C5A252] text-[#0D2119] rounded-md hover:bg-[#D4B363] transition-colors whitespace-nowrap shrink-0"
        >
          <MessageSquarePlus className="w-3.5 h-3.5" />
          <span>New research</span>
        </button>

        <div className="text-[11px] text-[#B4C3BC] tabular-nums">
          {selectedDocCount} source{selectedDocCount === 1 ? '' : 's'} selected for answers
        </div>
      </div>

      {/* Main navigation */}
      <nav className="flex-1 overflow-y-auto caseleaf-scroll-dark px-2.5 py-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-[13px] rounded-md transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#1D4335] text-white font-medium border border-[#C5A252]/40'
                  : 'text-[#C8D4CE] hover:text-white hover:bg-white/5 border border-transparent'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#C5A252]' : 'text-[#9FB2A8]'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}

        {recentThreads.length > 0 && (
          <div className="pt-5 px-2 space-y-1">
            <div className="text-[11px] font-medium text-[#95A89E] pb-1">Recent research</div>
            {recentThreads.slice(0, 6).map((thr) => (
              <button
                key={thr.id}
                type="button"
                onClick={() => onOpenThread(thr.id)}
                className={`w-full text-left px-2.5 py-1.5 text-xs rounded-sm truncate transition-colors ${
                  activeSection === 'chat' && activeThreadId === thr.id
                    ? 'bg-white/10 text-white font-medium'
                    : 'text-[#B8C7C0] hover:text-white hover:bg-white/5'
                }`}
              >
                {thr.title}
              </button>
            ))}
          </div>
        )}
      </nav>

      {/* Account footer */}
      <div className="p-3.5 border-t border-white/10 space-y-2.5">
        <div className="min-w-0">
          <div className="text-xs font-medium text-white truncate">{user.fullName}</div>
          <div className="text-[11px] text-[#A9BAB1] truncate">
            {user.email} · {user.authMode === 'firebase' ? 'Firebase' : user.authMode === 'supabase' ? 'Supabase' : 'Local preview'}
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 py-1.5 px-3 text-xs text-[#C8D4CE] border border-white/15 rounded-md hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign out</span>
        </button>
      </div>
    </aside>
  );
}
