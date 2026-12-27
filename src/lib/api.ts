/**
 * Authenticated API client holding the session Bearer token strictly in memory.
 * Never persists auth tokens in localStorage or sessionStorage.
 */
let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { ...init, headers });
  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      const errBody = await res.json().catch(() => ({}));
      if (typeof errBody?.error === 'string') message = errBody.error;
    } else {
      const text = await res.text().catch(() => '');
      if (text) message = text.slice(0, 200);
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function downloadAuthenticatedFile(
  path: string,
  body: Record<string, unknown>,
  fallbackFilename: string
): Promise<void> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (memoryAuthToken) headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  const res = await fetch(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Export failed.' }));
    throw new Error(err.error || 'Export failed.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
