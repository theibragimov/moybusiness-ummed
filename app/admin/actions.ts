"use server";

import { revalidatePath } from "next/cache";
import { adminUsername, hashPassword, normalizeUsername } from "@/lib/auth";
import { requireAdmin } from "@/lib/session";
import { deleteUser, insertUser, setUserActive, setUserPassword } from "@/lib/users";

export type AdminResult = { ok: true } | { ok: false; error: "exists" | "username" | "password" | "adminName" | "server" };

const MIN_PASSWORD = 8;

export async function addUserAction(_prev: AdminResult | null, form: FormData): Promise<AdminResult> {
  await requireAdmin();
  const username = normalizeUsername(String(form.get("username") ?? ""));
  const password = String(form.get("password") ?? "");
  if (!username) return { ok: false, error: "username" };
  if (username === adminUsername()) return { ok: false, error: "adminName" };
  if (password.length < MIN_PASSWORD) return { ok: false, error: "password" };
  try {
    const r = await insertUser(username, await hashPassword(password));
    if (r === "exists") return { ok: false, error: "exists" };
  } catch (e) {
    console.error(e);
    return { ok: false, error: "server" };
  }
  revalidatePath("/admin");
  return { ok: true };
}

export async function toggleUserAction(id: string, active: boolean): Promise<void> {
  await requireAdmin();
  await setUserActive(id, active);
  revalidatePath("/admin");
}

export async function resetPasswordAction(id: string, password: string): Promise<AdminResult> {
  await requireAdmin();
  if (password.length < MIN_PASSWORD) return { ok: false, error: "password" };
  try {
    await setUserPassword(id, await hashPassword(password));
  } catch (e) {
    console.error(e);
    return { ok: false, error: "server" };
  }
  revalidatePath("/admin");
  return { ok: true };
}

export async function deleteUserAction(id: string): Promise<void> {
  await requireAdmin();
  await deleteUser(id);
  revalidatePath("/admin");
}
