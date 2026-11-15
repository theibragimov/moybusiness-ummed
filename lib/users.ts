import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Data access for the `app_users` table (see supabase/app_users.sql). Server-only:
// uses the service role key. Login lookups that must also run in middleware live in lib/auth.ts.

let client: SupabaseClient | null = null;

function db(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY is not set");
  client = createClient(url, key, { auth: { persistSession: false } });
  return client;
}

export interface AppUser {
  id: string;
  username: string;
  active: boolean;
  created_at: string;
  last_login_at: string | null;
}

const TABLE = "app_users";

export async function listUsers(): Promise<AppUser[]> {
  const { data, error } = await db()
    .from(TABLE)
    .select("id, username, active, created_at, last_login_at")
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data as AppUser[];
}

export async function insertUser(username: string, passwordHash: string): Promise<"ok" | "exists"> {
  const { error } = await db().from(TABLE).insert({ username, password_hash: passwordHash });
  if (error) {
    if (error.code === "23505") return "exists";
    throw new Error(`Supabase: ${error.message}`);
  }
  return "ok";
}

async function currentVersion(id: string): Promise<number> {
  const { data, error } = await db().from(TABLE).select("session_version").eq("id", id).single();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data as { session_version: number }).session_version;
}

/** Enabling/disabling also bumps session_version, so a disabled user is logged out everywhere. */
export async function setUserActive(id: string, active: boolean): Promise<void> {
  const v = await currentVersion(id);
  const { error } = await db().from(TABLE).update({ active, session_version: v + 1 }).eq("id", id);
  if (error) throw new Error(`Supabase: ${error.message}`);
}

/** New password logs the user out of all devices. */
export async function setUserPassword(id: string, passwordHash: string): Promise<void> {
  const v = await currentVersion(id);
  const { error } = await db()
    .from(TABLE)
    .update({ password_hash: passwordHash, session_version: v + 1 })
    .eq("id", id);
  if (error) throw new Error(`Supabase: ${error.message}`);
}

export async function deleteUser(id: string): Promise<void> {
  const { error } = await db().from(TABLE).delete().eq("id", id);
  if (error) throw new Error(`Supabase: ${error.message}`);
}

export async function touchLastLogin(id: string): Promise<void> {
  const { error } = await db().from(TABLE).update({ last_login_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(`Supabase: ${error.message}`);
}
