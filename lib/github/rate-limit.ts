import type { Octokit } from "@octokit/rest";
import type { RateLimitInfo } from "@/types/github";
import { handleGitHubError } from "./errors";

export async function getRateLimit(
  octokit: Octokit
): Promise<RateLimitInfo> {
  try {
    const { data } = await octokit.rest.rateLimit.get();
    const { core, graphql } = data.resources;

    return {
      limit: core.limit,
      remaining: core.remaining,
      reset: core.reset,
      used: core.used,
      graphql: graphql
        ? { limit: graphql.limit, remaining: graphql.remaining, reset: graphql.reset }
        : null,
    };
  } catch (error) {
    handleGitHubError(error);
  }
}
