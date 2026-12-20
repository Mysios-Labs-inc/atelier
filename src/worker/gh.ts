// The only module that talks to GitHub (`gh`) and instabox (`instabox`): the CI follower reads a member's pull request,
// its required checks and its failed runs through these functions and never runs either CLI itself. Every call is an
// `execFile` (no shell) with a timeout and a buffer limit, and returns typed data.
//
// The worker runs inside Orca, a GUI app on macOS whose PATH usually lacks Homebrew, so the CLIs are looked up in the
// usual install folders too. A missing or signed-out `gh` is a typed state: `ghStatus()` says it up front, and every
// other function throws a `GhError` whose `reason` names it, so the sweep can explain it instead of guessing.
//
// What the real gh (2.101) does, observed against cli/cli, a private repository and `gh pr checks --help`:
// - `gh pr checks --json` prints keys sorted alphabetically; `bucket` is pass | fail | pending | skipping | cancel. The
//   exit code is 0 when every check passed, 1 when one failed, 8 while some are pending, and JSON is on stdout in all
//   three, so stdout is parsed whenever it is a JSON array and the exit code is ignored.
// - A PR with no checks yet prints nothing on stdout, "no checks reported on the '<branch>' branch" on stderr, exit 1.
//   With `--required` and a repo that requires nothing (no branch protection) the stderr says "no required checks
//   reported on the '<branch>' branch" (the string is in the gh binary), and the fallback is the same call without it.
// - Checks that are not Actions jobs (CodeQL, third-party apps) link to `…/runs/<id>`, not `…/actions/runs/<id>/job/<id>`:
//   `runIdOf` returns null for them.
// - `gh run view <run> --json jobs`: jobs[].name, conclusion (lowercase: success, failure, cancelled, skipped…), url,
//   steps[].name and conclusion. `--log-failed` prints `<job>\t<step>\t<timestamp> <line>` for every failed job of the
//   run, and fails with "log not found" when the logs expired.
// - Not signed in: exit 4 and "To use GitHub CLI in automation, set the GH_TOKEN environment variable" (or a 401).
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import * as z from "zod";
import type { CheckBucket, CheckRow } from "../shared/ci";

/** The folders the CLIs are looked up in after PATH: Homebrew on Apple silicon and Intel, then the user's own. Tests narrow it. */
export const lookup = { extraDirs: ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local", "bin")] };

async function isExecutable(file: string): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) return false;
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

const found = new Map<string, string>();

/**
 * Where `name` is: PATH first, then the usual install folders. Only a found path is remembered: a CLI that was missing is
 * looked for again on the next call, so one installed (or put on PATH) later is picked up by the next sweep.
 */
export async function findCli(name: "gh" | "instabox"): Promise<string | null> {
  const known = found.get(name);
  if (known) return known;
  const dirs = [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), ...lookup.extraDirs];
  for (const dir of dirs) {
    const file = join(dir, name);
    if (await isExecutable(file)) {
      found.set(name, file);
      return file;
    }
  }
  return null;
}

/** Forgets where the CLIs were found, and what the repositories require; for tests, and for a sweep that wants to notice a moved install. */
export function resetCliCache(): void {
  found.clear();
  requiredCache.clear();
}

interface Ran {
  /** The exit code; null when the process could not start or was killed (timeout, output over the buffer). */
  code: number | null;
  stdout: string;
  stderr: string;
}

const GH_TIMEOUT_MS = 30_000;
const GH_LOG_TIMEOUT_MS = 60_000;
const BUFFER = 8 * 1024 * 1024;
const LOG_BUFFER = 64 * 1024 * 1024;

/** gh with its own PATH widened to the install folders (its git credential helper may live there), no prompts, no colour. */
function ghEnv(): NodeJS.ProcessEnv {
  const path = [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), ...lookup.extraDirs].join(delimiter);
  return { ...process.env, PATH: path, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1", CLICOLOR: "0" };
}

/** Runs a file and never rejects: a failure is a code (or null) with whatever was printed before it. */
function run(file: string, args: string[], timeout: number, maxBuffer: number, cwd?: string): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, maxBuffer, env: ghEnv(), cwd, windowsHide: true }, (error, stdout, stderr) => {
      // A non-zero exit sets `code` to the number; a missing file or a kill sets it to a string or leaves it unset.
      const failure: { code?: unknown } | null = error;
      const code = failure ? (typeof failure.code === "number" ? failure.code : null) : 0;
      resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? error?.message ?? "") });
    });
  });
}

export type GhReason = "gh-missing" | "gh-auth" | "gh-failed" | "no-repo";

/** Why a gh call could not give its data. `gh-failed` is everything else (network, a missing PR, a timeout), with gh's own message; `no-repo`: the base's remote is not a github.com repository. */
export class GhError extends Error {
  constructor(readonly reason: GhReason, message: string) {
    super(message);
    this.name = "GhError";
  }
}

