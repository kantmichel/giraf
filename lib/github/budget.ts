import { RESERVE_FRACTION } from "@/lib/constants";
import { GitHubApiError } from "./errors";

/**
 * Keeps Gira from spending a person's whole hourly GitHub allowance.
 *
 * The allowance belongs to the person, not to Gira: `gh`, CI scripts and
 * editors signed in as them draw from the same 5,000. So Gira stops reading
 * when a tenth is left and waits for the hourly reset. Writes still go
 * through, because someone is waiting for those.
 *
 * Every response says what is left, so this costs no requests. It lives in the
 * one client all requests pass through (lib/github/client.ts), which means a
 * new route or a polling mistake cannot get around it.
 */

type Resource = "core" | "graphql" | "search";
type Headers = Record<string, unknown>;

interface Window {
  limit: number;
  remaining: number;
  /** Epoch milliseconds. */
  reset: number;
}

function resourceOf(url: string): Resource {
  const path = url.replace(/^https?:\/\/[^/]+/, "");
  if (path.startsWith("/graphql")) return "graphql";
  if (path.startsWith("/search/")) return "search";
  return "core";
}

export class RequestBudget {
  private windows = new Map<string, Window>();
  /** Set by a `retry-after`: GitHub's limit on bursts, apart from the hourly one. */
  private blockedUntil = 0;

  /** Learn from a response, successful or not. */
  record(headers: Headers | undefined): void {
    if (!headers) return;
    const retryAfter = Number(headers["retry-after"]);
    if (retryAfter > 0) {
      this.blockedUntil = Math.max(this.blockedUntil, Date.now() + retryAfter * 1000);
    }

    const resource = headers["x-ratelimit-resource"];
    const limit = Number(headers["x-ratelimit-limit"]);
    const remaining = Number(headers["x-ratelimit-remaining"]);
    const reset = Number(headers["x-ratelimit-reset"]) * 1000;
    if (typeof resource !== "string" || !limit || Number.isNaN(remaining) || !reset) return;

    // Parallel responses arrive out of order: within one window the lowest
    // count is the latest, and an older window says nothing any more.
    const known = this.windows.get(resource);
    if (known && reset < known.reset) return;
    this.windows.set(resource, {
      limit,
      reset,
      remaining: known?.reset === reset ? Math.min(known.remaining, remaining) : remaining,
    });
  }

  /** Why a read of this URL has to wait, or null when it can go ahead. */
  refusal(url: string): GitHubApiError | null {
    const now = Date.now();
    if (now < this.blockedUntil) {
      return new GitHubApiError(
        `GitHub asked for a pause, reading resumes in ${Math.ceil((this.blockedUntil - now) / 1000)} s`,
        429
      );
    }
    const resource = resourceOf(url);
    const window = this.windows.get(resource);
    if (!window || now >= window.reset) return null;
    if (window.remaining > window.limit * RESERVE_FRACTION) return null;
    return new GitHubApiError(
      `Reading paused: ${window.remaining} of ${window.limit} GitHub ${resource} requests left, resets in ${Math.ceil((window.reset - now) / 60_000)} min`,
      429,
      window.remaining
    );
  }
}
