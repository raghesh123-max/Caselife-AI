import 'dotenv/config';
import { getFirebaseProjectInfo } from './firebaseAuth.js';

/**
 * Exact four environment variables in the required Vercel order:
 * 1. NEXT_PUBLIC_SUPABASE_URL
 * 2. NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
 * 3. SUPABASE_SECRET_KEY
 * 4. GEMINI_API_KEY
 *
 * Secret values are read strictly on the server and NEVER serialized to clients or logged.
 */
export function getEnvConfig() {
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supabasePublishableKey = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();
  const supabaseSecretKey = (process.env.SUPABASE_SECRET_KEY || '').trim();
  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();

  return {
    supabaseUrl,
    supabasePublishableKey,
    supabaseSecretKey,
    geminiApiKey,
    hasSupabasePublic: Boolean(supabaseUrl && supabasePublishableKey),
    hasSupabaseFull: Boolean(supabaseUrl && supabasePublishableKey && supabaseSecretKey),
    hasGemini: Boolean(geminiApiKey),
  };
}

export function getPublicEnvStatus() {
  const cfg = getEnvConfig();
  const fb = getFirebaseProjectInfo();
  return {
    variables: [
      {
        name: 'NEXT_PUBLIC_SUPABASE_URL',
        visibility: 'public' as const,
        configured: Boolean(cfg.supabaseUrl),
      },
      {
        name: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
        visibility: 'public' as const,
        configured: Boolean(cfg.supabasePublishableKey),
      },
      {
        name: 'SUPABASE_SECRET_KEY',
        visibility: 'server-only' as const,
        configured: Boolean(cfg.supabaseSecretKey),
      },
      {
        name: 'GEMINI_API_KEY',
        visibility: 'server-only' as const,
        configured: Boolean(cfg.geminiApiKey),
      },
    ],
    supabaseConnected: cfg.hasSupabaseFull,
    firebaseConnected: fb.configured,
    firebaseProjectId: fb.projectId,
    geminiConfigured: cfg.hasGemini,
    mode: fb.configured
      ? ('firebase' as const)
      : cfg.hasSupabaseFull
        ? ('supabase' as const)
        : ('local_preview' as const),
  };
}