export type GhStatus = { ok: true; path: string } | { ok: false; reason: "gh-missing" | "gh-auth" | "gh-failed"; message: string };

const AUTH_PATTERN = /gh auth login|GH_TOKEN|not logged in|HTTP 401|Bad credentials|authentication required/i;
/** gh could not reach GitHub: the sign-in may be fine, so this is not an auth problem. */
const NETWORK_PATTERN = /error connecting|check your internet|githubstatus|timed out|timeout|no such host|could not resolve|dial tcp|i\/o timeout|connection (refused|reset)|network is unreachable|TLS|EOF/i;

/** The lines of `gh auth status` that say what is wrong: not the hostname header, and without the status marks. */
function authProblem(text: string): string {
  const lines = text.split("\n").map((line) => line.replace(/^\s*[X✗!✓-]\s+/, "").trim()).filter((line) => line && !/^[\w.-]+\.[a-z]{2,}$/i.test(line));
  return lines.slice(0, 3).join(" ");
}

/**
 * gh is installed and signed in to github.com with its active account; otherwise the typed reason and a message to show.
 * A failure to reach GitHub is `gh-failed`, not an auth problem. Call it once per sweep.
 */
export async function ghStatus(): Promise<GhStatus> {
  const gh = await findCli("gh");
  if (!gh) return { ok: false, reason: "gh-missing", message: "The GitHub CLI (gh) was not found on PATH or in /opt/homebrew/bin, /usr/local/bin or ~/.local/bin." };
  let r = await run(gh, ["auth", "status", "--active", "-h", "github.com"], GH_TIMEOUT_MS, BUFFER);
  // An older gh has no --active (it reports every account): ask the way it knows.
  if (r.code !== 0 && /unknown flag/i.test(r.stderr)) r = await run(gh, ["auth", "status", "-h", "github.com"], GH_TIMEOUT_MS, BUFFER);
  if (r.code === 0) return { ok: true, path: gh };
  const text = `${r.stderr}\n${r.stdout}`;
  const message = authProblem(r.stderr.trim() ? r.stderr : r.stdout);
  if (r.code === null || (NETWORK_PATTERN.test(text) && !AUTH_PATTERN.test(text))) return { ok: false, reason: "gh-failed", message: message || "gh could not reach github.com." };
  return { ok: false, reason: "gh-auth", message: message || "gh is not signed in to github.com (run `gh auth login`)." };
}

/** Runs gh; a missing gh and a sign-in problem are a GhError with their reason, other failures are left to the caller. */
async function gh(args: string[], timeout = GH_TIMEOUT_MS, maxBuffer = BUFFER): Promise<Ran> {
  const file = await findCli("gh");
  if (!file) throw new GhError("gh-missing", "The GitHub CLI (gh) is not installed.");
  const r = await run(file, args, timeout, maxBuffer);
  if (r.code !== 0 && (r.code === 4 || AUTH_PATTERN.test(r.stderr))) throw new GhError("gh-auth", r.stderr.trim() || "gh is not signed in.");
  return r;
}

function failed(what: string, r: Ran): GhError {
  return new GhError("gh-failed", `${what}: ${(r.stderr || r.stdout).trim().split("\n")[0] || (r.code === null ? "gh timed out or could not start" : `exit ${r.code}`)}`);
}

