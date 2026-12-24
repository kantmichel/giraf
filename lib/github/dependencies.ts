import type { Octokit } from "@octokit/rest";
import type { IssueRef } from "@/types/github";
import { cachedQuery } from "./cached-query";
import { describeGraphqlError } from "./errors";

/**
 * Blocked-by edges for one repo, keyed by the blocked issue's number.
 * A blocker may live in another repo, so every edge carries its full ref.
 */
export type BlockedByMap = Map<number, IssueRef[]>;

interface DependencyQueryResult {
  repository: {
    issues: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: {
        number: number;
        blockedBy: {
          nodes: {
            number: number;
            title: string;
            state: "OPEN" | "CLOSED";
            url: string;
            repository: { name: string; owner: { login: string } };
          }[];
        };
      }[];
    };
  };
}

// GraphQL bills by requested node count, and connections multiply: nesting a
// 20-label list inside a 20-blocker list inside 100 issues asks for 40,000
// nodes a page and burns the hourly budget in a handful of board loads. Only
// the blocker's own fields are fetched here; its Gira status is filled in from
// the issues already loaded, which costs nothing.
const DEPENDENCY_QUERY = `
  query($owner: String!, $repo: String!, $states: [IssueState!], $since: DateTime, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      issues(first: 100, states: $states, filterBy: { since: $since }, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number
          blockedBy(first: 10) {
            nodes {
              number
              title
              state
              url
              repository { name owner { login } }
            }
          }
        }
      }
    }
  }
`;

// A board load asks this of every tracked repo, about 17 points together, and
// the board, the triage list and the triage counter in the sidebar each poll.
// Uncached that came near the 5,000 points an hour by itself on the agents page.
const CACHE_TTL = 5 * 60 * 1000;

/**
 * Fetch every blocked-by edge in a repo. Issues with no blocker are omitted,
 * so the map is usually far smaller than the issue count.
 *
 * GitHub exposes dependencies per issue over REST, which would be one call per
 * row; GraphQL returns a whole page of edges at once.
 *
 * `since` keeps to issues updated from then on, like the issue list it goes
 * with. Without it, a closed list walks every issue the repo ever closed.
 */
export async function listBlockedBy(
  octokit: Octokit,
  owner: string,
  repo: string,
  state: "open" | "closed" | "all" = "open",
  since?: string
): Promise<BlockedByMap> {
  // Whole days: a caller's "30 days ago" differs by the millisecond and would
  // never find the previous answer. Rounding down only adds a few issues.
  const sinceDay = since ? `${since.slice(0, 10)}T00:00:00Z` : null;
  try {
    return await cachedQuery(
      octokit,
      `dependencies ${owner}/${repo} ${state} ${sinceDay ?? ""}`,
      CACHE_TTL,
      () => queryBlockedBy(octokit, owner, repo, state, sinceDay)
    );
  } catch (error) {
    // Dependencies are an enrichment, not the board's reason for existing.
    // GitHub's issue-dependency fields are newer than the rest of the API and
    // are not available to every token, so a failure here degrades to "no
    // dependencies known" instead of emptying the issue list.
    console.error(
      `[dependencies] ${owner}/${repo}: falling back to no dependencies — ${describeGraphqlError(error)}`
    );
    return new Map();
  }
}

async function queryBlockedBy(
  octokit: Octokit,
  owner: string,
  repo: string,
  state: "open" | "closed" | "all",
  since: string | null
): Promise<BlockedByMap> {
  const states =
    state === "all" ? ["OPEN", "CLOSED"] : [state.toUpperCase()];
  const blockedBy: BlockedByMap = new Map();
  let cursor: string | null = null;

  do {
    const result: DependencyQueryResult = await octokit.graphql(
      DEPENDENCY_QUERY,
      { owner, repo, states, since, cursor }
    );
    const page = result.repository.issues;
    for (const node of page.nodes) {
      if (node.blockedBy.nodes.length === 0) continue;
      blockedBy.set(
        node.number,
        node.blockedBy.nodes.map((b) => ({
          owner: b.repository.owner.login,
          repo: b.repository.name,
          number: b.number,
          title: b.title,
          state: b.state === "CLOSED" ? ("closed" as const) : ("open" as const),
          status: null,
          htmlUrl: b.url,
        }))
      );
    }
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (cursor);

  return blockedBy;
}
