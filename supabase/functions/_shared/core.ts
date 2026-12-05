// Deno-compatible shared kit for all DJ SHAGGY Edge Functions.
import { createClient, SupabaseClient } from 'jsr:@supabase/supabase-js@2';

/* ---------------- Supabase clients (secrets come from Edge Function secrets) ---------------- */

let _service: SupabaseClient | null = null;
export function serviceClient(): SupabaseClient {
  if (_service) return _service;
  const url = Deno.env.get('SUPABASE_URL') || Deno.env.get('NEXT_PUBLIC_SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Supabase secrets missing: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (set with: supabase secrets set …)');
  _service = createClient(url, key);
  return _service;
}

export function anonClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL') || Deno.env.get('NEXT_PUBLIC_SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  if (!url || !key) throw new Error('Supabase anon env missing');
  return createClient(url, key);
}

/* ---------------- HTTP helpers ---------------- */

export function corsHeaders(req: Request): Record<string, string> {
  // Site and API live on different origins now (Hostinger domain → *.supabase.co),
  // so CORS must reflect the calling origin when it is allowed.
  const origin = req.headers.get('origin');
  const allow = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-client-info',
  };
  if (origin) {
    if (allow.length === 0 || allow.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin; // no allowlist set → reflect (public endpoints are still validated/rate-limited)
      headers['Vary'] = 'Origin';
    }
  }
  return headers;
}

export function json(req: Request, data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(req) },
  });
}

export function err(req: Request, status: number, message: string): Response {
  return json(req, { error: message }, status);
}

// Write guard: with a cross-origin architecture, Origin must be in ALLOWED_ORIGINS
// when an allowlist is configured; otherwise validated+rate-limited endpoints stay open
// (no cookies are used, so classic CSRF does not apply).
export function writeGuard(req: Request): { ok: boolean; error?: string } {
  const allow = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allow.length) return { ok: true };
  const origin = req.headers.get('origin');
  if (!origin) return { ok: true }; // non-browser clients
  return allow.includes(origin) ? { ok: true } : { ok: false, error: 'Origin not allowed' };
}

export async function body(req: Request): Promise<any> {
  try { return await req.json(); } catch { return {}; }
}

export function q(req: Request, key: string): string {
  return new URL(req.url).searchParams.get(key) || '';
}

/* ---------------- Admin authorization (Supabase Auth + email allowlist) ---------------- */

export async function verifyAdmin(req: Request): Promise<{ ok: boolean; status?: number; error?: string; user?: any }> {
  const wg = writeGuard(req);
  if (!wg.ok) return { ok: false, status: 403, error: wg.error };
  const token = (req.headers.get('authorization') || '').replace('Bearer ', '');
  if (!token) return { ok: false, status: 401, error: 'Missing auth token' };
  const sb = serviceClient();
  const { data: { user }, error } = await sb.auth.getUser(token);
  if (error || !user) return { ok: false, status: 401, error: 'Invalid or expired session' };
  const admins = await getSetting('admin');
  const emails = (admins?.emails || []).map((e: string) => String(e).toLowerCase());
  if (!emails.includes((user.email || '').toLowerCase())) {
    return { ok: false, status: 403, error: 'This account is not an admin' };
  }
  return { ok: true, user };
}

export async function getSetting(key: string): Promise<any> {
  const { data } = await serviceClient().from('settings').select('value').eq('key', key).maybeSingle();
  return data?.value ?? null;
}

/* ---------------- Rate limiting (memory fast-path + Postgres shared layer) ---------------- */

