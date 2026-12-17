import "server-only";
import { unstable_cache, updateTag, revalidateTag } from "next/cache";

// MoySklad-backed report data is cached via Next's persistent Data Cache
// (not a plain in-process Map) so it survives cold serverless invocations —
// on Vercel, a fresh Lambda instance wipes in-process memory on essentially
// every request for a low-traffic app, which was forcing a full, slowly
// rate-limited MoySklad re-fetch (see lib/moysklad.ts's request queue) on
// nearly every page load. Data Cache entries are shared across instances and
// persist between requests, so navigation only pays that cost once per TTL.
//
// Data stays until someone presses "Yangilash" (or the morning cron renews it):
// switching sections must never wait on MoySklad again just because 15 minutes
// passed. Keys that include today's date still roll over each day.
const CACHE_TAG = "moysklad";
const REVALIDATE_SECONDS = 7 * 24 * 60 * 60;

// In-flight loads in this server instance. Vercel (fluid compute) serves several
// requests from one process: without this, a page asking for data the background
// warm-up is already loading would queue a second, identical set of MoySklad
// requests behind the first (lib/moysklad.ts serializes them) and hang.
const inFlight = new Map<string, Promise<unknown>>();

/**
 * Values passed through here must be JSON-serializable (the Data Cache
 * round-trips them through JSON) — a `Map`, `Set`, or class instance will
 * silently come back as `{}`. Use plain objects/arrays/records instead.
 */
export function cached<T>(
  key: string,
  fn: () => Promise<T>,
  revalidateSeconds: number = REVALIDATE_SECONDS
): Promise<T> {
  const running = inFlight.get(key);
  if (running) return running as Promise<T>;
  const p = unstable_cache(fn, [key], { revalidate: revalidateSeconds, tags: [CACHE_TAG] })();
  inFlight.set(key, p);
  p.finally(() => inFlight.delete(key)).catch(() => {});
  return p;
}

/**
 * For data that never changes once written (e.g. a finished month's profit
 * report). Kept under a separate tag, so the Refresh button doesn't throw it
 * away and force minutes of slow MoySklad re-fetching.
 */
export function cachedStable<T>(key: string, fn: () => Promise<T>, revalidateSeconds: number): Promise<T> {
  return unstable_cache(fn, [key], { revalidate: revalidateSeconds, tags: ["moysklad-stable"] })();
}

export function bumpCacheEpoch() {
  inFlight.clear();
  updateTag(CACHE_TAG); // server actions only — expires the entries immediately
}

/** Same as bumpCacheEpoch, for route handlers (the morning cron), where updateTag is not allowed. */
export function expireCacheFromRoute() {
  inFlight.clear();
  revalidateTag(CACHE_TAG, { expire: 0 });
}
