// The dock: where work comes in and goes out. For every git project Orca knows: its open issues, open pull requests and
// recent CI runs, the shop's and everyone else's, read through gh (src/worker/dock.ts says how often). Two actions: commission an
// issue (a `fix` commission started for it, from Orca, the browser or the phone) and rerun a red run's failed jobs once
// per commit. Drawn by src/ui/shop/dock.tsx at /dock and in the sidebar.

/** A commission an issue or PR belongs to: its ticket. */
export interface DockTicket {
  leadId: string;
  title: string;
}

export interface DockIssue {
  number: number;
  title: string;
  url: string;
  labels: string[];
  createdAt: string;
  /** The commission working on it: the one the dock commissioned for it, or one whose run or brief title names `#<n>`;
   *  null outside the shop. */
  ticket: DockTicket | null;
}

export interface DockPr {
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  branch: string;
  ticket: DockTicket | null;
  /** The PR's checks as one word; "none" when it has none. */
  checks: "pass" | "fail" | "pending" | "none";
  /** The master's review is asked for. */
  reviewRequested: boolean;
}

export interface DockRun {
  id: number;
  branch: string;
  sha: string;
  workflow: string;
  status: "queued" | "in_progress" | "completed";
  /** GitHub's conclusion once completed (success, failure, cancelled, …). */
  conclusion: string | null;
  url: string;
  createdAt: string;
  /** For a failed run: whether "Rerun once" is offered, and why not when it isn't: `"already-rerun"` (the UI words it
   *  in the master's language), else the worker's own sentence (the saved commits could not be read). */
  rerun: { offered: boolean; reason: string | null } | null;
}

export interface DockLane {
  project: string;
  /** owner/name on GitHub, from the project's `origin` remote; null when it has none. */
  repo: string | null;
  /** Why the lane is empty or old (no GitHub remote, gh signed out, a failed read); null when it read fine. */
  problem: string | null;
  issues: DockIssue[];
  prs: DockPr[];
  /** The latest run per branch, newest first; the default branch's first. */
  runs: DockRun[];
  checkedAt: string | null;
}

export interface DockView {
  lanes: DockLane[];
  at: string;
}

/** What `commissionIssue` and `rerunOnce` answer. `leadId` is the new commission's foreman. */
export interface DockAction {
  ok: boolean;
  error?: string;
  leadId?: string;
}
