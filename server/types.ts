export type UserRole = 'lawyer' | 'student' | 'researcher' | 'admin';
export type ResearchLanguage = 'English' | 'Hindi' | 'Hinglish';
export type ResearchMode =
  | 'research'
  | 'agreement_review'
  | 'legal_risks'
  | 'student_explanation'
  | 'timeline'
  | 'opposing_arguments'
  | 'custom';

export type DocKind =
  | 'agreement'
  | 'legislation'
  | 'judgment'
  | 'case_record'
  | 'correspondence'
  | 'invoice'
  | 'spreadsheet'
  | 'web'
  | 'media'
  | 'note';

export type DocStatus =
  | 'queued'
  | 'extracting'
  | 'cleaning'
  | 'indexing'
  | 'ready'
  | 'failed'
  | 'disabled';

export type ClaimKind =
  | 'allegation'
  | 'finding'
  | 'obligation'
  | 'optional_service'
  | 'target'
  | 'proposal'
  | 'statute'
  | 'fact'
  | 'uncertain';

export interface StoredUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  preferredLanguage: ResearchLanguage;
  emailConfirmed: boolean;
  passwordSalt: string;
  passwordHash: string;
  resetTokenHash?: string;
  resetTokenExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SafeUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  preferredLanguage: ResearchLanguage;
  emailConfirmed: boolean;
  authMode: 'firebase' | 'supabase' | 'local_preview';
  createdAt: string;
}

export interface CaseMember {
  userId: string;
  email: string;
  memberRole: 'owner' | 'editor' | 'viewer';
  addedAt: string;
}

export interface CaseRecord {
  id: string;
  ownerId: string;
  title: string;
  referenceCode: string;
  jurisdiction: string;
  courtOrForum: string;
  caseType: string;
  description: string;
  isSample: boolean;
  members: CaseMember[];
  createdAt: string;
  updatedAt: string;
}

export interface CollectionRecord {
  id: string;
  caseId: string;
  name: string;
  description: string;
  createdBy: string;
  createdAt: string;
}

export interface UncertaintyFlag {
  term: string;
  reason: string;
  suggestion?: string;
}

export interface BoundingBox {
  label: string;
  text: string;
  x: number; // percentage 0..100
  y: number;
  w: number;
  h: number;
}

export interface DocumentPage {
  id: string;
  documentId: string;
  caseId: string;
  versionNumber: number;
  pageNumber: number;
  rawText: string;
  cleanedText: string;
  ocrSource: 'native' | 'gemini_vision' | 'manual_correction' | 'transcript';
  qualityScore: number;
  hasPreciseCoords: boolean;
  boundingBoxes: BoundingBox[];
  uncertaintyFlags: UncertaintyFlag[];
  suppressedNoise: string[];
  mediaStartSec?: number;
  mediaEndSec?: number;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  caseId: string;
  versionNumber: number;
  pageNumber: number;
  chunkIndex: number;
  docKind: DocKind;
  jurisdiction: string;
  documentDate?: string;
  clauseRef: string;
  isProvisoOrException: boolean;
  hasNegation: boolean;
  startOffset: number;
  endOffset: number;
  mediaTimestamp?: string;
  content: string;
  contextWindow: string;
  embedding?: number[];
}

export interface DocumentVersion {
  versionNumber: number;
  note: string;
  storageFilename?: string;
  createdBy: string;
  createdAt: string;
}

export interface DocumentRecord {
  id: string;
  caseId: string;
  collectionId?: string;
  uploadedBy: string;
  title: string;
  originalFilename: string;
  storageFilename?: string;
  mimeType: string;
  fileSizeBytes: number;
  contentHash: string;
  duplicateOfId?: string;
  docKind: DocKind;
  jurisdiction: string;
  documentDate?: string;
  tags: string[];
  currentVersion: number;
  versions: DocumentVersion[];
  pageCount: number;
  status: DocStatus;
  progressPct: number;
  lastError?: string;
  isDisabled: boolean;
  isSelected: boolean;
  hasUncertaintyFlags: boolean;
  uncertaintyNotes: string[];
  sourceUrl?: string;
  mediaDurationSec?: number;
  createdAt: string;
  updatedAt: string;
}

