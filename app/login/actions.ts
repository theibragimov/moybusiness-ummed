"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  adminUsername,
  createSessionToken,
  fetchUserByUsername,
  safeEqual,
  verifyPassword,
} from "@/lib/auth";
import { touchLastLogin } from "@/lib/users";
import { lockedForSeconds, recordFailure, recordSuccess } from "@/lib/loginLimit";

export type LoginState = { error: "invalid" | "disabled" | "server" | "locked"; username?: string } | null;

function safeNext(raw: FormDataEntryValue | null): string {
  const n = typeof raw === "string" ? raw : "";
  // Only same-site relative paths, never "//evil.com".
  return n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/login") ? n : "/";
}

/** The visitor's IP as Vercel reports it (first hop of x-forwarded-for). */
async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "unknown").trim().slice(0, 64);
}

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const res = await attemptLogin(form);
  // Hand the typed username back so the form can keep it (React 19 resets forms after an action).
  return res ? { ...res, username: String(form.get("username") ?? "").slice(0, 64) } : res;
}

async function attemptLogin(form: FormData): Promise<LoginState> {
  const username = String(form.get("username") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const next = safeNext(form.get("next"));
  if (!username || !password || username.length > 64 || password.length > 256) return { error: "invalid" };

  const ip = await clientIp();
  if ((await lockedForSeconds(ip, username)) > 0) return { error: "locked" };

  let token: string | null = null;
  try {
    const admin = adminUsername();
    const adminPass = process.env.ADMIN_PASSWORD;
    if (admin && adminPass && username === admin) {
      if (safeEqual(password, adminPass)) token = await createSessionToken({ u: admin, a: true, v: 0 });
    } else {
      const row = await fetchUserByUsername(username);
      if (row && (await verifyPassword(password, row.password_hash))) {
        if (!row.active) {
          await recordFailure(ip, username);
          return { error: "disabled" };
        }
        token = await createSessionToken({ u: row.username, a: false, v: row.session_version });
        await touchLastLogin(row.id).catch(() => {});
      }
    }
  } catch (e) {
    console.error("login failed", e);
    return { error: "server" };
  }

  if (!token) {
    await recordFailure(ip, username);
    console.warn(`[login] failed attempt user=${JSON.stringify(username)} ip=${ip}`);
    await new Promise((r) => setTimeout(r, 600)); // slow down password guessing
    return { error: "invalid" };
  }

  await recordSuccess(ip, username);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  redirect(next);
}

export async function logoutAction(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
