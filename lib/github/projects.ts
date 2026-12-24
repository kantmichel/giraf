import type { Octokit } from "@octokit/rest";
import type { FeatureRef, NormalizedIssue } from "@/types/github";
import { EPIC_ISSUE_TYPE } from "@/lib/work-kind";
import { cachedQuery } from "./cached-query";
import { describeGraphqlError } from "./errors";

/**
 * An open org Project, read as a feature: its tickets, in the Project's own
 * order. Projects are GitHub's cross-repo grouping, so a feature can hold
 * tickets from every repo it touches.
 */
export interface FeatureProject {
  owner: string;
  number: number;
  title: string;
  url: string;
  /** Issues in the Project, in its order. Draft items and PRs are left out.
   *  The epic, if it has one, is among them. */
  items: ProjectItem[];
  /** The item of type Epic: the Project's context, not work. The first one
   *  when someone typed several. */
  epic: ProjectItem | null;
}

export interface ProjectItem {
  owner: string;
  repo: string;
  number: number;
  /** GitHub's issue type, for the epic. */
  type: string | null;
  closed: boolean;
  /** The parent issue, `owner/repo#number`: suggests the epic where none is typed. */
  parent: string | null;
}

interface ItemNode {
  content: {
    __typename: string;
    number?: number;
    state?: string;
    issueType?: { name: string } | null;
    parent?: { number: number; repository: { name: string; owner: { login: string } } } | null;
    repository?: { name: string; owner: { login: string } };
  } | null;
}

interface ItemsPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: ItemNode[];
}

interface ProjectsQueryResult {
  organization: {
    projectsV2: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: {
        id: string;
        number: number;
        title: string;
        url: string;
        closed: boolean;
        items: ItemsPage;
      }[];
    };
  } | null;
}

interface ItemsQueryResult {
  node: { items: ItemsPage } | null;
}

// Shallow on purpose (see "Watch the cost of GraphQL queries" in CLAUDE.md):
// per item the issue's number, repo, state, type and parent, all single
// objects, no connection under it. Titles, labels and status are already on
// the issues the board loaded.
//
// The points are not the only limit. GitHub also caps the work one query may
// do, and past it answers RESOURCE_LIMITS_EXCEEDED: 20 Projects of up to 100
// items in one query cost 1 point on 4 Nov 2026 and was refused every time on
// 24 Dec, once the Projects had grown. So this asks for a few at a time, and
// only for open ones.
const ISSUE_FIELDS = "number state issueType { name } parent { number repository { name owner { login } } } repository { name owner { login } }";

const PROJECTS_QUERY = `
  query($owner: String!, $first: Int!, $cursor: String) {
    organization(login: $owner) {
      projectsV2(first: $first, after: $cursor, query: "is:open") {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          number
          title
          url
          closed
          items(first: 100, orderBy: { field: POSITION, direction: ASC }) {
            pageInfo { hasNextPage endCursor }
            nodes {
              content {
                __typename
                ... on Issue { ${ISSUE_FIELDS} }
              }
            }
          }
        }
      }
    }
  }
`;

// Only for a Project with more than 100 items: 8 of 34 on 24 Dec 2026.
const MORE_ITEMS_QUERY = `
  query($id: ID!, $cursor: String) {
    node(id: $id) {
      ... on ProjectV2 {
        items(first: 100, after: $cursor, orderBy: { field: POSITION, direction: ASC }) {
          pageInfo { hasNextPage endCursor }
          nodes {
            content {
              __typename
              ... on Issue { ${ISSUE_FIELDS} }
            }
          }
        }
      }
    }
  }
`;

// Projects change when someone plans, not on every board load. A full read of
// flipstream-io took 45 queries on 24 Dec 2026, so every five minutes is about
// 540 points an hour while someone has Gira open.
const CACHE_TTL = 5 * 60 * 1000;

const PROJECTS_PER_QUERY = 5;

function isTooHeavy(error: unknown): boolean {
  const errors = (error as { errors?: { type?: string }[] })?.errors;
  return Array.isArray(errors) && errors.some((e) => e.type === "RESOURCE_LIMITS_EXCEEDED");
}

function issueItems(nodes: ItemNode[]): FeatureProject["items"] {
  const items: FeatureProject["items"] = [];
  for (const node of nodes) {
    const c = node.content;
    if (c?.__typename !== "Issue" || c.number === undefined || !c.repository) continue;
    items.push({
      owner: c.repository.owner.login,
      repo: c.repository.name,
      number: c.number,
      type: c.issueType?.name ?? null,
      closed: c.state === "CLOSED",
      parent: c.parent ? `${c.parent.repository.owner.login}/${c.parent.repository.name}#${c.parent.number}` : null,
    });
  }
  return items;
}

