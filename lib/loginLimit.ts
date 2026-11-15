import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Brute-force protection for the login form.
//
// Each failed attempt is counted twice: per IP address and per username. After
// MAX_FAILURES failures inside WINDOW_MS the key is locked for LOCK_MS, so nobody can
// sit and guess passwords — neither one attacker trying many accounts, nor many IPs
// hammering one account (the admin).
//
// Counters live in the Supabase table `login_attempts` (supabase/security.sql) so they
// are shared by every Vercel instance. If that table is missing or the database is
// unreachable, an in-memory counter (per instance) is used instead — weaker, never zero.

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const TABLE = "login_attempts";

interface Entry {
  failures: number;
  first_at: number;
  locked_until: number;
}

const memory = new Map<string, Entry>();

let client: SupabaseClient | null = null;
function db(): SupabaseClient | null {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  client = createClient(url, key, { auth: { persistSession: false } });
  return client;
}

async function load(key: string): Promise<Entry | null> {
  const c = db();
  if (c) {
    const { data, error } = await c
      .from(TABLE)
      .select("failures, first_at, locked_until")
      .eq("key", key)
      .maybeSingle();
    if (!error) {
      if (!data) return null;
      return {
        failures: data.failures,
        first_at: new Date(data.first_at).getTime(),
        locked_until: data.locked_until ? new Date(data.locked_until).getTime() : 0,
      };
    }
    console.error("[loginLimit] falling back to memory:", error.message);
  }
  return memory.get(key) ?? null;
}

async function save(key: string, e: Entry): Promise<void> {
  memory.set(key, e);
  const c = db();
  if (!c) return;
  const { error } = await c.from(TABLE).upsert({
    key,
    failures: e.failures,
    first_at: new Date(e.first_at).toISOString(),
    locked_until: e.locked_until ? new Date(e.locked_until).toISOString() : null,
  });
  if (error) console.error("[loginLimit] save failed:", error.message);
}

async function clear(key: string): Promise<void> {
  memory.delete(key);
  const c = db();
  if (!c) return;
  await c.from(TABLE).delete().eq("key", key);
}

function keys(ip: string, username: string): string[] {
  return [`ip:${ip}`, `user:${username}`];
}

/** Seconds until the caller may try again, or 0 if not locked. */
export async function lockedForSeconds(ip: string, username: string): Promise<number> {
  const now = Date.now();
  let wait = 0;
  for (const k of keys(ip, username)) {
    try {
      const e = await load(k);
      if (e && e.locked_until > now) wait = Math.max(wait, Math.ceil((e.locked_until - now) / 1000));
    } catch (err) {
      console.error("[loginLimit] check failed:", err);
    }
  }
  return wait;
}

export async function recordFailure(ip: string, username: string): Promise<void> {
  const now = Date.now();
  for (const k of keys(ip, username)) {
    try {
      const prev = await load(k);
      const fresh = !prev || now - prev.first_at > WINDOW_MS;
      const e: Entry = fresh
        ? { failures: 1, first_at: now, locked_until: 0 }
        : { ...prev, failures: prev.failures + 1 };
      if (e.failures >= MAX_FAILURES) e.locked_until = now + LOCK_MS;
      await save(k, e);
    } catch (err) {
      console.error("[loginLimit] record failed:", err);
    }
  }
}

export async function recordSuccess(ip: string, username: string): Promise<void> {
  await Promise.all(keys(ip, username).map((k) => clear(k).catch(() => {})));
}
