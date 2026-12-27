import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

export const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.xlsx',
  '.xls',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.mp3',
  '.wav',
  '.m4a',
  '.webm',
  '.mp4',
]);

export const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'text/csv',
  'application/csv',
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/mp4',
  'audio/m4a',
  'audio/webm',
  'video/mp4',
  'video/webm',
  'application/octet-stream',
]);

// Password hashing with scrypt + random per-user salt
export function hashPassword(password: string, existingSalt?: string): { salt: string; hash: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

// Signed expiring download token for local preview storage (mirrors Supabase signed URLs)
const DOWNLOAD_SECRET = process.env.SUPABASE_SECRET_KEY || crypto.randomBytes(32).toString('hex');

export function createExpiringDownloadToken(documentId: string, userId: string, ttlSeconds = 300): { token: string; expiresAt: number } {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${documentId}.${userId}.${expiresAt}`;
  const sig = crypto.createHmac('sha256', DOWNLOAD_SECRET).update(payload).digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt };
}

export function verifyExpiringDownloadToken(token: string): { documentId: string; userId: string } | null {
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [documentId, userId, expiresStr, sig] = parts;
  const expiresAt = Number(expiresStr);
  if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) return null;
  const payload = `${documentId}.${userId}.${expiresAt}`;
  const expectedSig = crypto.createHmac('sha256', DOWNLOAD_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { documentId, userId };
}

// Safe file path confinement
export function resolveConfinedPath(baseDir: string, filename: string): string {
  const resolvedBase = path.resolve(baseDir);
  const safeName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolved = path.resolve(resolvedBase, safeName);
  if (!resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolved;
}

export function validateUploadFile(filename: string, mimeType: string, sizeBytes: number): { ok: boolean; error?: string } {
  if (!filename || sizeBytes <= 0) {
    return { ok: false, error: 'File appears to be empty.' };
  }
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'File exceeds the 25 MB limit.' };
  }
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Unsupported file type (${ext || 'unknown'}). Allowed: PDF, DOCX, TXT, MD, CSV, XLSX, PNG, JPG, WebP, MP3, WAV, MP4, WebM.` };
  }
  if (mimeType && !ALLOWED_UPLOAD_MIMES.has(mimeType.toLowerCase())) {
    // Allow minor browser MIME variations if extension itself is valid
    const safePrefix = mimeType.startsWith('text/') || mimeType.startsWith('image/') || mimeType.startsWith('audio/') || mimeType.startsWith('video/');
    if (!safePrefix) {
      return { ok: false, error: `Unsupported MIME type (${mimeType}).` };
    }
  }
  return { ok: true };
}

// Safe URL & SSRF protection for Website Sources import
function isPrivateOrLoopbackIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const octets = ip.split('.').map(Number);
    if (octets.length !== 4) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrLoopbackIp(lower.replace('::ffff:', ''));
    }
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid web address starting with https:// or http://');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// addresses are allowed.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Private or local network addresses are blocked for security.');
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrLoopbackIp(hostname)) {
      throw new Error('Private or local IP addresses are blocked for security.');
    }
    return parsed;
  }
  // DNS resolution check to prevent DNS rebinding / private IP targeting
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length) {
      throw new Error('Could not resolve that website address.');
    }
    for (const rec of records) {
      if (isPrivateOrLoopbackIp(rec.address)) {
        throw new Error('That domain resolves to a private network address and cannot be fetched.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('private network')) throw err;
    throw new Error('Could not reach that website address. Check the URL and try again.');
  }
  return parsed;
}

export async function fetchPublicUrlSafely(rawUrl: string, maxBytes = 2 * 1024 * 1024): Promise<{ url: string; contentType: string; body: string }> {
  const safeUrl = await assertSafePublicUrl(rawUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'CaseleafAI-Reader/1.0',
        Accept: 'text/html,application/xml,text/xml,text/plain;q=0.9',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Redirect target was missing.');
      const nextUrl = new URL(location, safeUrl).toString();
      await assertSafePublicUrl(nextUrl);
      throw new Error(`Website redirected to ${nextUrl}. Please add the final URL directly.`);
    }
    if (!res.ok) {
      throw new Error(`Website returned HTTP ${res.status}. Make sure the page is publicly accessible and permitted.`);
    }
    const contentType = res.headers.get('content-type') || 'text/plain';
    const allowed = contentType.includes('text/') || contentType.includes('xml') || contentType.includes('json');
    if (!allowed) {
      throw new Error(`Unsupported website content type (${contentType}).`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new Error('Page is too large to snapshot safely (over 2 MB).');
    }
    return {
      url: safeUrl.toString(),
      contentType,
      body: buf.toString('utf8'),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function isValidSafeHref(href?: string): boolean {
  if (!href) return false;
  try {
    const u = new URL(href);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

// In-memory session store for local preview fallback (Bearer token, never persisted in localStorage)
interface ActiveSession {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}
const activeSessions = new Map<string, ActiveSession>();

export function issueSessionToken(userId: string, ttlHours = 24): string {
  const token = generateOpaqueToken(32);
  const tokenHash = sha256(token);
  activeSessions.set(tokenHash, {
    tokenHash,
    userId,
    expiresAt: Date.now() + ttlHours * 3600 * 1000,
  });
  return token;
}

export function verifySessionToken(token: string | undefined): string | null {
  if (!token) return null;
  const tokenHash = sha256(token);
  const session = activeSessions.get(tokenHash);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    activeSessions.delete(tokenHash);
    return null;
  }
  return session.userId;
}

export function revokeSessionToken(token: string | undefined): void {
  if (!token) return;
  activeSessions.delete(sha256(token));
}
