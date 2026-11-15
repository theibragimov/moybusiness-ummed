import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken, isSessionStillValid } from "@/lib/auth";

// Paths reachable without logging in. The webhook/cron routes have their own secrets.
const PUBLIC_PREFIXES = [
  "/login",
  "/api/auth/",
  "/api/cron/",
  "/api/webhooks/",
  "/api/telegram/webhook",
];

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p))) {
    return NextResponse.next();
  }

  const session = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  const ok = session ? await isSessionStillValid(session) : false;
  if (ok) {
    if (pathname.startsWith("/admin") && !session!.a) {
      return NextResponse.redirect(new URL("/", req.url));
    }
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL("/login", req.url);
  if (pathname !== "/") url.searchParams.set("next", pathname + search);
  const res = NextResponse.redirect(url);
  if (session) res.cookies.delete(SESSION_COOKIE); // revoked or disabled
  return res;
}

export const config = {
  // Everything except Next's static files and the public images/icons.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|logo.png|robots.txt).*)"],
};