/** Parsed JSON, or undefined when it is not JSON; the callers check the shape they need. */
function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** `owner/name` of a github.com remote URL (https, ssh://, scp-like git@), with or without `.git`; null for anything else. */
export function parseGithubRemote(url: string): string | null {
  const m = /^(?:(?:https?|ssh|git):\/\/(?:[^@/]+@)?|[^@/\s]+@)(?:ssh\.)?github\.com(?::\d+)?[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * `owner/name` of `remote` in the repo at `cwd`. The caller passes the remote of the member's base (`fork/main` → `fork`):
 * gh's own default repo is wrong in a fork. Throws a `no-repo` GhError, with git's message, when the remote is missing or
 * is not a github.com repository.
 */
export async function repoOfRemote(cwd: string, remote: string): Promise<string> {
  const r = await run("git", ["-C", cwd, "remote", "get-url", remote], 15_000, BUFFER);
  if (r.code !== 0) throw new GhError("no-repo", `git remote get-url ${remote}: ${r.stderr.trim().split("\n")[0] || `exit ${r.code}`}`);
  const repo = parseGithubRemote(r.stdout);
  if (!repo) throw new GhError("no-repo", `The remote ${remote} (${r.stdout.trim()}) is not a github.com repository.`);
  return repo;
}

export interface PrRef {
  number: number;
  url: string;
  headSha: string;
  state: "open" | "merged" | "closed";
  draft: boolean;
  /** The branch the PR merges into (`baseRefName`): its required checks are that branch's, which may differ from the worktree's base. */
  baseRef: string;
}

const PR_FIELDS = "number,url,headRefOid,state,isDraft,baseRefName";

function toRef(row: any): PrRef {
  return { number: row.number, url: row.url, headSha: row.headRefOid, state: String(row.state).toLowerCase() as PrRef["state"], draft: row.isDraft === true, baseRef: String(row.baseRefName ?? "") };
}

/** Where the member's branch is, to recognise its PR: its tip commit, and the repository its upstream remote is (a fork the member pushes to). */
export interface BranchHints {
  tip: string | null;
  upstreamRepo: string | null;
}

/** What the checkout at `cwd` says about `branch`: its tip commit and the github repo of its upstream remote; null where it can't tell. */
export async function branchHints(cwd: string, branch: string): Promise<BranchHints> {
  const tip = await run("git", ["-C", cwd, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], 15_000, BUFFER);
  const remote = await run("git", ["-C", cwd, "config", "--get", `branch.${branch}.remote`], 15_000, BUFFER);
  const name = remote.code === 0 ? remote.stdout.trim() : "";
  let upstreamRepo: string | null = null;
  if (name && name !== ".") upstreamRepo = await repoOfRemote(cwd, name).catch(() => null);
  return { tip: tip.code === 0 ? tip.stdout.trim() || null : null, upstreamRepo };
}

/** Whether the repository at `cwd` has the remote `name`. */
export async function hasRemote(cwd: string, name: string): Promise<boolean> {
  return (await run("git", ["-C", cwd, "remote", "get-url", name], 15_000, BUFFER)).code === 0;
}

/** Whether `cwd` is inside a git repository. */
export async function isGitRepo(cwd: string): Promise<boolean> {
  return (await run("git", ["-C", cwd, "rev-parse", "--git-dir"], 15_000, BUFFER)).code === 0;
}

/**
 * The branch a new worktree of the checkout at `cwd` starts from. With `origin`: its default branch (`origin/HEAD`, else
 * `origin/main` or `origin/master`), else the checkout branch's upstream on `origin`, else `origin/<checkout branch>`.
 * Without `origin`: the checkout's own branch. Null when none of these exists (a detached head, a default branch that
 * isn't fetched): the caller says so rather than guess.
 */
export async function defaultBase(cwd: string): Promise<string | null> {
  const git = async (...args: string[]) => {
    const r = await run("git", ["-C", cwd, ...args], 15_000, BUFFER);
    return r.code === 0 ? r.stdout.trim() || null : null;
  };
  const branch = await git("symbolic-ref", "--quiet", "--short", "HEAD");
  if (!(await hasRemote(cwd, "origin"))) return branch;
  const head = await git("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
  if (head) return head;
  for (const name of ["main", "master"]) if (await git("rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`)) return `origin/${name}`;
  const upstream = await git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}");
  if (upstream?.startsWith("origin/")) return upstream;
  return branch && (await git("rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`)) ? `origin/${branch}` : null;
}

/**
 * The PR of a member's branch: one whose head is `branch` in `repo` (or in the repo of the branch's upstream remote, where a
 * member pushing to a fork opens it) and not another fork's PR of the same branch name; created after `since` (the member's
 * start: an older PR of a reused branch name is not its work), unless its head commit is the branch's tip, which it then is.
 * An open one first, else the newest; null when there is none.
 */
export async function findPr(repo: string, branch: string, since: string, hints: BranchHints = { tip: null, upstreamRepo: null }): Promise<PrRef | null> {
  const r = await gh(["pr", "list", "-R", repo, "--head", branch, "--state", "all", "--json", `${PR_FIELDS},headRepositoryOwner,headRepository,createdAt`, "--limit", "30"]);
  const rows = r.code === 0 ? parseJson(r.stdout) : undefined;
  if (!Array.isArray(rows)) throw failed("gh pr list", r);
  const after = Date.parse(since);
  const heads = [repo, hints.upstreamRepo].filter((entry): entry is string => !!entry).map((entry) => entry.toLowerCase());
  const mine = rows
    .filter((row) => heads.includes(`${row.headRepositoryOwner?.login}/${row.headRepository?.name}`.toLowerCase()) && (!(Date.parse(row.createdAt) < after) || (!!hints.tip && row.headRefOid === hints.tip)))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const row = mine.find((entry) => String(entry.state).toUpperCase() === "OPEN") ?? mine[0];
  return row ? toRef(row) : null;
}

/** The merged PRs of a repository whose title starts with "Revert", newest first (at most 50): the board counts what they revert. */
export async function mergedReverts(repo: string): Promise<{ title: string; body: string }[]> {
  const r = await gh(["pr", "list", "-R", repo, "--state", "merged", "--search", "Revert in:title", "--json", "title,body", "--limit", "50"]);
  const rows = r.code === 0 ? parseJson(r.stdout) : undefined;
  if (!Array.isArray(rows)) throw failed("gh pr list", r);
  return rows.map((row) => ({ title: String(row?.title ?? ""), body: String(row?.body ?? "") }));
}

/** An open issue of a repository. */
export interface GhIssue {
  number: number;
  title: string;
  url: string;
  labels: string[];
  createdAt: string;
}

/** An open pull request; `checks` are its head commit's check runs and commit statuses, as GitHub words them. */
export interface GhOpenPr {
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  branch: string;
  /** The logins whose review is asked for; a team is left out. */
  reviewers: string[];
  checks: { status: string; conclusion: string; state: string }[];
}

/** A workflow run; `status` and `conclusion` are GitHub's words, `conclusion` empty until it finishes. */
export interface GhRun {
  id: number;
  branch: string;
  sha: string;
  status: string;
  conclusion: string;
  workflow: string;
  url: string;
  createdAt: string;
}

// ----- The dock's reads: REST, each sent with the ETag of its last answer
//
// The dock reads every git project again and again, so these go through REST (`gh api -i <path>`), not gh's GraphQL
// commands: GraphQL's 5,000 points an hour are shared by everything signed in as the user (gh pr checks, agents, Orca),
// and fifty projects read once a minute spent all of them. Each GET sends `If-None-Match` with the ETag of the last
// answer for the same path; GitHub answers 304 when nothing changed, which does not count against the rate limit, and
// the last answer is used again. gh exits 1 on a 304 and prints the status line, so the status is read from the output.

/** The last answer to each path: its ETag and the fields its schema keeps (not GitHub's whole answer, which runs to a
 *  megabyte for a busy repository). Newest use last; the oldest go past ANSWERS_MAX. */
const answers = new Map<string, { etag: string; data: unknown }>();
const ANSWERS_MAX = 2000;
/** Pull requests whose checks are read at once, within one repository (each read is two gh processes). */
const CHECK_READERS = 2;
/** Pages of the issues list read at most: it holds pull requests too, so a repository busy with them needs more than
 *  one. Past 500 open pull requests ahead of its issues, a repository shows fewer than it has. */
const ISSUE_PAGES = 5;

/** Forgets the ETags and answers; for tests. */
export function resetAnswers(): void {
  answers.clear();
}

/** Sets `key` as the newest entry of `map`, dropping the oldest past ANSWERS_MAX. */
function keep<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > ANSWERS_MAX) map.delete(map.keys().next().value!);
}

/**
 * A GET of `path`: GitHub's JSON answer (the last one again when it says nothing changed) in the shape `schema` reads.
 * A failed call, or an answer of another shape, is a GhError that starts with `what`.
 */
async function restGet<T>(what: string, path: string, schema: z.ZodType<T>): Promise<T> {
  const known = answers.get(path);
  const r = await gh(["api", "-i", path, ...(known ? ["-H", `If-None-Match: ${known.etag}`] : [])]);
  const split = /\r?\n\r?\n/.exec(r.stdout);
  const head = split ? r.stdout.slice(0, split.index) : "";
  const status = Number(/^HTTP\/[\d.]+ (\d{3})/.exec(head)?.[1] ?? NaN);
  if (status === 304 && known) {
    keep(answers, path, known);
    // Kept for this path by this same read, which always passes the same schema: it has that schema's shape.
    const data = known.data as T;
    return data;
  }
  const body: unknown = split && status >= 200 && status < 300 ? parseJson(r.stdout.slice(split.index + split[0].length)) : undefined;
  if (body === undefined) throw failed(what, r);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new GhError("gh-failed", `${what}: GitHub answered in an unexpected shape (${issue?.path.join(".") || "answer"}: ${issue?.message ?? "invalid"})`);
  }
  const etag = /^etag:\s*(.+?)\s*$/im.exec(head)?.[1];
  if (etag) keep(answers, path, { etag, data: parsed.data });
  return parsed.data;
}

const IssueRows = z.array(z.object({
  number: z.number(),
  title: z.string(),
  html_url: z.string(),
  labels: z.array(z.object({ name: z.string() })),
  created_at: z.string(),
  /** Set on a pull request: the issues list holds them too. */
  pull_request: z.unknown().optional(),
}));

const PullRows = z.array(z.object({
  number: z.number(),
  title: z.string(),
  html_url: z.string(),
  user: z.object({ login: z.string() }).nullable(),
  draft: z.boolean().optional(),
  head: z.object({ ref: z.string(), sha: z.string() }),
  requested_reviewers: z.array(z.object({ login: z.string() })).optional(),
}));

const CheckRuns = z.object({ check_runs: z.array(z.object({ status: z.string(), conclusion: z.string().nullable() })) });
const CommitStatus = z.object({ statuses: z.array(z.object({ state: z.string() })) });

const RunRows = z.object({
  workflow_runs: z.array(z.object({
    id: z.number(),
    head_branch: z.string().nullable(),
    head_sha: z.string(),
    status: z.string().nullable(),
    conclusion: z.string().nullable(),
    name: z.string().nullable(),
    html_url: z.string(),
    created_at: z.string(),
  })),
});

const RepoInfo = z.object({ default_branch: z.string().min(1) });

/**
 * The open issues of a repository, newest first (at most 50). The issues list holds pull requests too: they are left
 * out, and the next page is read while a full page leaves fewer than 50 issues (up to ISSUE_PAGES pages).
 */
export async function openIssues(repo: string): Promise<GhIssue[]> {
  const issues: GhIssue[] = [];
  for (let page = 1; page <= ISSUE_PAGES && issues.length < 50; page += 1) {
    const rows = await restGet("gh api issues", `repos/${repo}/issues?state=open&per_page=100&page=${page}`, IssueRows);
    for (const row of rows) {
      if (row.pull_request !== undefined || issues.length >= 50) continue;
      issues.push({ number: row.number, title: row.title, url: row.html_url, labels: row.labels.map((label) => label.name).filter(Boolean), createdAt: row.created_at });
    }
    if (rows.length < 100) break;
  }
  return issues;
}

/**
 * The check runs and commit statuses of a pull request's head commit, read on every read (a rerun changes them on the
 * same commit; an unchanged answer is a free 304): a check run has a status and a conclusion, a commit status a state.
 */
async function checksAt(repo: string, number: number, sha: string): Promise<GhOpenPr["checks"]> {
  const which = `#${number} at ${sha.slice(0, 7)}`;
  const [runs, statuses] = await Promise.all([
    restGet(`gh api check-runs (${which})`, `repos/${repo}/commits/${sha}/check-runs?per_page=100`, CheckRuns),
    restGet(`gh api status (${which})`, `repos/${repo}/commits/${sha}/status?per_page=100`, CommitStatus),
  ]);
  return [
    ...runs.check_runs.map((entry) => ({ status: entry.status, conclusion: entry.conclusion ?? "", state: "" })),
    ...statuses.statuses.map((entry) => ({ status: "", conclusion: "", state: entry.state })),
  ];
}

/** The open pull requests of a repository (at most 50), with their review requests and their head commit's checks. */
export async function openPrs(repo: string): Promise<GhOpenPr[]> {
  const rows = await restGet("gh api pulls", `repos/${repo}/pulls?state=open&per_page=50`, PullRows);
  const prs: GhOpenPr[] = rows.map((row) => ({
    number: row.number,
    title: row.title,
    url: row.html_url,
    author: row.user?.login ?? "",
    draft: row.draft === true,
    branch: row.head.ref,
    reviewers: (row.requested_reviewers ?? []).map((entry) => entry.login).filter(Boolean),
    checks: [],
  }));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CHECK_READERS, rows.length) }, async () => {
    while (next < rows.length) {
      const index = next++;
      prs[index]!.checks = await checksAt(repo, rows[index]!.number, rows[index]!.head.sha);
    }
  }));
  return prs;
}

