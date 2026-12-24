export interface NormalizedIssue {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  htmlUrl: string;
  repo: { owner: string; name: string; fullName: string };
  status: "to do" | "doing" | "in review" | "done" | null;
  priority: "critical" | "high" | "medium" | "low" | null;
  effort: "low" | "medium" | "high" | null;
  /** Impact tags (e.g. "customer") parsed from `impact: <type>` labels. Empty array if none. */
  impacts: string[];
  /** Target date as YYYY-MM-DD, from a `due: <date>` label. */
  dueDate: string | null;
  claudeState: "review-queued" | "reviewing" | "review-done" | "review-failed" | "work-queued" | "working" | "done" | "failed" | null;
  assignees: NormalizedUser[];
  labels: NormalizedLabel[];
  milestone: { title: string; number: number } | null;
  linkedPrs: NormalizedLinkedPr[];
  /** Issues that must land first, from GitHub's native "blocked by". */
  blockedBy: IssueRef[];
  /** GitHub's native issue type ("Feature", "Bug", …), null when unset.
   *  `lib/work-kind.ts` turns it into feature work or maintenance. */
  issueType: string | null;
  /** Open org Projects the issue sits in. A Project is a feature. Empty when
   *  it is in none, or when the Projects could not be read. */
  features: FeatureRef[];
  version: string | null;
  createdBy: NormalizedUser;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface NormalizedUser {
  id: number;
  login: string;
  avatarUrl: string;
}

export interface NormalizedLabel {
  id: number;
  name: string;
  color: string;
  description: string | null;
}

/** Points at another issue, which may live in a different repo. Carries enough
 *  detail to render the reference without loading that issue separately. */
export interface IssueRef {
  owner: string;
  repo: string;
  number: number;
  title: string;
  state: "open" | "closed";
  /** Gira status from the issue's `status: ` label, null when unset. */
  status: "to do" | "doing" | "in review" | "done" | null;
  htmlUrl: string;
}

/** An org Project an issue belongs to. In this workspace a Project is a feature. */
export interface FeatureRef {
  owner: string;
  number: number;
  title: string;
  url: string;
  /** The issue's place in the Project's own order, from 0. The order is the
   *  order the feature's tickets get worked on. */
  position: number;
}

export interface NormalizedLinkedPr {
  number: number;
  title: string;
  state: "open" | "closed" | "merged" | "draft";
  htmlUrl: string;
  /** Requested reviewers. Only populated for open PRs — GitHub drops the
   *  request once a PR is merged or closed. */
  reviewers: NormalizedUser[];
}

export interface GitHubRepo {
  id: number;
  name: string;
  fullName: string;
  owner: { login: string; avatarUrl: string };
  description: string | null;
  isPrivate: boolean;
  htmlUrl: string;
  language: string | null;
  stargazersCount: number;
  updatedAt: string;
}

export interface TrackedRepoRow {
  id: number;
  workspace_id: string;
  owner: string;
  repo: string;
  added_by: string;
  added_at: string;
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  reset: number;
  used: number;
  /** GraphQL has its own hourly allowance, in points. */
  graphql: { limit: number; remaining: number; reset: number } | null;
}

export interface IssueComment {
  id: number;
  body: string;
  user: NormalizedUser;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
}

export type CommitSource = "default_branch" | "pr_original";

export interface RepoCommitRow {
  workspace_id: string;
  repo_owner: string;
  repo_name: string;
  commit_sha: string;
  source: CommitSource;
  /** ISO timestamp; ALWAYS author.date for consistency across squashed and rebased flows. */
  committed_at: string;
  author_login: string | null;
  pr_number: number | null;
  is_merge: number;
  cached_at: string;
}

export interface RepoCommitsSyncStateRow {
  workspace_id: string;
  repo_owner: string;
  repo_name: string;
  repo_created_at: string | null;
  series_a_oldest_iso: string | null;
  series_a_last_synced_at: string | null;
  series_a_in_progress: number;
  series_a_progress_seen: number;
  series_a_last_error: string | null;
  series_b_last_pr_number: number | null;
  series_b_last_pr_updated: string | null;
  series_b_last_synced_at: string | null;
  series_b_in_progress: number;
  series_b_progress_seen: number;
  series_b_progress_total: number | null;
  series_b_backfill_done: number;
  series_b_last_error: string | null;
}

export type CommitVelocityBucketSize = "day" | "week" | "month";

export interface CommitVelocityBucket {
  /** ISO date (YYYY-MM-DD) representing the start of the bucket in UTC. */
  date: string;
  seriesA: number;
  seriesB: number;
}

export interface SeriesSyncStatus {
  lastSyncedAt: string | null;
  inProgress: boolean;
  progressSeen: number;
  progressTotal?: number | null;
  backfillDone?: boolean;
  lastError: string | null;
}

export interface CommitVelocityResponse {
  repo: { owner: string; name: string; createdAt: string | null };
  range: { from: string; to: string; bucket: CommitVelocityBucketSize };
  buckets: CommitVelocityBucket[];
  syncStatus: {
    seriesA: SeriesSyncStatus;
    seriesB: SeriesSyncStatus;
  };
}

export interface FilterConfig {
  repos: string[];
  assignees: string[];
  labels: string[];
  priority: string[];
  effort: string[];
  status: string[];
  /** Age bucket ids from AGE_BUCKETS, matched against createdAt. */
  age: string[];
  ai: string[];
  version: string[];
  hasPr: boolean;
  state: "open" | "closed" | "all";
  milestone: string[];
  /** "feature" and/or "maintenance", see `lib/work-kind.ts`. */
  type: string[];
  /** Feature keys (`owner/number` of the Project), or UNSET_FILTER_VALUE. */
  feature: string[];
  /** Only the work in someone's plan for the current month, see `workInMonth`. */
  thisMonth: boolean;
  search: string;
}
