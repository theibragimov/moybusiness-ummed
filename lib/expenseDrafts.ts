import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

function admin(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY is not set");
  client = createClient(url, key, { auth: { persistSession: false } });
  return client;
}

export type ResolvedAccount = { kind: "cash" } | { kind: "account"; id: string; name: string };

export interface ExpenseDraftState {
  caption: string;
  amountSom: number | null;
  accountGuess: string | null;
  accountResolved: ResolvedAccount | null;
  counterpartyGuess: string | null;
  counterpartyResolved: { id: string; name: string } | null;
  purposeUz: string;
  photoFileId: string;
}

export type DraftStatus = "collecting" | "confirming" | "done" | "cancelled";

export interface ExpenseDraftRow {
  id: string;
  chat_id: string;
  status: DraftStatus;
  state: ExpenseDraftState;
  confirm_message_id: number | null;
}

const TABLE = "telegram_expense_drafts";

export async function getActiveDraft(chatId: string): Promise<ExpenseDraftRow | null> {
  const { data, error } = await admin()
    .from(TABLE)
    .select("*")
    .eq("chat_id", chatId)
    .in("status", ["collecting", "confirming"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data as ExpenseDraftRow | null;
}

/** Cancels any draft(s) left pending for this chat — called before starting a fresh one from a new photo. */
export async function cancelActiveDrafts(chatId: string): Promise<void> {
  const { error } = await admin()
    .from(TABLE)
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("chat_id", chatId)
    .in("status", ["collecting", "confirming"]);
  if (error) throw new Error(`Supabase: ${error.message}`);
}

export async function createDraft(chatId: string, state: ExpenseDraftState): Promise<ExpenseDraftRow> {
  const { data, error } = await admin()
    .from(TABLE)
    .insert({ chat_id: chatId, status: "collecting", state })
    .select("*")
    .single();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data as ExpenseDraftRow;
}

export async function updateDraft(
  id: string,
  patch: Partial<Pick<ExpenseDraftRow, "status" | "state" | "confirm_message_id">>
): Promise<void> {
  const { error } = await admin()
    .from(TABLE)
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`Supabase: ${error.message}`);
}

export async function getDraftById(id: string): Promise<ExpenseDraftRow | null> {
  const { data, error } = await admin().from(TABLE).select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data as ExpenseDraftRow | null;
}