/** The last 30 workflow runs of a repository, newest first. */
export async function recentRuns(repo: string): Promise<GhRun[]> {
  const body = await restGet("gh api runs", `repos/${repo}/actions/runs?per_page=30`, RunRows);
  return body.workflow_runs.map((row) => ({
    id: row.id,
    branch: row.head_branch ?? "",
    sha: row.head_sha,
    status: row.status ?? "",
    conclusion: row.conclusion ?? "",
    workflow: row.name ?? "",
    url: row.html_url,
    createdAt: row.created_at,
  }));
}

/** The branch a repository's pull requests merge into by default. */
export async function defaultBranch(repo: string): Promise<string> {
  return (await restGet("gh api repo", `repos/${repo}`, RepoInfo)).default_branch;
}

/** The login gh is signed in as. */
export async function signedInLogin(): Promise<string> {
  const r = await gh(["api", "user", "--jq", ".login"]);
  const login = r.stdout.trim();
  if (r.code !== 0 || !login) throw failed("gh api user", r);
  return login;
}

/** An issue as it is now: its state (OPEN or CLOSED) and its title. */
export async function issueNow(repo: string, number: number): Promise<{ state: string; title: string }> {
  const r = await gh(["issue", "view", String(number), "-R", repo, "--json", "state,title"]);
  const row = r.code === 0 ? parseJson(r.stdout) : undefined;
  if (!row || typeof row.state !== "string") throw failed("gh issue view", r);
  return { state: row.state.toUpperCase(), title: String(row.title ?? "") };
}

