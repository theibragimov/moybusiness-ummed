import "server-only";

const BASE = "https://api.moysklad.ru/api/remap/1.2";

export function entityHref(type: string, id: string): string {
  return `${BASE}/entity/${type}/${id}`;
}

function token(): string {
  const t = process.env.MOYSKLAD_TOKEN;
  if (!t) throw new Error("MOYSKLAD_TOKEN is not set");
  return t;
}

export class MoySkladError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// MoySklad rejects overlapping requests from the same token (error 1073). Serialize
// every call through a single queue with a small gap between requests, and retry on 429.
let queue: Promise<unknown> = Promise.resolve();
const MIN_GAP_MS = 220;
let lastCallAt = 0;

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = Math.max(0, lastCallAt + MIN_GAP_MS - Date.now());
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCallAt = Date.now();
    return fn();
  });
  // keep the chain alive even if this call rejects
  queue = run.catch(() => undefined);
  return run as Promise<T>;
}

const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const OUTAGE_RETRIES = 3;
const OUTAGE_BACKOFF_MS = 1500;

async function rawFetch(url: string): Promise<Response> {
  return fetch(url, {
    headers: {
      Authorization: `Bearer ${token()}`,
      Accept: "application/json;charset=utf-8",
    },
    cache: "no-store",
  });
}

async function request<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
  const url = new URL(`${BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  const href = url.toString();

  return enqueue(async () => {
    let attempt = 0;
    let outage = 0;
    for (;;) {
      let res: Response;
      try {
        res = await rawFetch(href);
      } catch (err) {
        // Network blip (connection reset, DNS): retry a couple of times like a 5xx.
        if (outage < OUTAGE_RETRIES) {
          outage += 1;
          await new Promise((r) => setTimeout(r, OUTAGE_BACKOFF_MS * outage));
          continue;
        }
        throw err;
      }
      if (res.status === 429 && attempt < 4) {
        attempt += 1;
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      // MoySklad answers 502/503/504 for short outages; one failed page used to
      // take the whole report down with it. Reads are safe to repeat.
      if (TRANSIENT_STATUSES.has(res.status) && outage < OUTAGE_RETRIES) {
        outage += 1;
        await res.body?.cancel().catch(() => {});
        await new Promise((r) => setTimeout(r, OUTAGE_BACKOFF_MS * outage));
        continue;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new MoySkladError(res.status, `MoySklad ${res.status}: ${body.slice(0, 300)}`);
      }
      return res.json() as Promise<T>;
    }
  });
}

async function writeRequest<T>(path: string, init: RequestInit): Promise<T> {
  const href = `${BASE}/${path}`;
  return enqueue(async () => {
    let attempt = 0;
    for (;;) {
      const res = await fetch(href, {
        ...init,
        headers: {
          Authorization: `Bearer ${token()}`,
          Accept: "application/json;charset=utf-8",
          ...(init.headers ?? {}),
        },
        cache: "no-store",
      });
      if (res.status === 429 && attempt < 4) {
        attempt += 1;
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new MoySkladError(res.status, `MoySklad ${res.status}: ${body.slice(0, 500)}`);
      }
      if (res.status === 204) return undefined as T;
      return res.json() as Promise<T>;
    }
  });
}

/** POST a JSON body to a MoySklad entity endpoint (creates/updates a document). */
export function msPostJson<T>(path: string, body: unknown): Promise<T> {
  return writeRequest<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** PUT a JSON body to a MoySklad entity endpoint (updates an existing document). */
export function msPutJson<T>(path: string, body: unknown): Promise<T> {
  return writeRequest<T>(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Uploads a file as an attachment on an existing document (POST .../files, multipart/form-data). */
export function msPostFile<T>(path: string, filename: string, bytes: Buffer, mime: string): Promise<T> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type: mime }), filename);
  return writeRequest<T>(path, { method: "POST", body: form });
}

export interface MsListResponse<T> {
  meta: { size: number; limit: number; offset: number };
  rows: T[];
}

/** GET on a report/list endpoint, single page. */
export function msGet<T>(path: string, params: Record<string, string | number | undefined> = {}) {
  return request<T>(path, params);
}

/** Combine filter clauses with MoySklad's `;` filter syntax. */
export function buildFilter(clauses: string[]): string {
  return clauses.join(";");
}

/**
 * Fetch every row of a paginated list/report endpoint, following offset pagination.
 * Capped at maxRows to keep requests bounded.
 */
export async function fetchAllRows<T>(
  path: string,
  params: Record<string, string | number | undefined> = {},
  maxRows = 5000,
  pageLimit = 1000
): Promise<T[]> {
  const limit = pageLimit;
  let offset = 0;
  const all: T[] = [];
  for (;;) {
    const page = await msGet<MsListResponse<T>>(path, { ...params, limit, offset });
    all.push(...page.rows);
    offset += limit;
    if (page.rows.length < limit || offset >= page.meta.size || all.length >= maxRows) break;
  }
  return all;
}
