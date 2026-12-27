import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import * as cheerio from 'cheerio';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { getEnvConfig, getPublicEnvStatus } from './server/config.js';
import {
  AVAILABLE_GEMINI_MODELS,
  formatGeminiError,
  generateCitedGeminiAnswer,
  generateEmbedding,
  testGeminiConnection,
  validateModelSelection,
} from './server/gemini.js';
import {
  MAX_UPLOAD_BYTES,
  createExpiringDownloadToken,
  fetchPublicUrlSafely,
  generateOpaqueToken,
  hashPassword,
  issueSessionToken,
  revokeSessionToken,
  sha256,
  validateUploadFile,
  verifyExpiringDownloadToken,
  verifyPassword,
  verifySessionToken,
} from './server/security.js';
import { createSupabaseSignedDownload, createSupabaseUserClient, getSupabaseAdmin, verifySupabaseJwt } from './server/supabase.js';
import { verifyFirebaseIdToken } from './server/firebaseAuth.js';
import {
  deleteUploadedFile,
  getOrCreateSettings,
  isCaseMember,
  isCaseOwner,
  purgeDocumentDerivedData,
  readStore,
  readUploadedFile,
  saveUploadedFile,
  toSafeUser,
  writeStore,
} from './server/store.js';
import { buildSampleCaseBundle } from './server/sampleCase.js';
import { buildLocalSearchAnswer, retrieveHybridEvidence } from './server/retrieval.js';
import { enqueueIngestionJob, resumePendingJobsOnBoot } from './server/jobs.js';
import { chunkPagesIntoEvidence, classifyDocument, cleanPageText, extractDocumentDate } from './server/parser.js';
import { exportReportAsDocx, exportReportAsPdf } from './server/exports.js';
import type { ChatMessage, ChatThread, DocumentRecord, ResearchLanguage, ResearchMode, SafeUser, WebSourceRecord } from './server/types.js';

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

interface AuthedRequest extends Request {
  user?: SafeUser;
  authToken?: string;
}

function extractBearer(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim() || undefined;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }

  const env = getEnvConfig();
  if (env.hasSupabaseFull) {
    const sbUser = await verifySupabaseJwt(token);
    if (sbUser) {
      req.user = {
        id: sbUser.id,
        email: sbUser.email,
        fullName: sbUser.fullName || sbUser.email.split('@')[0],
        role: 'researcher',
        preferredLanguage: 'English',
        emailConfirmed: sbUser.emailConfirmed,
        authMode: 'supabase',
        createdAt: new Date().toISOString(),
      };
      req.authToken = token;
      next();
      return;
    }
  }

  // Cryptographically verify Firebase Auth ID token (zero IAM needed)
  if (token.split('.').length === 3) {
    const fbUser = await verifyFirebaseIdToken(token);
    if (fbUser) {
      const state = readStore();
      const userHasAnyCase = state.cases.some((c) => c.ownerId === fbUser.uid);
      if (!userHasAnyCase) {
        const sample = buildSampleCaseBundle(fbUser.uid, fbUser.email);
        state.cases.push(sample.caseRecord);
        state.collections.push(...sample.collections);
        state.documents.push(...sample.documents);
        state.pages.push(...sample.pages);
        state.chunks.push(...sample.chunks);
        state.jobs.push(...sample.jobs);
        writeStore(state);
      }
      req.user = {
        id: fbUser.uid,
        email: fbUser.email,
        fullName: fbUser.fullName,
        role: 'researcher',
        preferredLanguage: 'English',
        emailConfirmed: fbUser.emailVerified,
        authMode: 'firebase',
        createdAt: new Date().toISOString(),
      };
      req.authToken = token;
      next();
      return;
    }
  }

  const userId = verifySessionToken(token);
  if (!userId) {
    res.status(401).json({ error: 'Your session expired. Please sign in again.' });
    return;
  }
  const state = readStore();
  const user = state.users.find((u) => u.id === userId);
  if (!user) {
    res.status(401).json({ error: 'Account not found.' });
    return;
  }
  req.user = toSafeUser(user, 'local_preview');
  req.authToken = token;
  next();
}

// ============================================================================
// Health & Public Status (NEVER exposes secret values)
// ============================================================================
app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    ...getPublicEnvStatus(),
    models: AVAILABLE_GEMINI_MODELS,
  });
});

// ============================================================================
// Auth Routes (Supabase live when configured; scrypt local preview otherwise)
// ============================================================================
const registerSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  fullName: z.string().trim().min(1).max(120),
  role: z.enum(['lawyer', 'student', 'researcher']).optional(),
});

