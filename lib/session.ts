import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySessionToken, type SessionPayload } from "@/lib/auth";

export interface CurrentUser {
  username: string;
  isAdmin: boolean;
}

/** The logged-in user for this request (middleware has already checked it is still valid). */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const p = await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  return p ? { username: p.u, isAdmin: p.a } : null;
}

export async function getSession(): Promise<SessionPayload | null> {
  return verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
}

/** Throws unless the caller is the main admin — use at the top of every admin server action. */
export async function requireAdmin(): Promise<SessionPayload> {
  const p = await getSession();
  if (!p?.a) throw new Error("Forbidden");
  return p;
}

/** Throws unless someone is logged in — use at the top of every server action (defense in depth behind proxy.ts). */
export async function requireUser(): Promise<SessionPayload> {
  const p = await getSession();
  if (!p) throw new Error("Unauthorized");
  return p;
}
