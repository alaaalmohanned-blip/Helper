import type { Request, Response } from 'express';
import { getSupabaseAdmin } from './config.ts';
import {
  createSignedBrowserCookieValue,
  hashBrowserToken,
  hashIp,
  verifySignedBrowserCookieValue,
} from './crypto.ts';

export const MAX_ATTEMPTS_PER_HOUR = 3;
export const MAX_ATTEMPTS_PER_DAY = 10;

export const BROWSER_MAX_ATTEMPTS_PER_HOUR = 7;
export const BROWSER_MAX_ATTEMPTS_PER_DAY = 21;
export const IP_MAX_ATTEMPTS_PER_HOUR = 35;
export const IP_MAX_ATTEMPTS_PER_DAY = 100;

const BROWSER_COOKIE_NAME = 'ox_client_id';
const BROWSER_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

export function extractClientIp(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || '0.0.0.0';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  const parts = header.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== name) continue;
    const val = part.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(val);
    } catch {
      return val;
    }
  }
  return null;
}

export function ensureBrowserCookie(
  req: Request,
  res: Response,
): { token: string; hadValidCookie: boolean } {
  const existingRaw = readCookie(req, BROWSER_COOKIE_NAME);
  if (existingRaw) {
    const verifiedToken = verifySignedBrowserCookieValue(existingRaw);
    if (verifiedToken) {
      return { token: verifiedToken, hadValidCookie: true };
    }
  }

  const { token, value } = createSignedBrowserCookieValue();
  const forwardedProto = req.headers['x-forwarded-proto'];
  const isHttps =
    req.secure ||
    forwardedProto === 'https' ||
    (Array.isArray(forwardedProto) && forwardedProto.includes('https'));

  const attributes = [
    `${BROWSER_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${BROWSER_COOKIE_MAX_AGE_SECONDS}`,
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    attributes.push('Secure', 'Partitioned');
  }

  res.append('Set-Cookie', attributes.join('; '));
  return { token, hadValidCookie: false };
}

async function callRateLimitRpc(
  endpoint: 'lookup' | 'upload',
  keyHash: string,
  maxPerHour: number,
  maxPerDay: number,
): Promise<{ allowed: boolean; hourCount: number; dayCount: number }> {
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase.rpc('check_and_increment_rate_limit', {
    p_endpoint: endpoint,
    p_ip_hash: keyHash,
    p_max_per_hour: maxPerHour,
    p_max_per_day: maxPerDay,
  });

  if (error) {
    throw new Error(`Rate limit RPC failed (${error.code || 'NO_CODE'}): ${error.message}`);
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new Error('Rate limit RPC returned empty result');
  }

  return {
    allowed: Boolean(row.allowed),
    hourCount: Number(row.hour_count ?? 0),
    dayCount: Number(row.day_count ?? 0),
  };
}

export async function consumeRateLimit(
  endpoint: 'lookup' | 'upload',
  clientIp: string,
): Promise<{ allowed: boolean; hourCount: number; dayCount: number }> {
  return callRateLimitRpc(
    endpoint,
    hashIp(clientIp),
    MAX_ATTEMPTS_PER_HOUR,
    MAX_ATTEMPTS_PER_DAY,
  );
}

