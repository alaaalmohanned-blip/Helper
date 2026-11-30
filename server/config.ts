import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let supabaseInstance: SupabaseClient | null = null;
const ephemeralSigningKey = crypto.randomBytes(32);

export function getRequiredEnv(name: string): string {
  let value = process.env[name];
  if ((!value || value.trim().length === 0) && name === 'SUPABASE_SERVICE_KEY') {
    value = process.env.SUPABASE_SERVICE_ROLE_KEY;
  }
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  let trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return trimmed;
}

function normalizeSupabaseUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.hostname.endsWith('.supabase.co') || parsed.hostname.endsWith('.supabase.in')) {
    return parsed.origin;
  }
  return rawUrl.replace(/\/(rest|auth|storage)\/v1\/?$/, '').replace(/\/+$/, '');
}

export function getSupabaseAdmin(): SupabaseClient {
  if (supabaseInstance) {
    return supabaseInstance;
  }
  const url = normalizeSupabaseUrl(getRequiredEnv('SUPABASE_URL'));
  const serviceKey = getRequiredEnv('SUPABASE_SERVICE_KEY');

  supabaseInstance = createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return supabaseInstance;
}

export function getStorageBucketName(): string {
  return 'grant-documents';
}

export function getImportSigningKey(): Buffer {
  const secret = process.env.DATA_KEY?.trim();
  if (secret) {
    return crypto
      .createHmac('sha256', ephemeralSigningKey)
      .update(secret)
      .digest();
  }
  return ephemeralSigningKey;
}
