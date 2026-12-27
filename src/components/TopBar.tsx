import React from 'react';
import { PanelLeftOpen, PanelRightOpen, PanelRightClose } from 'lucide-react';
import type { NavSection } from '../types';

interface TopBarProps {
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  caseTitle: string;
  activeSection: NavSection;
  sourceViewerOpen: boolean;
  onToggleSourceViewer: () => void;
  providerLabel: string;
}

const SECTION_LABELS: Record<NavSection, string> = {
  chat: 'Research Chat',
  knowledge: 'Knowledge Base',
  cases: 'Cases',
  saved: 'Saved Answers',
  history: 'History',
  web: 'Website Sources',
  reports: 'Reports',
  settings: 'Settings',
};

export function TopBar({
  sidebarCollapsed,
  onExpandSidebar,
  caseTitle,
  activeSection,
  sourceViewerOpen,
  onToggleSourceViewer,
  providerLabel,
}: TopBarProps) {
  return (
    <header className="h-14 shrink-0 bg-white border-b border-[#E3E7E2] px-4 lg:px-6 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        {sidebarCollapsed && (
          <button
            type="button"
            onClick={onExpandSidebar}
            aria-label="Open sidebar"
            className="p-2 text-[#3A4740] hover:text-[#132E24] hover:bg-[#F2F4F1] rounded-md transition-colors shrink-0"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-[#55625B] truncate max-w-[180px] sm:max-w-[300px]">
            {caseTitle || 'Workspace'}
          </span>
          <span className="text-[#B8C2BC]" aria-hidden="true">/</span>
          <span className="font-medium text-[#132E24] whitespace-nowrap shrink-0">
            {SECTION_LABELS[activeSection]}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-4 shrink-0">
        <span className="hidden sm:inline text-xs text-[#55625B] whitespace-nowrap shrink-0">
          {providerLabel}
        </span>
        <button
          type="button"
          onClick={onToggleSourceViewer}
          className="flex items-center gap-1.5 py-1.5 px-3 text-xs font-medium text-[#132E24] bg-white border border-[#D4DAD2] rounded-md hover:bg-[#F4F7F5] transition-colors whitespace-nowrap shrink-0"
        >
          {sourceViewerOpen ? (
            <PanelRightClose className="w-3.5 h-3.5 text-[#55625B]" />
          ) : (
            <PanelRightOpen className="w-3.5 h-3.5 text-[#55625B]" />
          )}
          <span>Sources</span>
        </button>
      </div>
    </header>
  );
}