app.post('/api/auth/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
    return;
  }
  const email = parsed.data.email.toLowerCase().trim();
  const env = getEnvConfig();

  if (env.hasSupabaseFull) {
    const sb = createSupabaseUserClient();
    const redirectTo = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const { data, error } = await sb!.auth.signUp({
      email,
      password: parsed.data.password,
      options: {
        emailRedirectTo: redirectTo,
        data: { full_name: parsed.data.fullName, role: parsed.data.role || 'researcher' },
      },
    });
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.status(201).json({
      requiresConfirmation: !data.session,
      message: data.session
        ? 'Account created.'
        : 'Registration successful. Please confirm your email using the link sent via Supabase Auth.',
      token: data.session?.access_token || null,
      user: data.user
        ? {
            id: data.user.id,
            email: data.user.email || email,
            fullName: parsed.data.fullName,
            role: parsed.data.role || 'researcher',
            preferredLanguage: 'English',
            emailConfirmed: Boolean(data.user.email_confirmed_at),
            authMode: 'supabase',
            createdAt: new Date().toISOString(),
          }
        : null,
    });
    return;
  }

  const state = readStore();
  if (state.users.some((u) => u.email === email)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  const { salt, hash } = hashPassword(parsed.data.password);
  const now = new Date().toISOString();
  const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
  state.users.push({
    id: userId,
    email,
    fullName: parsed.data.fullName,
    role: parsed.data.role || 'researcher',
    preferredLanguage: 'English',
    emailConfirmed: true,
    passwordSalt: salt,
    passwordHash: hash,
    createdAt: now,
    updatedAt: now,
  });

  // Provision an isolated fictional sample case for each new user so beginners can start immediately
  const sample = buildSampleCaseBundle(userId, email);
  state.cases.push(sample.caseRecord);
  state.collections.push(...sample.collections);
  state.documents.push(...sample.documents);
  state.pages.push(...sample.pages);
  state.chunks.push(...sample.chunks);
  state.jobs.push(...sample.jobs);

  writeStore(state);
  const token = issueSessionToken(userId);
  const safeUser = toSafeUser(state.users[state.users.length - 1], 'local_preview');

  res.status(201).json({
    requiresConfirmation: false,
    message: 'Local preview account created with an isolated sample case.',
    token,
    user: safeUser,
  });
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

app.post('/api/auth/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }
  const email = parsed.data.email.toLowerCase().trim();
  const env = getEnvConfig();

  if (env.hasSupabaseFull) {
    const sb = createSupabaseUserClient();
    const { data, error } = await sb!.auth.signInWithPassword({ email, password: parsed.data.password });
    if (error || !data.session || !data.user) {
      res.status(401).json({ error: error?.message || 'Invalid email or password.' });
      return;
    }
    res.json({
      token: data.session.access_token,
      user: {
        id: data.user.id,
        email: data.user.email || email,
        fullName: (data.user.user_metadata?.full_name as string) || email.split('@')[0],
        role: (data.user.user_metadata?.role as 'lawyer' | 'student' | 'researcher') || 'researcher',
        preferredLanguage: 'English',
        emailConfirmed: Boolean(data.user.email_confirmed_at),
        authMode: 'supabase',
        createdAt: data.user.created_at,
      },
    });
    return;
  }

  const state = readStore();
  const user = state.users.find((u) => u.email === email);
  if (!user || !verifyPassword(parsed.data.password, user.passwordSalt, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = issueSessionToken(user.id);
  res.json({ token, user: toSafeUser(user, 'local_preview') });
});

app.post('/api/auth/logout', (req: AuthedRequest, res) => {
  revokeSessionToken(extractBearer(req));
  res.json({ ok: true });
});

app.post('/api/auth/reset-request', async (req, res) => {
  const emailSchema = z.object({ email: z.string().email() });
  const parsed = emailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  const email = parsed.data.email.toLowerCase().trim();
  const env = getEnvConfig();
  if (env.hasSupabaseFull) {
    const sb = createSupabaseUserClient();
    const redirectTo = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    await sb!.auth.resetPasswordForEmail(email, { redirectTo });
    res.json({ message: 'If that account exists, a password reset link has been sent to your email.' });
    return;
  }
  const state = readStore();
  const user = state.users.find((u) => u.email === email);
  if (!user) {
    res.json({ message: 'If that account exists, reset instructions are prepared.' });
    return;
  }
  const rawToken = generateOpaqueToken(16);
  user.resetTokenHash = sha256(rawToken);
  user.resetTokenExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  writeStore(state);
  res.json({
    message: 'Local preview mode: copy this temporary reset code to choose a new password (live email links activate once Supabase is configured).',
    simulatedResetToken: rawToken,
  });
});

app.post('/api/auth/reset-confirm', (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    resetToken: z.string().min(8),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset details.' });
    return;
  }
  const state = readStore();
  const user = state.users.find((u) => u.email === parsed.data.email.toLowerCase().trim());
  if (!user || !user.resetTokenHash || !user.resetTokenExpiresAt) {
    res.status(400).json({ error: 'Invalid or expired reset code.' });
    return;
  }
  if (new Date(user.resetTokenExpiresAt).getTime() < Date.now() || sha256(parsed.data.resetToken) !== user.resetTokenHash) {
    res.status(400).json({ error: 'Invalid or expired reset code.' });
    return;
  }
  const { salt, hash } = hashPassword(parsed.data.newPassword);
  user.passwordSalt = salt;
  user.passwordHash = hash;
  user.resetTokenHash = undefined;
  user.resetTokenExpiresAt = undefined;
  user.updatedAt = new Date().toISOString();
  writeStore(state);
  res.json({ ok: true, message: 'Password updated. You can now sign in.' });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// ============================================================================
// Expiring Signed Download Endpoint (no auth header required, HMAC-verified & short TTL)
// ============================================================================
app.get('/api/downloads/:token', (req, res) => {
  const token = req.params.token;
  const verified = verifyExpiringDownloadToken(token);
  if (!verified) {
    res.status(403).json({ error: 'Download link is invalid or has expired.' });
    return;
  }
  const state = readStore();
  const doc = state.documents.find((d) => d.id === verified.documentId);
  if (!doc || !isCaseMember(state, doc.caseId, verified.userId)) {
    res.status(404).json({ error: 'Document not available.' });
    return;
  }
  if (doc.storageFilename) {
    const buf = readUploadedFile(doc.storageFilename);
    if (buf) {
      res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${doc.originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
      res.send(buf);
      return;
    }
  }
  // Fallback for sample/pasted documents without raw binary file
  const pages = state.pages
    .filter((p) => p.documentId === doc.id && p.versionNumber === doc.currentVersion)
    .sort((a, b) => a.pageNumber - b.pageNumber);
  const text = pages.map((p) => `--- Page ${p.pageNumber} ---\n${p.rawText}`).join('\n\n');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${doc.originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_')}.txt"`);
  res.send(text);
});

// Protected routes below
app.use('/api', requireAuth);

// ============================================================================
// Cases & Memberships
// ============================================================================
app.get('/api/cases', (req: AuthedRequest, res) => {
  const state = readStore();
  const userId = req.user!.id;
  const cases = state.cases.filter((c) => isCaseMember(state, c.id, userId));
  res.json({ cases });
});

app.post('/api/cases', (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(2).max(160),
    referenceCode: z.string().trim().max(60).optional(),
    jurisdiction: z.string().trim().max(100).optional(),
    courtOrForum: z.string().trim().max(120).optional(),
    caseType: z.string().trim().max(80).optional(),
    description: z.string().trim().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid case details.' });
    return;
  }
  const state = readStore();
  const now = new Date().toISOString();
  const caseRecord = {
    id: `case_${crypto.randomUUID().slice(0, 12)}`,
    ownerId: req.user!.id,
    title: parsed.data.title,
    referenceCode: parsed.data.referenceCode || '',
    jurisdiction: parsed.data.jurisdiction || 'India — Central',
    courtOrForum: parsed.data.courtOrForum || '',
    caseType: parsed.data.caseType || 'Commercial',
    description: parsed.data.description || '',
    isSample: false,
    members: [
      {
        userId: req.user!.id,
        email: req.user!.email,
        memberRole: 'owner' as const,
        addedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
  state.cases.unshift(caseRecord);
  writeStore(state);
  res.status(201).json({ caseRecord });
});

app.post('/api/cases/sample', (req: AuthedRequest, res) => {
  const state = readStore();
  const sample = buildSampleCaseBundle(req.user!.id, req.user!.email);
  state.cases.unshift(sample.caseRecord);
  state.collections.push(...sample.collections);
  state.documents.push(...sample.documents);
  state.pages.push(...sample.pages);
  state.chunks.push(...sample.chunks);
  state.jobs.push(...sample.jobs);
  writeStore(state);
  res.status(201).json({ caseRecord: sample.caseRecord });
});

app.post('/api/cases/:caseId/members', (req: AuthedRequest, res) => {
  const schema = z.object({
    email: z.string().email(),
    memberRole: z.enum(['editor', 'viewer']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid email and role.' });
    return;
  }
  const state = readStore();
  const caseRec = state.cases.find((c) => c.id === req.params.caseId);
  if (!caseRec || !isCaseOwner(state, caseRec.id, req.user!.id)) {
    res.status(403).json({ error: 'Only the case owner can manage team access.' });
    return;
  }
  const targetEmail = parsed.data.email.toLowerCase().trim();
  const targetUser = state.users.find((u) => u.email === targetEmail);
  if (!targetUser) {
    res.status(404).json({ error: 'No registered user found with that email yet. Ask them to register first.' });
    return;
  }
  if (!caseRec.members.some((m) => m.userId === targetUser.id)) {
    caseRec.members.push({
      userId: targetUser.id,
      email: targetUser.email,
      memberRole: parsed.data.memberRole,
      addedAt: new Date().toISOString(),
    });
    caseRec.updatedAt = new Date().toISOString();
    writeStore(state);
  }
  res.json({ caseRecord: caseRec });
});

app.delete('/api/cases/:caseId', (req: AuthedRequest, res) => {
  const state = readStore();
  const caseId = req.params.caseId;
  if (!isCaseOwner(state, caseId, req.user!.id)) {
    res.status(403).json({ error: 'Only the case owner can delete this case.' });
    return;
  }
  const docsToDelete = state.documents.filter((d) => d.caseId === caseId);
  for (const d of docsToDelete) {
    deleteUploadedFile(d.storageFilename);
    purgeDocumentDerivedData(state, d.id);
  }
  state.documents = state.documents.filter((d) => d.caseId !== caseId);
  state.collections = state.collections.filter((c) => c.caseId !== caseId);
  state.threads = state.threads.filter((t) => t.caseId !== caseId);
  state.messages = state.messages.filter((m) => m.caseId !== caseId);
  state.savedAnswers = state.savedAnswers.filter((s) => s.caseId !== caseId);
  state.webSources = state.webSources.filter((w) => w.caseId !== caseId);
  state.reports = state.reports.filter((r) => r.caseId !== caseId);
  state.cases = state.cases.filter((c) => c.id !== caseId);
  writeStore(state);
  res.json({ ok: true });
});

// ============================================================================
// Collections & Knowledge Base Documents
// ============================================================================
app.get('/api/cases/:caseId/knowledge', (req: AuthedRequest, res) => {
  const state = readStore();
  const caseId = req.params.caseId;
  if (!isCaseMember(state, caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied for this case.' });
    return;
  }
  const collections = state.collections.filter((c) => c.caseId === caseId);
  const documents = state.documents
    .filter((d) => d.caseId === caseId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const jobs = state.jobs.filter((j) => j.caseId === caseId);
  res.json({ collections, documents, jobs });
});

app.post('/api/cases/:caseId/collections', (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Collection name is required.' });
    return;
  }
  const state = readStore();
  if (!isCaseMember(state, req.params.caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const col = {
    id: `col_${crypto.randomUUID().slice(0, 10)}`,
    caseId: req.params.caseId,
    name: parsed.data.name,
    description: parsed.data.description || '',
    createdBy: req.user!.id,
    createdAt: new Date().toISOString(),
  };
  state.collections.push(col);
  writeStore(state);
  res.status(201).json({ collection: col });
});

app.post('/api/cases/:caseId/documents/upload', upload.single('file'), async (req: AuthedRequest, res) => {
  const caseId = req.params.caseId;
  const state = readStore();
  if (!isCaseMember(state, caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Please select a file to upload.' });
    return;
  }
  const check = validateUploadFile(file.originalname, file.mimetype, file.size);
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }

  const contentHash = sha256(file.buffer);
  const existingDuplicate = state.documents.find((d) => d.caseId === caseId && d.contentHash === contentHash && !d.isDisabled);
  const caseRec = state.cases.find((c) => c.id === caseId)!;

  let storageFilename: string | undefined;
  const admin = getSupabaseAdmin();
  if (admin && req.user!.authMode === 'supabase') {
    const sbPath = `${caseId}/${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const { error: upErr } = await admin.storage.from('caseleaf-documents').upload(sbPath, file.buffer, {
      contentType: file.mimetype,
      upsert: false,
    });
    if (!upErr) {
      storageFilename = sbPath;
    }
  }
  if (!storageFilename) {
    storageFilename = saveUploadedFile(file.originalname, file.buffer);
  }

  const now = new Date().toISOString();
  const title = (req.body.title as string)?.trim() || file.originalname.replace(/\.[^/.]+$/, '');
  const tagsRaw = (req.body.tags as string) || '';
  const tags = tagsRaw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const collectionId = (req.body.collectionId as string)?.trim() || undefined;
  const docId = `doc_${crypto.randomUUID().slice(0, 12)}`;

  const doc: DocumentRecord = {
    id: docId,
    caseId,
    collectionId,
    uploadedBy: req.user!.id,
    title,
    originalFilename: file.originalname,
    storageFilename,
    mimeType: file.mimetype,
    fileSizeBytes: file.size,
    contentHash,
    duplicateOfId: existingDuplicate?.id,
    docKind: classifyDocument(title, '', file.originalname),
    jurisdiction: caseRec.jurisdiction,
    tags,
    currentVersion: 1,
    versions: [
      {
        versionNumber: 1,
        note: existingDuplicate ? 'Uploaded (duplicate content detected)' : 'Initial upload',
        storageFilename,
        createdBy: req.user!.id,
        createdAt: now,
      },
    ],
    pageCount: 0,
    status: 'queued',
    progressPct: 5,
    isDisabled: false,
    isSelected: true,
    hasUncertaintyFlags: false,
    uncertaintyNotes: [],
    createdAt: now,
    updatedAt: now,
  };

  state.documents.unshift(doc);
  writeStore(state);

  const job = enqueueIngestionJob(caseId, docId, 'ingest');
  res.status(201).json({
    document: doc,
    job,
    duplicateWarning: existingDuplicate
      ? `Same file content already exists as "${existingDuplicate.title}".`
      : null,
  });
});

app.post('/api/cases/:caseId/documents/paste', (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(2).max(160),
    text: z.string().trim().min(10).max(200000),
    tags: z.array(z.string().trim().max(40)).optional(),
    collectionId: z.string().optional(),
    documentDate: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Provide a title and text.' });
    return;
  }
  const state = readStore();
  const caseId = req.params.caseId;
  if (!isCaseMember(state, caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const caseRec = state.cases.find((c) => c.id === caseId)!;
  const now = new Date().toISOString();
  const buf = Buffer.from(parsed.data.text, 'utf8');
  const contentHash = sha256(buf);
  const existingDuplicate = state.documents.find((d) => d.caseId === caseId && d.contentHash === contentHash && !d.isDisabled);
  const storageFilename = saveUploadedFile(`${parsed.data.title.replace(/\s+/g, '_')}.txt`, buf);
  const docId = `doc_${crypto.randomUUID().slice(0, 12)}`;

  const doc: DocumentRecord = {
    id: docId,
    caseId,
    collectionId: parsed.data.collectionId,
    uploadedBy: req.user!.id,
    title: parsed.data.title,
    originalFilename: `${parsed.data.title}.txt`,
    storageFilename,
    mimeType: 'text/plain',
    fileSizeBytes: buf.length,
    contentHash,
    duplicateOfId: existingDuplicate?.id,
    docKind: classifyDocument(parsed.data.title, parsed.data.text),
    jurisdiction: caseRec.jurisdiction,
    documentDate: parsed.data.documentDate || extractDocumentDate(parsed.data.text),
    tags: parsed.data.tags || ['pasted'],
    currentVersion: 1,
    versions: [{ versionNumber: 1, note: 'Pasted text', storageFilename, createdBy: req.user!.id, createdAt: now }],
    pageCount: 0,
    status: 'queued',
    progressPct: 10,
    isDisabled: false,
    isSelected: true,
    hasUncertaintyFlags: false,
    uncertaintyNotes: [],
    createdAt: now,
    updatedAt: now,
  };
  state.documents.unshift(doc);
  writeStore(state);
  const job = enqueueIngestionJob(caseId, docId, 'ingest');
  res.status(201).json({ document: doc, job });
});

app.get('/api/documents/:docId/preview', async (req: AuthedRequest, res) => {
  const state = readStore();
  const doc = state.documents.find((d) => d.id === req.params.docId);
  if (!doc || !isCaseMember(state, doc.caseId, req.user!.id)) {
    res.status(404).json({ error: 'Document not found or access denied.' });
    return;
  }
  const pages = state.pages
    .filter((p) => p.documentId === doc.id && p.versionNumber === doc.currentVersion)
    .sort((a, b) => a.pageNumber - b.pageNumber);

  let signedDownloadUrl: string;
  if (doc.storageFilename && getEnvConfig().hasSupabaseFull && doc.storageFilename.includes('/')) {
    const sbUrl = await createSupabaseSignedDownload(doc.storageFilename, 300);
    if (sbUrl) {
      signedDownloadUrl = sbUrl;
    } else {
      const { token } = createExpiringDownloadToken(doc.id, req.user!.id, 300);
      signedDownloadUrl = `/api/downloads/${token}`;
    }
  } else {
    const { token } = createExpiringDownloadToken(doc.id, req.user!.id, 300);
    signedDownloadUrl = `/api/downloads/${token}`;
  }

  res.json({ document: doc, pages, signedDownloadUrl });
});

app.patch('/api/documents/:docId', (req: AuthedRequest, res) => {
  const schema = z.object({
    isSelected: z.boolean().optional(),
    isDisabled: z.boolean().optional(),
    title: z.string().trim().min(1).max(160).optional(),
    tags: z.array(z.string().trim().max(40)).optional(),
    collectionId: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update payload.' });
    return;
  }
  const state = readStore();
  const doc = state.documents.find((d) => d.id === req.params.docId);
  if (!doc || !isCaseMember(state, doc.caseId, req.user!.id)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  if (typeof parsed.data.isSelected === 'boolean') doc.isSelected = parsed.data.isSelected;
  if (parsed.data.title) doc.title = parsed.data.title;
  if (parsed.data.tags) doc.tags = parsed.data.tags;
  if (parsed.data.collectionId !== undefined) doc.collectionId = parsed.data.collectionId || undefined;
  if (typeof parsed.data.isDisabled === 'boolean') {
    doc.isDisabled = parsed.data.isDisabled;
    if (parsed.data.isDisabled) {
      doc.status = 'disabled';
      doc.isSelected = false;
      purgeDocumentDerivedData(state, doc.id);
    } else {
      doc.status = 'queued';
      doc.progressPct = 5;
      writeStore(state);
      enqueueIngestionJob(doc.caseId, doc.id, 'reprocess');
      res.json({ document: doc });
      return;
    }
  }
  doc.updatedAt = new Date().toISOString();
  writeStore(state);
  res.json({ document: doc });
});

app.post('/api/documents/:docId/correct', (req: AuthedRequest, res) => {
  const schema = z.object({
    pageNumber: z.number().int().min(1),
    correctedText: z.string().min(1).max(120000),
    note: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide page number and corrected text.' });
    return;
  }
  const state = readStore();
  const doc = state.documents.find((d) => d.id === req.params.docId);
  if (!doc || !isCaseMember(state, doc.caseId, req.user!.id)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  const prevVersion = doc.currentVersion;
  const nextVersion = prevVersion + 1;
  const now = new Date().toISOString();
  const prevPages = state.pages.filter((p) => p.documentId === doc.id && p.versionNumber === prevVersion);

  const newPages = prevPages.map((p) => {
    if (p.pageNumber !== parsed.data.pageNumber) {
      return { ...p, id: `pg_${crypto.randomUUID().slice(0, 12)}`, versionNumber: nextVersion };
    }
    const cleaned = cleanPageText(parsed.data.correctedText);
    return {
      ...p,
      id: `pg_${crypto.randomUUID().slice(0, 12)}`,
      versionNumber: nextVersion,
      cleanedText: cleaned.cleanedText,
      ocrSource: 'manual_correction' as const,
      qualityScore: cleaned.qualityScore,
      uncertaintyFlags: cleaned.uncertaintyFlags,
      suppressedNoise: cleaned.suppressedNoise,
    };
  });

  state.pages.push(...newPages);
  doc.currentVersion = nextVersion;
  doc.versions.push({
    versionNumber: nextVersion,
    note: parsed.data.note || `Manual correction on page ${parsed.data.pageNumber}`,
    storageFilename: doc.storageFilename,
    createdBy: req.user!.id,
    createdAt: now,
  });
  doc.uncertaintyNotes = newPages.flatMap((p) => p.uncertaintyFlags.map((f) => `${f.term}: ${f.reason}`));
  doc.hasUncertaintyFlags = doc.uncertaintyNotes.length > 0;
  doc.updatedAt = now;

  // Rebuild chunks immediately for corrected version & queue embedding refresh
  const newChunks = chunkPagesIntoEvidence(
    doc.id,
    doc.caseId,
    nextVersion,
    doc.docKind,
    doc.jurisdiction,
    doc.documentDate,
    newPages
  );
  state.chunks.push(...newChunks);
  doc.status = 'ready';
  doc.progressPct = 100;
  writeStore(state);
  res.json({ document: doc, pages: newPages });
});

app.post('/api/documents/:docId/reprocess', (req: AuthedRequest, res) => {
  const state = readStore();
  const doc = state.documents.find((d) => d.id === req.params.docId);
  if (!doc || !isCaseMember(state, doc.caseId, req.user!.id)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  purgeDocumentDerivedData(state, doc.id);
  doc.isDisabled = false;
  doc.status = 'queued';
  doc.progressPct = 5;
  doc.lastError = undefined;
  doc.updatedAt = new Date().toISOString();
  writeStore(state);
  const job = enqueueIngestionJob(doc.caseId, doc.id, 'reprocess');
  res.json({ document: doc, job });
});

app.delete('/api/documents/:docId', (req: AuthedRequest, res) => {
  const state = readStore();
  const doc = state.documents.find((d) => d.id === req.params.docId);
  if (!doc || !isCaseMember(state, doc.caseId, req.user!.id)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  // Immediate disable + purge derived data + remove file
  deleteUploadedFile(doc.storageFilename);
  purgeDocumentDerivedData(state, doc.id);
  state.documents = state.documents.filter((d) => d.id !== doc.id);
  writeStore(state);
  res.json({ ok: true });
});

// ============================================================================
// Chat Threads, Messages & Verified Citations
// ============================================================================
app.get('/api/cases/:caseId/threads', (req: AuthedRequest, res) => {
  const state = readStore();
  const caseId = req.params.caseId;
  if (!isCaseMember(state, caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const q = String(req.query.q || '').toLowerCase().trim();
  const threads = state.threads
    .filter((t) => t.caseId === caseId && t.userId === req.user!.id)
    .filter((t) => {
      if (!q) return true;
      if (t.title.toLowerCase().includes(q)) return true;
      return state.messages.some((m) => m.threadId === t.id && m.content.toLowerCase().includes(q));
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ threads });
});

app.get('/api/threads/:threadId', (req: AuthedRequest, res) => {
  const state = readStore();
  const thread = state.threads.find((t) => t.id === req.params.threadId);
  if (!thread || thread.userId !== req.user!.id || !isCaseMember(state, thread.caseId, req.user!.id)) {
    res.status(404).json({ error: 'Research thread not found.' });
    return;
  }
  const messages = state.messages
    .filter((m) => m.threadId === thread.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  res.json({ thread, messages });
});

app.delete('/api/threads/:threadId', (req: AuthedRequest, res) => {
  const state = readStore();
  const thread = state.threads.find((t) => t.id === req.params.threadId);
  if (!thread || thread.userId !== req.user!.id) {
    res.status(404).json({ error: 'Thread not found.' });
    return;
  }
  state.messages = state.messages.filter((m) => m.threadId !== thread.id);
  state.threads = state.threads.filter((t) => t.id !== thread.id);
  writeStore(state);
  res.json({ ok: true });
});

const chatRequestSchema = z.object({
  caseId: z.string().min(1),
  threadId: z.string().optional(),
  question: z.string().trim().min(1).max(4000),
  mode: z.enum(['research', 'agreement_review', 'legal_risks', 'student_explanation', 'timeline', 'opposing_arguments', 'custom']).default('research'),
  language: z.enum(['English', 'Hindi', 'Hinglish']).default('English'),
  selectedDocumentIds: z.array(z.string()).optional(),
  jurisdictionFilter: z.string().optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  customTemplateId: z.string().optional(),
  forceLocalSearch: z.boolean().optional(),
});

app.post('/api/chat/ask', async (req: AuthedRequest, res) => {
  const parsed = chatRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a question.' });
    return;
  }
  const { caseId, question, mode, language, selectedDocumentIds, jurisdictionFilter, dateFrom, dateTo, customTemplateId, forceLocalSearch } = parsed.data;
  const state = readStore();
  if (!isCaseMember(state, caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied for this case.' });
    return;
  }
  const caseRec = state.cases.find((c) => c.id === caseId)!;
  const settings = getOrCreateSettings(state, req.user!.id);
  const now = new Date().toISOString();

  let thread: ChatThread | undefined = parsed.data.threadId
    ? state.threads.find((t) => t.id === parsed.data.threadId && t.userId === req.user!.id && t.caseId === caseId)
    : undefined;

  if (!thread) {
    thread = {
      id: `thr_${crypto.randomUUID().slice(0, 12)}`,
      caseId,
      userId: req.user!.id,
      title: question.length > 64 ? `${question.slice(0, 61)}...` : question,
      mode: mode as ResearchMode,
      language: language as ResearchLanguage,
      selectedDocumentIds: selectedDocumentIds || [],
      createdAt: now,
      updatedAt: now,
    };
    state.threads.unshift(thread);
  } else {
    thread.mode = mode as ResearchMode;
    thread.language = language as ResearchLanguage;
    thread.selectedDocumentIds = selectedDocumentIds || thread.selectedDocumentIds;
    thread.updatedAt = now;
  }

  const priorMessages = state.messages
    .filter((m) => m.threadId === thread!.id)
    .slice(-6);
  const followUpContext = priorMessages
    .filter((m) => m.role === 'user')
    .slice(-2)
    .map((m) => m.content)
    .join(' ');
  const historyText = priorMessages.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 400)}`).join('\n');

  const userMsg: ChatMessage = {
    id: `msg_${crypto.randomUUID().slice(0, 12)}`,
    threadId: thread.id,
    caseId,
    userId: req.user!.id,
    role: 'user',
    content: question,
    createdAt: now,
  };
  state.messages.push(userMsg);
  writeStore(state);

  const customTemplate = customTemplateId
    ? state.templates.find((t) => t.id === customTemplateId && t.userId === req.user!.id)
    : undefined;

  const useLocal = Boolean(forceLocalSearch || settings.useLocalSearchOnly || !getEnvConfig().hasGemini);
  let queryEmbedding: number[] | null = null;
  if (!useLocal) {
    queryEmbedding = await generateEmbedding(followUpContext ? `${followUpContext} ${question}` : question);
  }

  const retrieval = retrieveHybridEvidence(state, {
    userId: req.user!.id,
    caseId,
    selectedDocumentIds,
    jurisdiction: jurisdictionFilter || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    query: question,
    followUpContext,
    queryEmbedding,
  });

  let assistantMsg: ChatMessage;
  if (!useLocal && retrieval.evidence.length > 0) {
    try {
      const answer = await generateCitedGeminiAnswer({
        question,
        historyText,
        mode: mode as ResearchMode,
        language: language as ResearchLanguage,
        modelId: settings.selectedGeminiModel,
        customTemplateInstructions: customTemplate?.instructions,
        evidence: retrieval.evidence,
        contraryEvidence: retrieval.contraryEvidence,
        caseTitle: caseRec.title,
        jurisdiction: caseRec.jurisdiction,
      });
      assistantMsg = {
        id: `msg_${crypto.randomUUID().slice(0, 12)}`,
        threadId: thread.id,
        caseId,
        userId: req.user!.id,
        role: 'assistant',
        content: answer.summaryLead,
        summaryLead: answer.summaryLead,
        findings: answer.findings,
        comparisonTable: answer.comparisonTable,
        citations: answer.citations,
        contraryNotes: answer.contraryNotes,
        gaps: answer.gaps,
        provider: 'gemini',
        modelUsed: answer.modelUsed,
        createdAt: new Date().toISOString(),
      };
    } catch (err) {
      const friendly = formatGeminiError(err);
      const localFallback = buildLocalSearchAnswer({
        question,
        language: language as ResearchLanguage,
        evidence: retrieval.evidence,
        contraryEvidence: retrieval.contraryEvidence,
        reasonNote: `${friendly} Showing separate local passage search results instead.`,
      });
      assistantMsg = {
        id: `msg_${crypto.randomUUID().slice(0, 12)}`,
        threadId: thread.id,
        caseId,
        userId: req.user!.id,
        role: 'assistant',
        content: localFallback.summaryLead,
        summaryLead: localFallback.summaryLead,
        findings: localFallback.findings,
        comparisonTable: localFallback.comparisonTable,
        citations: localFallback.citations,
        contraryNotes: localFallback.contraryNotes,
        gaps: localFallback.gaps,
        provider: 'local',
        modelUsed: 'local-search',
        createdAt: new Date().toISOString(),
      };
    }
  } else {
    const reasonNote = forceLocalSearch || settings.useLocalSearchOnly
      ? 'Local Search Only mode is enabled in Settings.'
      : retrieval.evidence.length === 0
        ? 'No ready selected documents were found to send to Gemini.'
        : 'Gemini API key is not configured on the server yet; showing separate local passage search.';
    const localResult = buildLocalSearchAnswer({
      question,
      language: language as ResearchLanguage,
      evidence: retrieval.evidence,
      contraryEvidence: retrieval.contraryEvidence,
      reasonNote,
    });
    assistantMsg = {
      id: `msg_${crypto.randomUUID().slice(0, 12)}`,
      threadId: thread.id,
      caseId,
      userId: req.user!.id,
      role: 'assistant',
      content: localResult.summaryLead,
      summaryLead: localResult.summaryLead,
      findings: localResult.findings,
      comparisonTable: localResult.comparisonTable,
      citations: localResult.citations,
      contraryNotes: localResult.contraryNotes,
      gaps: localResult.gaps,
      provider: 'local',
      modelUsed: 'local-search',
      createdAt: new Date().toISOString(),
    };
  }

  state.messages.push(assistantMsg);
  thread.updatedAt = assistantMsg.createdAt;
  writeStore(state);
  res.json({ thread, userMessage: userMsg, assistantMessage: assistantMsg });
});

app.patch('/api/messages/:messageId', (req: AuthedRequest, res) => {
  const schema = z.object({ content: z.string().trim().min(1).max(4000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Message content cannot be empty.' });
    return;
  }
  const state = readStore();
  const msg = state.messages.find((m) => m.id === req.params.messageId && m.userId === req.user!.id);
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  msg.content = parsed.data.content;
  writeStore(state);
  res.json({ message: msg });
});

app.delete('/api/messages/:messageId', (req: AuthedRequest, res) => {
  const state = readStore();
  const msg = state.messages.find((m) => m.id === req.params.messageId && m.userId === req.user!.id);
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  state.messages = state.messages.filter((m) => m.id !== msg.id);
  writeStore(state);
  res.json({ ok: true });
});

// ============================================================================
// Saved Answers
// ============================================================================
app.get('/api/saved-answers', (req: AuthedRequest, res) => {
  const state = readStore();
  const caseId = String(req.query.caseId || '');
  const list = state.savedAnswers
    .filter((s) => s.userId === req.user!.id && isCaseMember(state, s.caseId, req.user!.id))
    .filter((s) => !caseId || s.caseId === caseId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ savedAnswers: list });
});

app.post('/api/saved-answers', (req: AuthedRequest, res) => {
  const schema = z.object({
    caseId: z.string().min(1),
    messageId: z.string().optional(),
    title: z.string().trim().min(1).max(160),
    content: z.string().min(1).max(20000),
    tags: z.array(z.string()).optional(),
    citations: z.array(z.any()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid saved answer.' });
    return;
  }
  const state = readStore();
  if (!isCaseMember(state, parsed.data.caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const record = {
    id: `sav_${crypto.randomUUID().slice(0, 12)}`,
    caseId: parsed.data.caseId,
    userId: req.user!.id,
    messageId: parsed.data.messageId,
    title: parsed.data.title,
    content: parsed.data.content,
    tags: parsed.data.tags || [],
    citations: parsed.data.citations || [],
    createdAt: new Date().toISOString(),
  };
  state.savedAnswers.unshift(record);
  writeStore(state);
  res.status(201).json({ savedAnswer: record });
});

app.delete('/api/saved-answers/:id', (req: AuthedRequest, res) => {
  const state = readStore();
  const item = state.savedAnswers.find((s) => s.id === req.params.id && s.userId === req.user!.id);
  if (!item) {
    res.status(404).json({ error: 'Saved answer not found.' });
    return;
  }
  state.savedAnswers = state.savedAnswers.filter((s) => s.id !== item.id);
  writeStore(state);
  res.json({ ok: true });
});

// ============================================================================
// Authorised Website Sources & Sitemap Import (SSRF-protected)
// ============================================================================
app.get('/api/cases/:caseId/web-sources', (req: AuthedRequest, res) => {
  const state = readStore();
  if (!isCaseMember(state, req.params.caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const webSources = state.webSources
    .filter((w) => w.caseId === req.params.caseId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ webSources });
});

app.post('/api/cases/:caseId/web-sources', async (req: AuthedRequest, res) => {
  const schema = z.object({
    url: z.string().url(),
    sourceKind: z.enum(['page', 'sitemap']).default('page'),
    refreshSchedule: z.enum(['manual', 'daily', 'weekly', 'monthly']).default('manual'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid public https:// or http:// URL.' });
    return;
  }
  const state = readStore();
  const caseId = req.params.caseId;
  if (!isCaseMember(state, caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  try {
    const fetched = await fetchPublicUrlSafely(parsed.data.url);
    const now = new Date().toISOString();
    let title = fetched.url;
    let extractedText = '';
    let discoveredUrls: string[] = [];

    if (parsed.data.sourceKind === 'sitemap' || fetched.contentType.includes('xml')) {
      const $ = cheerio.load(fetched.body, { xmlMode: true });
      discoveredUrls = $('loc')
        .map((_, el) => $(el).text().trim())
        .get()
        .filter((u) => u.startsWith('http://') || u.startsWith('https://'))
        .slice(0, 50);
      title = `Sitemap: ${new URL(fetched.url).hostname}`;
      extractedText = discoveredUrls.length
        ? `Sitemap URLs discovered (${discoveredUrls.length}):\n${discoveredUrls.join('\n')}`
        : 'No public URLs found in sitemap XML.';
    } else {
      const $ = cheerio.load(fetched.body);
      $('script, style, nav, footer, noscript, iframe').remove();
      title = $('title').text().trim() || new URL(fetched.url).hostname;
      extractedText = $('body').text().replace(/\s{2,}/g, ' ').trim().slice(0, 60000);
    }

    const contentHash = sha256(extractedText);
    const webId = `web_${crypto.randomUUID().slice(0, 12)}`;
    const snapshot = {
      id: `snap_${crypto.randomUUID().slice(0, 10)}`,
      webSourceId: webId,
      versionNumber: 1,
      contentHash,
      extractedText,
      approvalStatus: 'approved' as const,
      fetchedAt: now,
    };

    // Link approved snapshot into Knowledge Base
    const caseRec = state.cases.find((c) => c.id === caseId)!;
    const docId = `doc_${crypto.randomUUID().slice(0, 12)}`;
    const cleaned = cleanPageText(extractedText);
    const pageRec = {
      id: `pg_${crypto.randomUUID().slice(0, 12)}`,
      documentId: docId,
      caseId,
      versionNumber: 1,
      pageNumber: 1,
      rawText: extractedText,
      cleanedText: cleaned.cleanedText,
      ocrSource: 'native' as const,
      qualityScore: cleaned.qualityScore,
      hasPreciseCoords: true,
      boundingBoxes: [],
      uncertaintyFlags: cleaned.uncertaintyFlags,
      suppressedNoise: cleaned.suppressedNoise,
    };
    const chunks = chunkPagesIntoEvidence(docId, caseId, 1, 'web', caseRec.jurisdiction, now.slice(0, 10), [pageRec]);
    state.pages.push(pageRec);
    state.chunks.push(...chunks);
    state.documents.unshift({
      id: docId,
      caseId,
      uploadedBy: req.user!.id,
      title,
      originalFilename: new URL(fetched.url).hostname + '.html',
      mimeType: 'text/plain',
      fileSizeBytes: Buffer.byteLength(extractedText, 'utf8'),
      contentHash,
      docKind: 'web',
      jurisdiction: caseRec.jurisdiction,
      documentDate: now.slice(0, 10),
      tags: ['web-snapshot', parsed.data.sourceKind],
      currentVersion: 1,
      versions: [{ versionNumber: 1, note: `Web snapshot from ${fetched.url}`, createdBy: req.user!.id, createdAt: now }],
      pageCount: 1,
      status: 'ready',
      progressPct: 100,
      isDisabled: false,
      isSelected: true,
      hasUncertaintyFlags: false,
      uncertaintyNotes: [],
      sourceUrl: fetched.url,
      createdAt: now,
      updatedAt: now,
    });

    const record: WebSourceRecord = {
      id: webId,
      caseId,
      createdBy: req.user!.id,
      url: fetched.url,
      title,
      sourceKind: parsed.data.sourceKind,
      refreshSchedule: parsed.data.refreshSchedule,
      approvalStatus: 'approved',
      latestVersion: 1,
      linkedDocumentId: docId,
      discoveredUrls,
      snapshots: [snapshot],
      lastFetchedAt: now,
      createdAt: now,
    };
    state.webSources.unshift(record);
    writeStore(state);
    res.status(201).json({ webSource: record });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not fetch URL safely.' });
  }
});

app.post('/api/web-sources/:id/refresh', async (req: AuthedRequest, res) => {
  const state = readStore();
  const ws = state.webSources.find((w) => w.id === req.params.id);
  if (!ws || !isCaseMember(state, ws.caseId, req.user!.id)) {
    res.status(404).json({ error: 'Website source not found.' });
    return;
  }
  try {
    const fetched = await fetchPublicUrlSafely(ws.url);
    const $ = cheerio.load(fetched.body);
    $('script, style, nav, footer, noscript, iframe').remove();
    const extractedText = $('body').text().replace(/\s{2,}/g, ' ').trim().slice(0, 60000);
    const contentHash = sha256(extractedText);
    const now = new Date().toISOString();
    ws.lastFetchedAt = now;
    ws.lastError = undefined;
    const latest = ws.snapshots[ws.snapshots.length - 1];
    if (!latest || latest.contentHash !== contentHash) {
      ws.latestVersion += 1;
      ws.snapshots.push({
        id: `snap_${crypto.randomUUID().slice(0, 10)}`,
        webSourceId: ws.id,
        versionNumber: ws.latestVersion,
        contentHash,
        extractedText,
        approvalStatus: 'pending',
        fetchedAt: now,
      });
      ws.approvalStatus = 'pending';
    }
    writeStore(state);
    res.json({ webSource: ws });
  } catch (err) {
    ws.lastError = err instanceof Error ? err.message : 'Refresh failed.';
    writeStore(state);
    res.status(400).json({ error: ws.lastError });
  }
});

app.post('/api/web-sources/:id/approve', (req: AuthedRequest, res) => {
  const schema = z.object({
    versionNumber: z.number().int().min(1),
    action: z.enum(['approved', 'rejected']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid approval action.' });
    return;
  }
  const state = readStore();
  const ws = state.webSources.find((w) => w.id === req.params.id);
  if (!ws || !isCaseMember(state, ws.caseId, req.user!.id)) {
    res.status(404).json({ error: 'Website source not found.' });
    return;
  }
  const snap = ws.snapshots.find((s) => s.versionNumber === parsed.data.versionNumber);
  if (!snap) {
    res.status(404).json({ error: 'Snapshot version not found.' });
    return;
  }
  snap.approvalStatus = parsed.data.action;
  ws.approvalStatus = parsed.data.action;
  if (parsed.data.action === 'approved' && ws.linkedDocumentId) {
    const doc = state.documents.find((d) => d.id === ws.linkedDocumentId);
    if (doc) {
      const cleaned = cleanPageText(snap.extractedText);
      const nextV = doc.currentVersion + 1;
      const newPage = {
        id: `pg_${crypto.randomUUID().slice(0, 12)}`,
        documentId: doc.id,
        caseId: doc.caseId,
        versionNumber: nextV,
        pageNumber: 1,
        rawText: snap.extractedText,
        cleanedText: cleaned.cleanedText,
        ocrSource: 'native' as const,
        qualityScore: cleaned.qualityScore,
        hasPreciseCoords: true,
        boundingBoxes: [],
        uncertaintyFlags: cleaned.uncertaintyFlags,
        suppressedNoise: cleaned.suppressedNoise,
      };
      state.pages.push(newPage);
      state.chunks.push(
        ...chunkPagesIntoEvidence(doc.id, doc.caseId, nextV, 'web', doc.jurisdiction, snap.fetchedAt.slice(0, 10), [newPage])
      );
      doc.currentVersion = nextV;
      doc.versions.push({ versionNumber: nextV, note: `Approved web snapshot v${snap.versionNumber}`, createdBy: req.user!.id, createdAt: new Date().toISOString() });
      doc.updatedAt = new Date().toISOString();
    }
  }
  writeStore(state);
  res.json({ webSource: ws });
});

app.delete('/api/web-sources/:id', (req: AuthedRequest, res) => {
  const state = readStore();
  const ws = state.webSources.find((w) => w.id === req.params.id);
  if (!ws || !isCaseMember(state, ws.caseId, req.user!.id)) {
    res.status(404).json({ error: 'Not found.' });
    return;
  }
  if (ws.linkedDocumentId) {
    purgeDocumentDerivedData(state, ws.linkedDocumentId);
    state.documents = state.documents.filter((d) => d.id !== ws.linkedDocumentId);
  }
  state.webSources = state.webSources.filter((w) => w.id !== ws.id);
  writeStore(state);
  res.json({ ok: true });
});

// ============================================================================
// Reports, Templates & Real PDF/DOCX Exports
// ============================================================================
app.get('/api/templates', (req: AuthedRequest, res) => {
  const state = readStore();
  res.json({ templates: state.templates.filter((t) => t.userId === req.user!.id) });
});

app.post('/api/templates', (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300).optional(),
    instructions: z.string().trim().min(10).max(2000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid template.' });
    return;
  }
  const state = readStore();
  const tpl = {
    id: `tpl_${crypto.randomUUID().slice(0, 10)}`,
    userId: req.user!.id,
    name: parsed.data.name,
    description: parsed.data.description || '',
    instructions: parsed.data.instructions,
    createdAt: new Date().toISOString(),
  };
  state.templates.unshift(tpl);
  writeStore(state);
  res.status(201).json({ template: tpl });
});

app.delete('/api/templates/:id', (req: AuthedRequest, res) => {
  const state = readStore();
  state.templates = state.templates.filter((t) => !(t.id === req.params.id && t.userId === req.user!.id));
  writeStore(state);
  res.json({ ok: true });
});

app.get('/api/cases/:caseId/reports', (req: AuthedRequest, res) => {
  const state = readStore();
  if (!isCaseMember(state, req.params.caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const reports = state.reports
    .filter((r) => r.caseId === req.params.caseId && r.userId === req.user!.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ reports });
});

app.post('/api/reports/export', async (req: AuthedRequest, res) => {
  const schema = z.object({
    caseId: z.string().min(1),
    title: z.string().trim().min(1).max(160),
    format: z.enum(['pdf', 'docx']),
    contentMarkdown: z.string().min(1).max(100000),
    citations: z.array(z.any()).default([]),
    saveToCase: z.boolean().optional(),
    reportType: z.enum(['research', 'agreement_review', 'legal_risks', 'student_explanation', 'timeline', 'opposing_arguments', 'custom']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid export request.' });
    return;
  }
  const state = readStore();
  if (!isCaseMember(state, parsed.data.caseId, req.user!.id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const caseRec = state.cases.find((c) => c.id === parsed.data.caseId)!;

  if (parsed.data.saveToCase) {
    state.reports.unshift({
      id: `rpt_${crypto.randomUUID().slice(0, 12)}`,
      caseId: parsed.data.caseId,
      userId: req.user!.id,
      title: parsed.data.title,
      reportType: (parsed.data.reportType || 'research') as ResearchMode,
      contentMarkdown: parsed.data.contentMarkdown,
      citations: parsed.data.citations,
      createdAt: new Date().toISOString(),
    });
    writeStore(state);
  }

  const safeSlug = parsed.data.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  if (parsed.data.format === 'pdf') {
    const buf = await exportReportAsPdf({
      title: parsed.data.title,
      caseTitle: caseRec.title,
      contentMarkdown: parsed.data.contentMarkdown,
      citations: parsed.data.citations,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.pdf"`);
    res.send(buf);
    return;
  }

  const buf = await exportReportAsDocx({
    title: parsed.data.title,
    caseTitle: caseRec.title,
    contentMarkdown: parsed.data.contentMarkdown,
    citations: parsed.data.citations,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.docx"`);
  res.send(buf);
});

// ============================================================================
// Settings, Model Discovery & Connection Test
// ============================================================================
app.get('/api/settings', (req: AuthedRequest, res) => {
  const state = readStore();
  const settings = getOrCreateSettings(state, req.user!.id);
  res.json({
    settings,
    models: AVAILABLE_GEMINI_MODELS,
    envStatus: getPublicEnvStatus(),
  });
});

app.patch('/api/settings', (req: AuthedRequest, res) => {
  const schema = z.object({
    selectedGeminiModel: z.string().optional(),
    useLocalSearchOnly: z.boolean().optional(),
    preferredLanguage: z.enum(['English', 'Hindi', 'Hinglish']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings.' });
    return;
  }
  const state = readStore();
  const settings = getOrCreateSettings(state, req.user!.id);
  if (parsed.data.selectedGeminiModel) {
    settings.selectedGeminiModel = validateModelSelection(parsed.data.selectedGeminiModel);
  }
  if (typeof parsed.data.useLocalSearchOnly === 'boolean') {
    settings.useLocalSearchOnly = parsed.data.useLocalSearchOnly;
  }
  if (parsed.data.preferredLanguage) {
    settings.preferredLanguage = parsed.data.preferredLanguage;
  }
  settings.updatedAt = new Date().toISOString();
  writeStore(state);
  res.json({ settings });
});

app.post('/api/settings/test-gemini', async (req: AuthedRequest, res) => {
  const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : 'gemini-helium';
  const result = await testGeminiConnection(modelId);
  const state = readStore();
  const settings = getOrCreateSettings(state, req.user!.id);
  settings.lastConnectionCheck = {
    ...result,
    checkedAt: new Date().toISOString(),
  };
  writeStore(state);
  res.json(result);
});

// ============================================================================
// Frontend Serving (Vite dev middleware in dev; static dist/ in production)
// ============================================================================
async function startServer() {
  resumePendingJobsOnBoot();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // In hosted preview environments HMR WebSockets are disabled; neutralize only the
    // dead socket connect call while preserving updateStyle/removeStyle/createHotContext.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR websocket disabled in hosted preview */'
        );
        res.type('application/javascript').send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Caseleaf AI server listening on http://localhost:${PORT}`);
  });
}

void startServer();
