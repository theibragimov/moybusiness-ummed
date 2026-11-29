import "server-only";
import { unstable_cache, updateTag } from "next/cache";

// MoySklad-backed report data is cached via Next's persistent Data Cache
// (not a plain in-process Map) so it survives cold serverless invocations —
// on Vercel, a fresh Lambda instance wipes in-process memory on essentially
// every request for a low-traffic app, which was forcing a full, slowly
// rate-limited MoySklad re-fetch (see lib/moysklad.ts's request queue) on
// nearly every page load. Data Cache entries are shared across instances and
// persist between requests, so navigation only pays that cost once per TTL.
const CACHE_TAG = "moysklad";
const REVALIDATE_SECONDS = 15 * 60;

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
  return unstable_cache(fn, [key], { revalidate: revalidateSeconds, tags: [CACHE_TAG] })();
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
  updateTag(CACHE_TAG); // server actions only — expires the entries immediately
}