const rlBuckets = new Map<string, number[]>();
export function clientIp(req: Request): string {
  const xff = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  const ip = xff || (req.headers.get('x-real-ip') || '').trim() || 'unknown';
  return /^[0-9a-fA-F:.%]{3,64}$/.test(ip) ? ip : 'unknown';
}
export function rateLimit(req: Request, { key = 'default', limit = 30, windowMs = 60000 } = {}) {
  const k = `${key}:${clientIp(req)}`;
  const now = Date.now();
  const hits = (rlBuckets.get(k) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    return { limited: true, retryAfter: Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000)) };
  }
  hits.push(now);
  rlBuckets.set(k, hits);
  if (rlBuckets.size > 5000) rlBuckets.clear();
  return { limited: false };
}
export async function rateLimitDb(req: Request, { key, limit, windowMs }: { key: string; limit: number; windowMs: number }) {
  const sb = serviceClient();
  const k = `${key}:${clientIp(req)}`;
  const now = Date.now();
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs).toISOString();
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: row } = await sb.from('rate_limits').select('count').eq('key', k).eq('window_start', windowStart).maybeSingle();
    const count = row?.count ?? 0;
    if (count >= limit) {
      const retryAfter = Math.max(1, Math.ceil((new Date(windowStart).getTime() + windowMs - now) / 1000));
      return { limited: true, retryAfter };
    }
    if (row) {
      const { data: upd } = await sb.from('rate_limits').update({ count: count + 1 })
        .eq('key', k).eq('window_start', windowStart).eq('count', count).select('key');
      if (upd?.length) return { limited: false, count: count + 1 };
      continue;
    }
    const { error } = await sb.from('rate_limits').insert({ key: k, window_start: windowStart, count: 1 });
    if (!error) {
      Promise.resolve(sb.from('rate_limits').delete().lt('window_start', new Date(now - windowMs * 3).toISOString())).then(() => {}).catch(() => {});
      return { limited: false, count: 1 };
    }
  }
  return { limited: false };
}

/* ---------------- Misc ---------------- */

export function logApi(route: string, req: Request, status: number, extra = '') {
  const line = { t: new Date().toISOString(), route, method: req.method, status, ...(extra ? { note: String(extra).slice(0, 160) } : {}) };
  if (status >= 500) console.error('[fn]', JSON.stringify(line));
  else console.log('[fn]', JSON.stringify(line));
}

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

export function slugify(text: string): string {
  return String(text).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '').slice(0, 80);
}

export function randHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function newOrderId(): string {
  const t = Date.now().toString(36).toUpperCase().slice(-4);
  return `DJS-${t}${randHex(3).toUpperCase()}`;
}

export async function audit(actorEmail: string, action: string, detail = ''): Promise<void> {
  try {
    await serviceClient().from('admin_audit_log').insert({
      actor: String(actorEmail || 'admin').slice(0, 160),
      action: String(action).slice(0, 60),
      detail: String(detail).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, '[email]').slice(0, 300),
    });
  } catch { /* never break the operation */ }
}

export const PUBLIC_PRODUCT_COLS =
  'id,name,slug,description,price,original_price,track_count,tags,is_bestseller,is_featured,status,artwork_url,preview_note,genre_id,collection_id,created_at,genres(id,name,slug,accent)';
export const META_COLS = ',product_meta(preview_audio_url,sort_order,is_available,seo_title,seo_desc),collection_products(collection_id)';

/* ---------------- Email (Resend) with one retry ---------------- */