export interface IngestionJob {
  id: string;
  caseId: string;
  documentId: string;
  jobType: 'ingest' | 'reprocess' | 'embed_batch' | 'web_refresh';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  attempts: number;
  maxAttempts: number;
  cursorOffset: number;
  batchSize: number;
  totalItems: number;
  processedItems: number;
  lastError?: string;
  nextRunAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface VerifiedCitation {
  id: string;
  evidenceLabel: string;
  documentId: string;
  documentTitle: string;
  docKind: DocKind;
  chunkId: string;
  versionNumber: number;
  pageNumber: number;
  startOffset: number;
  endOffset: number;
  mediaTimestamp?: string;
  sourceUrl?: string;
  quote: string;
  claimText: string;
  claimType: ClaimKind;
  verified: boolean;
  hasPreciseCoords: boolean;
  precisionNote: string;
}

export interface StructuredFinding {
  heading: string;
  claimKind: ClaimKind;
  summary: string;
  details: string[];
  citationLabels: string[];
}

export interface ComparisonRow {
  topic: string;
  sourceA: string;
  sourceB: string;
  note: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  caseId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  summaryLead?: string;
  findings?: StructuredFinding[];
  comparisonTable?: ComparisonRow[];
  citations?: VerifiedCitation[];
  gaps?: string[];
  contraryNotes?: string[];
  provider?: 'gemini' | 'local';
  modelUsed?: string;
  createdAt: string;
}

export interface ChatThread {
  id: string;
  caseId: string;
  userId: string;
  title: string;
  mode: ResearchMode;
  language: ResearchLanguage;
  selectedDocumentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SavedAnswer {
  id: string;
  caseId: string;
  userId: string;
  messageId?: string;
  title: string;
  content: string;
  tags: string[];
  citations: VerifiedCitation[];
  createdAt: string;
}

export interface WebSnapshot {
  id: string;
  webSourceId: string;
  versionNumber: number;
  contentHash: string;
  extractedText: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  fetchedAt: string;
}

export interface WebSourceRecord {
  id: string;
  caseId: string;
  createdBy: string;
  url: string;
  title: string;
  sourceKind: 'page' | 'sitemap';
  refreshSchedule: 'manual' | 'daily' | 'weekly' | 'monthly';
  approvalStatus: 'pending' | 'approved' | 'rejected';
  latestVersion: number;
  linkedDocumentId?: string;
  discoveredUrls?: string[];
  snapshots: WebSnapshot[];
  lastFetchedAt?: string;
  lastError?: string;
  createdAt: string;
}

export interface CustomTemplate {
  id: string;
  userId: string;
  name: string;
  description: string;
  instructions: string;
  createdAt: string;
}

export interface ResearchReport {
  id: string;
  caseId: string;
  userId: string;
  title: string;
  reportType: ResearchMode;
  contentMarkdown: string;
  citations: VerifiedCitation[];
  createdAt: string;
}

export interface AppSettingsRecord {
  userId: string;
  selectedGeminiModel: string;
  useLocalSearchOnly: boolean;
  preferredLanguage: ResearchLanguage;
  lastConnectionCheck?: {
    ok: boolean;
    model: string;
    message: string;
    checkedAt: string;
  };
  updatedAt: string;
}

export interface StoreState {
  users: StoredUser[];
  cases: CaseRecord[];
  collections: CollectionRecord[];
  documents: DocumentRecord[];
  pages: DocumentPage[];
  chunks: DocumentChunk[];
  jobs: IngestionJob[];
  threads: ChatThread[];
  messages: ChatMessage[];
  savedAnswers: SavedAnswer[];
  webSources: WebSourceRecord[];
  templates: CustomTemplate[];
  reports: ResearchReport[];
  settings: AppSettingsRecord[];
}