export async function consumeHybridRateLimit(
  endpoint: 'lookup' | 'upload',
  req: Request,
  res: Response,
): Promise<{ allowed: boolean }> {
  const clientIp = extractClientIp(req);
  const ipKey = hashIp(clientIp);
  const { token, hadValidCookie } = ensureBrowserCookie(req, res);
  const browserKey = `br:${hashBrowserToken(token)}`;

  if (hadValidCookie) {
    const [browserRate, ipRate] = await Promise.all([
      callRateLimitRpc(
        endpoint,
        browserKey,
        BROWSER_MAX_ATTEMPTS_PER_HOUR,
        BROWSER_MAX_ATTEMPTS_PER_DAY,
      ),
      callRateLimitRpc(
        endpoint,
        ipKey,
        IP_MAX_ATTEMPTS_PER_HOUR,
        IP_MAX_ATTEMPTS_PER_DAY,
      ),
    ]);
    return { allowed: browserRate.allowed && ipRate.allowed };
  }

  // Without a valid cookie (first call or cookie-stripping automation), enforce IP ceiling first
  const ipRate = await callRateLimitRpc(
    endpoint,
    ipKey,
    IP_MAX_ATTEMPTS_PER_HOUR,
    IP_MAX_ATTEMPTS_PER_DAY,
  );
  if (!ipRate.allowed) {
    return { allowed: false };
  }

  const browserRate = await callRateLimitRpc(
    endpoint,
    browserKey,
    BROWSER_MAX_ATTEMPTS_PER_HOUR,
    BROWSER_MAX_ATTEMPTS_PER_DAY,
  );
  return { allowed: browserRate.allowed };
}

interface RateLimitRow {
  id: string;
  endpoint: string;
  ip_hash: string;
  hour_window_start: string;
  hour_count: number;
  day_window_start: string;
  day_count: number;
  updated_at: string;
}

function normalizeWindows(row: RateLimitRow | null, nowMs: number) {
  if (!row) {
    return {
      hourWindowStartMs: nowMs,
      hourCount: 0,
      dayWindowStartMs: nowMs,
      dayCount: 0,
    };
  }

  const prevHourStart = new Date(row.hour_window_start).getTime();
  const prevDayStart = new Date(row.day_window_start).getTime();

  const hourExpired = nowMs - prevHourStart >= 3600 * 1000;
  const dayExpired = nowMs - prevDayStart >= 24 * 3600 * 1000;

  return {
    hourWindowStartMs: hourExpired ? nowMs : prevHourStart,
    hourCount: hourExpired ? 0 : row.hour_count,
    dayWindowStartMs: dayExpired ? nowMs : prevDayStart,
    dayCount: dayExpired ? 0 : row.day_count,
  };
}

export async function checkImportAuthRateLimit(clientIp: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const ipHash = hashIp(clientIp);
  const id = `import_auth:${ipHash}`;

  const { data, error } = await supabase
    .from('rate_limits')
    .select('*')
    .eq('id', id)
    .maybeSingle<RateLimitRow>();

  if (error) {
    throw new Error(`Import auth rate limit read failed (${error.code || 'NO_CODE'}): ${error.message}`);
  }

  const nowMs = Date.now();
  const win = normalizeWindows(data, nowMs);
  return win.hourCount < MAX_ATTEMPTS_PER_HOUR && win.dayCount < MAX_ATTEMPTS_PER_DAY;
}

export async function recordImportAuthFailure(clientIp: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const ipHash = hashIp(clientIp);
  const id = `import_auth:${ipHash}`;

  const { data, error } = await supabase
    .from('rate_limits')
    .select('*')
    .eq('id', id)
    .maybeSingle<RateLimitRow>();

  if (error) {
    throw new Error(`Import auth rate limit read failed (${error.code || 'NO_CODE'}): ${error.message}`);
  }

  const nowMs = Date.now();
  const win = normalizeWindows(data, nowMs);
  const nowIso = new Date(nowMs).toISOString();

  const { error: upsertError } = await supabase.from('rate_limits').upsert(
    {
      id,
      endpoint: 'upload', // Satisfies CHECK constraint while row key 'import_auth:<hash>' stays isolated
      ip_hash: ipHash,
      hour_window_start: new Date(win.hourWindowStartMs).toISOString(),
      hour_count: win.hourCount + 1,
      day_window_start: new Date(win.dayWindowStartMs).toISOString(),
      day_count: win.dayCount + 1,
      updated_at: nowIso,
    },
    { onConflict: 'id' },
  );

  if (upsertError) {
    throw new Error(`Import auth rate limit write failed (${upsertError.code || 'NO_CODE'}): ${upsertError.message}`);
  }
}