export function brandEmail(title: string, inner: string): string {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#0a0a0b;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:560px;margin:0 auto;padding:32px 16px;">
    <div style="background:#131316;border:1px solid #2a2a30;border-radius:16px;overflow:hidden;">
      <div style="padding:24px 28px;border-bottom:1px solid #2a2a30;background:linear-gradient(90deg,#17171c,#1c1712);">
        <span style="font-size:20px;font-weight:800;letter-spacing:2px;color:#d8b45a;">DJ SHAGGY</span>
        <span style="float:right;font-size:11px;color:#9a9aa3;letter-spacing:1px;">PREMIUM DJ PLAYLISTS</span>
      </div>
      <div style="padding:28px;">
        <h1 style="margin:0 0 16px;font-size:20px;color:#f5f2ea;">${title}</h1>
        <div style="color:#c9ccd3;font-size:14px;line-height:1.7;">${inner}</div>
      </div>
      <div style="padding:18px 28px;border-top:1px solid #2a2a30;color:#77777f;font-size:11px;line-height:1.6;">
        This is an automated message from DJ SHAGGY. If you did not place this order, please contact support.
      </div>
    </div>
  </div></body></html>`;
}

export async function sendEmail({ to, subject, html }: { to: string; subject: string; html: string }): Promise<{ sent: boolean; reason?: string }> {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return { sent: false, reason: 'RESEND_API_KEY is not configured' };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: Deno.env.get('RESEND_FROM') || 'DJ SHAGGY <onboarding@resend.dev>',
          to: [to], subject, html,
        }),
      });
      if (r.ok) return { sent: true };
      const t = await r.text();
      if (r.status >= 500 && attempt === 0) { await new Promise((res) => setTimeout(res, 1500)); continue; }
      return { sent: false, reason: `Resend error ${r.status}: ${t.slice(0, 300)}` };
    } catch (e: any) {
      if (attempt === 0) { await new Promise((res) => setTimeout(res, 1500)); continue; }
      return { sent: false, reason: e.message };
    }
  }
  return { sent: false, reason: 'Email failed after retry' };
}

/* ---------------- Google Drive (Deno-native service-account JWT) ---------------- */

function pemToDer(pem: string): Uint8Array {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function b64url(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function serviceAccountToken(sa: any): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/drive.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600,
  }));
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key) as BufferSource,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${b64url(new Uint8Array(sig))}`;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(j.error_description || 'Service account auth failed');
  return j.access_token;
}

export function driveConfig() {
  const parent = Deno.env.get('GOOGLE_DRIVE_FOLDER_ID') || '';
  const apiKey = Deno.env.get('GOOGLE_DRIVE_API_KEY') || '';
  let sa: any = null;
  if (Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON')) {
    try { sa = JSON.parse(Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON')!); } catch { sa = null; }
  }
  // Individual folder mappings do not require the legacy parent folder ID.
  return { parent, apiKey, sa, configured: !!(apiKey || sa), _token: null as string | null };
}

export async function driveFetchJson(params: URLSearchParams, cfg: any, attempt = 0): Promise<any> {
  const headers: Record<string, string> = {};
  let url = `https://www.googleapis.com/drive/v3/files?${params}`;
  if (cfg.sa) {
    if (!cfg._token) cfg._token = await serviceAccountToken(cfg.sa);
    headers.Authorization = `Bearer ${cfg._token}`;
  } else if (cfg.apiKey) {
    url += `&key=${cfg.apiKey}`;
  } else {
    const e: any = new Error('Google Drive is not configured'); e.status = 400; throw e;
  }
  const r = await fetch(url, { headers });
  if (r.status === 429 && attempt < 3) {
    await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
    return driveFetchJson(params, cfg, attempt + 1);
  }
  if (r.status === 401 && cfg.sa && attempt === 0) {
    cfg._token = null;
    return driveFetchJson(params, cfg, 1);
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e: any = new Error(j?.error?.message || `Drive API error ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return j;
}

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* ---------------- WhatsApp Business Cloud API (real Meta integration) ----------------
 * Secrets: WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_NOTIFY_TO.
 * Without them, notifications skip gracefully (never fake success). */
export async function notifyWhatsApp(text: string): Promise<{ sent: boolean; reason?: string }> {
  const token = Deno.env.get('WHATSAPP_TOKEN');
  const phoneId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
  const to = Deno.env.get('WHATSAPP_NOTIFY_TO');
  if (!token || !phoneId || !to) return { sent: false, reason: 'WhatsApp Business API secrets not configured' };
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: text.slice(0, 1000) },
      }),
    });
    if (!r.ok) {
      const t = await r.text();
      return { sent: false, reason: `WhatsApp API ${r.status}: ${t.slice(0, 200)}` };
    }
    return { sent: true };
  } catch (e: any) {
    return { sent: false, reason: e.message };
  }
}
