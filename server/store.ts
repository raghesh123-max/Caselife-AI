import fs from 'fs';
import path from 'path';
import type { SafeUser, StoreState, StoredUser, AppSettingsRecord } from './types.js';
import { resolveConfinedPath } from './security.js';

export const DATA_DIR = path.resolve(process.cwd(), '.data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const STORE_FILE = path.resolve(DATA_DIR, 'caseleaf-store.json');

const EMPTY_STATE: StoreState = {
  users: [],
  cases: [],
  collections: [],
  documents: [],
  pages: [],
  chunks: [],
  jobs: [],
  threads: [],
  messages: [],
  savedAnswers: [],
  webSources: [],
  templates: [],
  reports: [],
  settings: [],
};

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

let cachedState: StoreState | null = null;

export function readStore(): StoreState {
  if (cachedState) return cachedState;
  ensureDirs();
  if (!fs.existsSync(STORE_FILE)) {
    cachedState = structuredClone(EMPTY_STATE);
    return cachedState;
  }
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreState>;
    cachedState = {
      ...structuredClone(EMPTY_STATE),
      ...parsed,
    };
    return cachedState;
  } catch {
    cachedState = structuredClone(EMPTY_STATE);
    return cachedState;
  }
}

export function writeStore(state: StoreState): void {
  ensureDirs();
  cachedState = state;
  const tmpFile = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state), 'utf8');
  fs.renameSync(tmpFile, STORE_FILE);
}

export function saveUploadedFile(filename: string, buffer: Buffer): string {
  ensureDirs();
  const safe = `${Date.now()}_${path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const fullPath = resolveConfinedPath(UPLOADS_DIR, safe);
  fs.writeFileSync(fullPath, buffer);
  return safe;
}

export function readUploadedFile(storageFilename: string): Buffer | null {
  try {
    const fullPath = resolveConfinedPath(UPLOADS_DIR, storageFilename);
    if (!fs.existsSync(fullPath)) return null;
    return fs.readFileSync(fullPath);
  } catch {
    return null;
  }
}

export function deleteUploadedFile(storageFilename?: string): void {
  if (!storageFilename) return;
  try {
    const fullPath = resolveConfinedPath(UPLOADS_DIR, storageFilename);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  } catch {
    // ignore cleanup failures
  }
}

export function toSafeUser(user: StoredUser, authMode: 'supabase' | 'local_preview'): SafeUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    preferredLanguage: user.preferredLanguage,
    emailConfirmed: user.emailConfirmed,
    authMode,
    createdAt: user.createdAt,
  };
}

export function isCaseMember(state: StoreState, caseId: string, userId: string): boolean {
  const rec = state.cases.find((c) => c.id === caseId);
  if (!rec) return false;
  return rec.ownerId === userId || rec.members.some((m) => m.userId === userId);
}

export function isCaseOwner(state: StoreState, caseId: string, userId: string): boolean {
  const rec = state.cases.find((c) => c.id === caseId);
  if (!rec) return false;
  return rec.ownerId === userId;
}

export function getOrCreateSettings(state: StoreState, userId: string): AppSettingsRecord {
  let s = state.settings.find((x) => x.userId === userId);
  if (!s) {
    s = {
      userId,
      selectedGeminiModel: 'gemini-helium',
      useLocalSearchOnly: false,
      preferredLanguage: 'English',
      updatedAt: new Date().toISOString(),
    };
    state.settings.push(s);
    writeStore(state);
  }
  return s;
}

/**
 * Purges derived pages, chunks, embeddings, and active jobs for a document immediately.
 */
export function purgeDocumentDerivedData(state: StoreState, documentId: string): void {
  state.pages = state.pages.filter((p) => p.documentId !== documentId);
  state.chunks = state.chunks.filter((c) => c.documentId !== documentId);
  state.jobs = state.jobs.filter((j) => j.documentId !== documentId);
}