/** A PR by its number: its head commit, base branch, state and draft flag now. */
export async function prView(repo: string, number: number): Promise<PrRef> {
  const r = await gh(["pr", "view", String(number), "-R", repo, "--json", PR_FIELDS]);
  const row = r.code === 0 ? parseJson(r.stdout) : undefined;
  if (!row || typeof row !== "object" || row.number !== number) throw failed("gh pr view", r);
  return toRef(row);
}

const BUCKETS: Record<string, true> = { pass: true, fail: true, pending: true, skipping: true, cancel: true };

/** GitHub prints Go's zero time for a check that has not started or finished. */
function timeOrNull(value: unknown): string | null {
  return typeof value === "string" && value && !value.startsWith("0001-") ? value : null;
}

function toRow(raw: Record<string, unknown>): CheckRow {
  const bucket = String(raw.bucket ?? "");
  return {
    name: String(raw.name ?? ""),
    workflow: String(raw.workflow ?? ""),
    bucket: (BUCKETS[bucket] ? bucket : "pending") as CheckBucket,
    state: String(raw.state ?? ""),
    link: String(raw.link ?? ""),
    startedAt: timeOrNull(raw.startedAt),
    completedAt: timeOrNull(raw.completedAt),
  };
}

const CHECK_FIELDS = "name,workflow,bucket,state,link,startedAt,completedAt";