/**
 * The open Projects of an org, each with its issues in order. Throws when
 * GitHub refuses, for callers that need to say why (the plan page asks the
 * person to sign in again).
 */
export function fetchFeatureProjects(
  octokit: Octokit,
  owner: string
): Promise<FeatureProject[]> {
  return cachedQuery(octokit, `projects ${owner}`, CACHE_TTL, () => queryProjects(octokit, owner));
}

async function queryProjects(octokit: Octokit, owner: string): Promise<FeatureProject[]> {
  let first = PROJECTS_PER_QUERY;
  // One Project here holds 1,500 issues: read the long ones side by side.
  const remaining: Promise<void>[] = [];
  const projects: FeatureProject[] = [];
  let cursor: string | null = null;
  let more = true;
  while (more) {
    let result: ProjectsQueryResult;
    try {
      result = await octokit.graphql(PROJECTS_QUERY, { owner, first, cursor });
    } catch (error) {
      // Too heavy even so: ask for this page again in smaller parts. Ends at
      // one Project, so a refusal costs two extra queries at most.
      if (isTooHeavy(error) && first > 1) {
        first = Math.floor(first / 2);
        continue;
      }
      // A tracked repo owned by a person, not an org, has no org Projects:
      // that is "no features", not a failure worth asking anyone to fix.
      const errors = (error as { errors?: { type?: string }[] })?.errors;
      if (errors?.length && errors.every((e) => e.type === "NOT_FOUND")) break;
      throw error;
    }
    const page = result.organization?.projectsV2;
    if (!page) break;
    for (const p of page.nodes) {
      if (p.closed) continue;
      const items = issueItems(p.items.nodes);
      const project: FeatureProject = { owner, number: p.number, title: p.title, url: p.url, items, epic: null };
      projects.push(project);
      if (p.items.pageInfo.hasNextPage) {
        const rest = appendRemainingItems(octokit, p.id, p.items.pageInfo.endCursor, items);
        // Awaited below; this only stops Node from calling it unhandled if the
        // loop throws first.
        rest.catch(() => {});
        remaining.push(rest);
      }
    }
    cursor = page.pageInfo.endCursor;
    more = page.pageInfo.hasNextPage;
  }
  await Promise.all(remaining);
  for (const project of projects) {
    project.epic = project.items.find((i) => i.type === EPIC_ISSUE_TYPE) ?? null;
  }
  return projects;
}

/** The items after a Project's first 100, onto `items` in order. */
async function appendRemainingItems(
  octokit: Octokit,
  projectId: string,
  after: string | null,
  items: ProjectItem[]
): Promise<void> {
  let cursor = after;
  while (cursor) {
    const result: ItemsQueryResult = await octokit.graphql(MORE_ITEMS_QUERY, { id: projectId, cursor });
    if (!result.node) return;
    items.push(...issueItems(result.node.items.nodes));
    cursor = result.node.items.pageInfo.hasNextPage ? result.node.items.pageInfo.endCursor : null;
  }
}

/**
 * fetchFeatureProjects for decoration: never throws. Features decorate the
 * board, so a token without the `project` scope, a user-owned repo (no
 * organization to ask) or a rate-limited call all degrade to "no features
 * known" rather than emptying the page.
 */
export async function listFeatureProjects(
  octokit: Octokit,
  owner: string
): Promise<FeatureProject[]> {
  try {
    return await fetchFeatureProjects(octokit, owner);
  } catch (error) {
    console.error(`[projects] ${owner}: falling back to no features — ${describeGraphqlError(error)}`);
    return [];
  }
}

/** Put each issue's features on it, in place. */
export function attachFeatures(issues: NormalizedIssue[], projects: FeatureProject[]): void {
  const byIssue = new Map<string, FeatureRef[]>();
  for (const p of projects) {
    p.items.forEach((item, position) => {
      const key = `${item.owner}/${item.repo}#${item.number}`;
      const refs = byIssue.get(key) ?? [];
      refs.push({ owner: p.owner, number: p.number, title: p.title, url: p.url, position });
      byIssue.set(key, refs);
    });
  }
  for (const issue of issues) {
    issue.features = byIssue.get(`${issue.repo.fullName}#${issue.number}`) ?? [];
  }
}
