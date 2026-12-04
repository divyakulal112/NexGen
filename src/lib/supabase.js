import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL?.trim() || '';
const supabaseAnonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY?.trim() || '';

const isPlaceholderUrl =
  !supabaseUrl ||
  supabaseUrl.includes('your-project-id') ||
  !supabaseUrl.startsWith('https://');

const isPlaceholderKey =
  !supabaseAnonKey ||
  supabaseAnonKey.includes('your-supabase-anon-key') ||
  supabaseAnonKey.length < 20;

export const isSupabaseConfigured = !isPlaceholderUrl && !isPlaceholderKey;

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export function getBackendConnectionStatus() {
  if (isSupabaseConfigured) {
    return {
      connected: true,
      mode: 'supabase',
      label: 'Supabase Connected',
      detail: supabaseUrl,
    };
  }
  return {
    connected: false,
    mode: 'demo',
    label: 'Supabase Not Configured — Simulated Demo Sandbox',
    detail:
      'Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env to connect live Supabase Auth, PostgreSQL, and Storage.',
  };
}