const REQUIRED_CACHE_MS = 10 * 60_000;
const requiredCache = new Map<string, { names: string[]; at: number }>();

/**
 * The names of the status checks the base branch requires, from its branch record (`branches/<base>`, whose `protection`
 * is readable with read access; the `protection/required_status_checks` endpoint is admin-only and answers a non-admin 404
 * as if nothing were required) and its rulesets (`rules/branches/<base>`). The two are joined. `null` when it can't be told:
 * a source that failed and no names from the other. A failed read is never cached; a good one is, per repo and branch, for
 * 10 minutes.
 */
export async function requiredChecks(repo: string, base: string): Promise<string[] | null> {
  const key = `${repo}@${base}`.toLowerCase();
  const hit = requiredCache.get(key);
  if (hit && Date.now() - hit.at < REQUIRED_CACHE_MS) return hit.names;
  const encoded = base.split("/").map(encodeURIComponent).join("/");
  const names = new Set<string>();
  let unreadable = false;
  const branch = await gh(["api", `repos/${repo}/branches/${encoded}`]);
  const record = branch.code === 0 ? parseJson(branch.stdout) : undefined;
  if (record && typeof record === "object") {
    const protection = record.protection?.required_status_checks;
    for (const context of Array.isArray(protection?.contexts) ? protection.contexts : []) names.add(String(context));
    for (const entry of Array.isArray(protection?.checks) ? protection.checks : []) if (entry?.context) names.add(String(entry.context));
  } else unreadable = true;
  const rules = await gh(["api", `repos/${repo}/rules/branches/${encoded}`]);
  const ruleList = rules.code === 0 ? parseJson(rules.stdout) : undefined;
  if (Array.isArray(ruleList)) {
    for (const rule of ruleList) if (rule?.type === "required_status_checks") for (const entry of Array.isArray(rule.parameters?.required_status_checks) ? rule.parameters.required_status_checks : []) if (entry?.context) names.add(String(entry.context));
  } else unreadable = true;
  if (unreadable && names.size === 0) return null;
  const list = [...names];
  if (!unreadable) requiredCache.set(key, { names: list, at: Date.now() });
  return list;
}

/**
 * Every check of a PR's head commit, required or not: the sweep decides which of them settle the verdict (see
 * requiredChecks), and reads the rest for queue and refusal detection, stuck checks and failures. gh exits 8 while checks are
 * pending and 1 when one failed, yet prints the JSON, so stdout decides, not the exit code. A PR whose checks have not been
 * created yet gives an empty list.
 */
export async function prChecks(repo: string, pr: number): Promise<CheckRow[]> {
  const r = await gh(["pr", "checks", String(pr), "-R", repo, "--json", CHECK_FIELDS]);
  const rows = parseJson(r.stdout);
  if (Array.isArray(rows)) return rows.map((row) => toRow(row as Record<string, unknown>));
  if (/no (required )?checks reported/i.test(r.stderr)) return [];
  throw failed("gh pr checks", r);
}

/** The Actions run id in a check's link (`…/actions/runs/<run>/job/<job>`); null for a check that is not an Actions job. */
export function runIdOf(link: string): number | null {
  const m = /\/actions\/runs\/(\d+)/.exec(link);
  return m ? Number(m[1]) : null;
}

export interface RunFailure {
  job: string;
  conclusion: string;
  failedSteps: string[];
  link: string;
  /** The end of `gh run view --log-failed`, at most LOG_TAIL_BYTES; the caller trims it further. */
  logTail: string;
}

const LOG_TAIL_CHARS = 64 * 1024;
const FAILED: Record<string, true> = { failure: true, timed_out: true, startup_failure: true };
const FAILED_STEP: Record<string, true> = { failure: true, timed_out: true, cancelled: true };

/** The last `max` characters of a log, starting on a line boundary. */
function tailOf(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(text.length - max);
  const nl = cut.indexOf("\n");
  return nl >= 0 && nl < cut.length - 1 ? cut.slice(nl + 1) : cut;
}

