import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnvConfig } from './config.js';

let adminClient: SupabaseClient | null = null;

/**
 * Returns a server-only Supabase admin client when all three Supabase env vars are configured.
 * Never call or serialize this on the client.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const cfg = getEnvConfig();
  if (!cfg.hasSupabaseFull) return null;
  if (!adminClient) {
    adminClient = createClient(cfg.supabaseUrl, cfg.supabaseSecretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return adminClient;
}

/**
 * Creates a request-scoped Supabase client using the publishable key and the caller's JWT.
 * All database queries run under Row-Level Security (RLS).
 */
export function createSupabaseUserClient(accessToken?: string): SupabaseClient | null {
  const cfg = getEnvConfig();
  if (!cfg.hasSupabasePublic) return null;
  return createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: accessToken
      ? {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      : undefined,
  });
}

export async function verifySupabaseJwt(accessToken: string): Promise<{ id: string; email: string; fullName: string; emailConfirmed: boolean } | null> {
  const admin = getSupabaseAdmin();
  if (!admin || !accessToken) return null;
  try {
    const { data, error } = await admin.auth.getUser(accessToken);
    if (error || !data?.user) return null;
    return {
      id: data.user.id,
      email: data.user.email || '',
      fullName: (data.user.user_metadata?.full_name as string) || '',
      emailConfirmed: Boolean(data.user.email_confirmed_at),
    };
  } catch {
    return null;
  }
}

export async function createSupabaseSignedDownload(storagePath: string, expiresInSeconds = 300): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data, error } = await admin.storage
    .from('caseleaf-documents')
    .createSignedUrl(storagePath, expiresInSeconds);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
