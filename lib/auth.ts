// Login sessions and password hashing. Runs both in middleware (Edge runtime) and in
// Node server code, so it only uses Web Crypto and fetch — no Node-only modules.
//
// Accounts:
//  - The main admin comes from env: ADMIN_USERNAME / ADMIN_PASSWORD. It always works,
//    even if the database is down, and is the only account that can manage others.
//  - Everyone else lives in the Supabase table `app_users` (see supabase/app_users.sql)
//    and is added / disabled / removed from the /admin page.
//
// A session is a signed cookie: base64url(JSON payload) + "." + HMAC-SHA256(AUTH_SECRET).
// For database users the middleware also re-checks the row (cached ~30s), so disabling
// someone or changing their password logs them out within half a minute.

export const SESSION_COOKIE = "ummed_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export interface SessionPayload {
  /** username */
  u: string;
  /** true only for the env admin */
  a: boolean;
  /** session version from app_users (0 for the admin) — bumped to revoke sessions */
  v: number;
  /** expiry, unix seconds */
  exp: number;
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

/** Constant-time comparison of two strings. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** The env admin's username, normalized the same way as login input. */
export function adminUsername(): string | null {
  const u = process.env.ADMIN_USERNAME?.trim().toLowerCase();
  return u ? u : null;
}

function authSecret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error("AUTH_SECRET is not set (needs 16+ characters)");
  return s;
}

let hmacKey: Promise<CryptoKey> | null = null;
function getHmacKey(): Promise<CryptoKey> {
  if (!hmacKey) {
    hmacKey = crypto.subtle.importKey(
      "raw",
      enc.encode(authSecret()),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
  }
  return hmacKey;
}

async function sign(data: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await getHmacKey(), enc.encode(data));
  return b64url(new Uint8Array(sig));
}

export async function createSessionToken(p: Omit<SessionPayload, "exp">): Promise<string> {
  const payload: SessionPayload = { ...p, exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return `${body}.${await sign(body)}`;
}

/** Checks the signature and expiry only (no database lookup). */
export async function verifySessionToken(token: string | undefined | null): Promise<SessionPayload | null> {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    if (!safeEqual(sig, await sign(body))) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body))) as SessionPayload;
    if (typeof p.u !== "string" || typeof p.exp !== "number") return null;
    if (p.exp < Date.now() / 1000) return null;
    // An admin token is only valid while that name is still the configured admin.
    if (p.a && p.u !== adminUsername()) return null;
    return p;
  } catch {
    return null;
  }
}

// ---------- password hashing (PBKDF2-SHA256) ----------

const PBKDF2_ITERATIONS = 100_000;

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256
  );
  return new Uint8Array(bits);
}

/** Returns "pbkdf2$<iterations>$<salt>$<hash>". */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64url(salt)}$${b64url(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, iter, salt, hash] = stored.split("$");
  if (algo !== "pbkdf2" || !iter || !salt || !hash) return false;
  const got = await pbkdf2(password, fromB64url(salt), Number(iter));
  return safeEqual(b64url(got), hash);
}

// ---------- app_users lookups over Supabase REST (works in Edge) ----------

export interface AppUserRow {
  id: string;
  username: string;
  password_hash: string;
  active: boolean;
  session_version: number;
  created_at: string;
  last_login_at: string | null;
}

function supabaseHeaders(): Record<string, string> {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!process.env.SUPABASE_URL || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY is not set");
  return { apikey: key, Authorization: `Bearer ${key}` };
}

export async function fetchUserByUsername(username: string): Promise<AppUserRow | null> {
  const url = `${process.env.SUPABASE_URL}/rest/v1/app_users?select=*&username=eq.${encodeURIComponent(
    username
  )}&limit=1`;
  const res = await fetch(url, { headers: supabaseHeaders(), cache: "no-store" });
  if (!res.ok) throw new Error(`Supabase app_users: ${res.status} ${await res.text()}`);
  const rows = (await res.json()) as AppUserRow[];
  return rows[0] ?? null;
}

/**
 * One tiny read so Supabase sees activity every day. A free project is paused after a week
 * without requests, and the main admin's logins never touch the database, so on days only
 * the admin uses the site it would otherwise go quiet (and then nobody else can log in).
 */
export async function pingSupabase(): Promise<void> {
  const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/app_users?select=id&limit=1`, {
    headers: supabaseHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Supabase ping: ${res.status}`);
}

// Middleware re-checks database users at most every 30s per instance.
const STATUS_TTL_MS = 30_000;
const statusCache = new Map<string, { ok: boolean; at: number }>();

/** Is this session still allowed? The admin always is; DB users must be active with the same session version. */
export async function isSessionStillValid(p: SessionPayload): Promise<boolean> {
  if (p.a) return true;
  const key = `${p.u}:${p.v}`;
  const cached = statusCache.get(key);
  if (cached && Date.now() - cached.at < STATUS_TTL_MS) return cached.ok;
  try {
    const row = await fetchUserByUsername(p.u);
    const ok = !!row && row.active && row.session_version === p.v;
    statusCache.set(key, { ok, at: Date.now() });
    return ok;
  } catch {
    // Database unreachable: fall back to the last known answer, otherwise deny.
    return cached?.ok ?? false;
  }
}

/** Usernames: 3–32 chars, lowercase letters, digits, dot, dash, underscore. */
export function normalizeUsername(raw: string): string | null {
  const u = raw.trim().toLowerCase();
  return /^[a-z0-9._-]{3,32}$/.test(u) ? u : null;
}
