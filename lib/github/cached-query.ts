import type { Octokit } from "@octokit/rest";

/**
 * GraphQL has no 304 (see lib/github/client.ts for REST), so every query costs
 * points each time. This remembers an answer for a while, per person:
 *
 * - callers that ask at the same moment share one query;
 * - a failure is remembered too. A query GitHub refuses will be refused again,
 *   and retrying it on every board load is how a limit gets used up;
 * - after a failure the last good answer is served when there is one;
 * - an answer just past its time is served while a new one is fetched, so only
 *   the first load, or one after a long pause, waits for GitHub.
 */
interface Entry<T> {
  pending: Promise<T> | null;
  good: { value: T } | null;
  error: unknown;
  settledAt: number;
}

declare global {
  var __githubQueryCache: WeakMap<Octokit, Map<string, Entry<unknown>>> | undefined;
}

const caches = (globalThis.__githubQueryCache ??= new WeakMap());
const MAX_ENTRIES = 500;
/** How long past fetching an answer may still be shown, in TTLs. */
const SERVE_STALE_TTLS = 3;

export async function cachedQuery<T>(
  octokit: Octokit,
  key: string,
  ttlMs: number,
  run: () => Promise<T>
): Promise<T> {
  let cache = caches.get(octokit);
  if (!cache) caches.set(octokit, (cache = new Map()));

  let entry = cache.get(key) as Entry<T> | undefined;
  if (!entry) {
    entry = { pending: null, good: null, error: null, settledAt: 0 };
    cache.set(key, entry as Entry<unknown>);
    if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  }
  const age = Date.now() - entry.settledAt;
  const stale = entry.good && age < ttlMs * SERVE_STALE_TTLS ? entry.good : null;
  if (entry.pending) return stale ? stale.value : entry.pending;
  if (age < ttlMs) {
    if (entry.good) return entry.good.value;
    throw entry.error;
  }

  const current = entry;
  current.pending = (async () => {
    try {
      const value = await run();
      current.good = { value };
      return value;
    } catch (error) {
      current.error = error;
      if (!current.good) throw error;
      console.error(`[github] ${key}: keeping the last good answer — ${error instanceof Error ? error.message.slice(0, 200) : error}`);
      return current.good.value;
    } finally {
      current.settledAt = Date.now();
      current.pending = null;
    }
  })();
  // With a good answer in hand the refresh never rejects, see above.
  return stale ? stale.value : current.pending;
}