/** `gh run view --log-failed` columns before the text: job, step (always "UNKNOWN STEP" on today's logs) and the time. */
const LOG_COLUMNS = /^[^\t]*\t[^\t]*\t(?:\d{4}-\d\d-\d\dT[\d:.]+Z )?/;

/**
 * The log as the reader needs it: the text without gh's job/step/time columns, ending at the job's last `##[error]` line.
 * What follows that line is post-job cleanup (credentials removed, orphan processes), which pushed the failure out of
 * the tail (seen on a real run: 35 cleanup lines after the error).
 */
function readableLog(lines: string[]): string {
  const text = lines.map((line) => line.replace(LOG_COLUMNS, ""));
  const lastError = text.findLastIndex((line) => line.startsWith("##[error]"));
  return (lastError >= 0 ? text.slice(0, lastError + 1) : text).join("\n").trimEnd();
}

interface RunJob {
  databaseId?: number;
  name: string;
  conclusion: string;
  url: string;
  steps?: { name: string; conclusion: string }[];
}

const failedStepsOf = (job: RunJob) => (job.steps ?? []).filter((s) => FAILED_STEP[s.conclusion]).map((s) => s.name);

/** The "Fail unless every job succeeded" job of a gate: its only failed step says another job failed, and nothing about why. */
const isGate = (job: RunJob) => {
  const steps = failedStepsOf(job);
  return steps.length > 0 && steps.every((name) => /^fail unless/i.test(name));
};

/**
 * The first failed job of the run's latest attempt that is not the gate, else the first cancelled one that is not, else the
 * gate; its failed steps and the end of its log. Null when no job failed or was cancelled (a rerun may have just started).
 */
export async function failureOf(repo: string, runId: number): Promise<RunFailure | null> {
  const view = await gh(["run", "view", String(runId), "-R", repo, "--json", "jobs"]);
  const parsed: { jobs?: RunJob[] } | undefined = view.code === 0 ? parseJson(view.stdout) : undefined; // gh's own JSON, checked below
  if (!parsed || !Array.isArray(parsed.jobs)) throw failed("gh run view", view);
  const failedJobs = parsed.jobs.filter((j) => FAILED[j.conclusion]);
  const cancelledJobs = parsed.jobs.filter((j) => j.conclusion === "cancelled");
  // A failed job that is not the gate says why; so does a cancelled one (a step cut off by its timeout) next to a gate that only says "something failed".
  const job = failedJobs.find((j) => !isGate(j)) ?? cancelledJobs.find((j) => !isGate(j)) ?? failedJobs[0] ?? cancelledJobs[0];
  if (!job) return null;
  // The log of that job alone: the run-level log ends with the gate's noise, and the failure sits further up. Logs that
  // expired ("log not found") are an empty tail, and a log that outgrew the buffer still has what was read.
  let lines: string[] = [];
  if (job.databaseId) lines = (await gh(["run", "view", String(runId), "-R", repo, "--log-failed", "--job", String(job.databaseId)], GH_LOG_TIMEOUT_MS, LOG_BUFFER)).stdout.split("\n");
  if (!lines.some(Boolean)) {
    // Without a job id, or when the job's own log is empty: the run's failed logs, each line led by its job name.
    const all = (await gh(["run", "view", String(runId), "-R", repo, "--log-failed"], GH_LOG_TIMEOUT_MS, LOG_BUFFER)).stdout.split("\n");
    const own = all.filter((line) => line.startsWith(`${job.name}\t`));
    lines = own.length ? own : all;
  }
  return {
    job: job.name,
    conclusion: job.conclusion,
    failedSteps: failedStepsOf(job),
    link: job.url,
    logTail: tailOf(readableLog(lines), LOG_TAIL_CHARS),
  };
}

/** Reruns the failed jobs of a run (`--failed`); never throws: a refusal is `ok: false` with gh's message. `unsure`: gh
 *  never answered (killed at its time limit), so GitHub may have taken the rerun anyway. */
