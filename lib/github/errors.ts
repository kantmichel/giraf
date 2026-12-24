import { RequestError } from "@octokit/request-error";

export class GitHubApiError extends Error {
  constructor(
    message: string,
    public statusCode: number,
    public rateLimitRemaining?: number
  ) {
    super(message);
    this.name = "GitHubApiError";
  }
}

/** One line for a failed GraphQL call. GitHub repeats the same error for every
 *  field it left empty (3,256 times for one Projects query), so equal ones are
 *  counted instead of printed. */
export function describeGraphqlError(error: unknown): string {
  const errors = (error as { errors?: { type?: string; message?: string }[] })?.errors;
  if (!Array.isArray(errors) || errors.length === 0) {
    return error instanceof Error ? error.message : String(error);
  }
  const counts = new Map<string, number>();
  for (const e of errors) {
    const line = `${e.type ?? "ERROR"}: ${e.message}`;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts].map(([line, n]) => (n > 1 ? `${line} (${n} times)` : line)).join(" | ");
}

export function handleGitHubError(error: unknown): never {
  if (error instanceof RequestError) {
    const remaining = error.response?.headers["x-ratelimit-remaining"]
      ? Number(error.response.headers["x-ratelimit-remaining"])
      : undefined;

    if (error.status === 401) {
      throw new GitHubApiError("GitHub token expired or invalid", 401, remaining);
    }
    if (error.status === 403) {
      throw new GitHubApiError(
        "Rate limit exceeded or insufficient permissions",
        403,
        remaining
      );
    }
    if (error.status === 404) {
      throw new GitHubApiError("Repository or resource not found", 404, remaining);
    }
    if (error.status === 422) {
      throw new GitHubApiError("Validation failed", 422, remaining);
    }
    throw new GitHubApiError(error.message, error.status, remaining);
  }
  throw error;
}