export async function rerunFailed(repo: string, runId: number): Promise<{ ok: boolean; message: string; unsure?: boolean }> {
  try {
    const r = await gh(["run", "rerun", String(runId), "-R", repo, "--failed"]);
    return { ok: r.code === 0, message: (r.stderr || r.stdout).trim(), ...(r.code === null ? { unsure: true } : {}) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** The pages `gh api --paginate` printed: one array per page, back to back, or already one array. */
function pagesOf(text: string): unknown[] | undefined {
  const whole = parseJson(text);
  if (Array.isArray(whole)) return whole.flatMap((page) => (Array.isArray(page) ? page : [page]));
  const joined = parseJson(`[${text.trim().replace(/\]\s*\[/g, "],[")}]`);
  return Array.isArray(joined) ? joined.flatMap((page) => (Array.isArray(page) ? page : [page])) : undefined;
}

export interface PrFiles {
  files: { path: string; previousPath?: string; additions: number; deletions: number }[];
  /** What GitHub says the PR changes in all, to check the list against (`gh pr view` has no file limit on these counts). */
  reported: { changedFiles: number; additions: number; deletions: number };
}

/**
 * The files a PR changes, for the merge gate. `gh pr view --json files` stops at 100 files (cli/cli#13338) and has no
 * previous path for a rename, so the list is paged from the REST API (3000 files at most), with the PR's own totals next to it.
 */
export async function prFiles(repo: string, pr: number): Promise<PrFiles> {
  const listed = await gh(["api", "--paginate", `repos/${repo}/pulls/${pr}/files?per_page=100`], GH_TIMEOUT_MS * 2, LOG_BUFFER);
  const pages = listed.code === 0 ? pagesOf(listed.stdout) : undefined;
  if (!pages) throw failed("gh api pulls files", listed);
  const totals = await gh(["pr", "view", String(pr), "-R", repo, "--json", "additions,deletions,changedFiles"]);
  const t: { additions?: number; deletions?: number; changedFiles?: number } | undefined = totals.code === 0 ? parseJson(totals.stdout) : undefined; // gh's own JSON, checked below
  if (!t || typeof t.changedFiles !== "number") throw failed("gh pr view", totals);
  return {
    files: (pages as { filename: string; previous_filename?: string; additions?: number; deletions?: number }[]).map((f) => ({
      path: String(f.filename),
      ...(f.previous_filename ? { previousPath: String(f.previous_filename) } : {}),
      additions: Number(f.additions) || 0,
      deletions: Number(f.deletions) || 0,
    })),
    reported: { changedFiles: t.changedFiles, additions: Number(t.additions) || 0, deletions: Number(t.deletions) || 0 },
  };
}

export interface InstaboxJob {
  repo?: string;
  commit?: string;
  job?: string;
  state?: string;
  reason?: string;
}

/** What instabox says about a job GitHub shows only as QUEUED: it waits for a machine, or it was refused or failed before it ran. */
export interface QueueStatus {
  state: "waiting" | "refused" | "failed";
  job: string;
  reason: string;
}

const QUEUE_STATES: Record<string, true> = { waiting: true, refused: true, failed: true };

/**
 * What instabox says about the jobs of this repo and commit, from `instabox ci --json` (an object with `jobs`, newest
 * first): per job name only its newest record, then the first whose `state` is waiting, refused or failed, with its `job` name
 * and its `reason` ("" when it has none). GitHub shows such a job only as QUEUED, and a refused one never starts by itself, so
 * this is the only way to tell a PR that waits for a machine from one that will wait forever. The fields are from instabox's
 * OpenAPI schema (GitHubJob.state: waiting, starting, started, completed, refused, failed; GitHubJob.reason: "Why the job
 * waits, was refused or failed", left out when empty), not from an observed waiting job: every job `instabox ci --json`
 * listed here was completed. `instaboxJobs()` is null when instabox is not installed (it is optional) and throws a GhError
 * with its message when it runs and fails.
 */
export async function instaboxJobs(): Promise<InstaboxJob[] | null> {
  const file = await findCli("instabox");
  if (!file) return null;
  const r = await run(file, ["ci", "--json"], GH_TIMEOUT_MS, BUFFER);
  const parsed: { jobs?: InstaboxJob[] } | undefined = r.code === 0 ? parseJson(r.stdout) : undefined;
  if (!parsed || !Array.isArray(parsed.jobs)) throw new GhError("gh-failed", `instabox ci --json: ${(r.stderr || r.stdout).trim().split("\n")[0] || (r.code === null ? "instabox timed out or could not start" : `exit ${r.code}`)}`);
  return parsed.jobs;
}

/**
 * The stop that explains a pending PR: among the newest record of each job of this repo and commit, one that waits, was
 * refused or failed. A job named like a pending check (`names`) comes first, a refusal or failure before a wait. `jobs` is one
 * `instaboxJobs()` read, shared by every PR of a sweep (one `instabox ci` call per sweep).
 */
export async function queueStatus(repo: string, sha: string, jobs?: InstaboxJob[] | null, names: string[] = []): Promise<QueueStatus | null> {
  const listing = jobs === undefined ? await instaboxJobs() : jobs;
  if (!listing) return null;
  const same = (a?: string, b?: string) => !!a && a.toLowerCase() === b?.toLowerCase();
  const newest = new Map<string, InstaboxJob>();
  for (const job of listing) if (same(job.repo, repo) && same(job.commit, sha) && !newest.has(String(job.job ?? "").toLowerCase())) newest.set(String(job.job ?? "").toLowerCase(), job);
  const stops = [...newest.values()].filter((job) => job.state && QUEUE_STATES[job.state]);
  const named = stops.filter((job) => names.some((name) => same(name, job.job)));
  const pool = named.length ? named : stops;
  const job = pool.find((entry) => entry.state !== "waiting") ?? pool[0];
  return job ? { state: job.state as QueueStatus["state"], job: String(job.job ?? ""), reason: String(job.reason ?? "") } : null;
}
