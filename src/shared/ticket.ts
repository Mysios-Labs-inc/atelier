// The ticket: one commission on one page, from the brief to the close. The worker builds a TicketView (api.ticket), the
// app draws it in the sidebar and at /c/<leadId> in the browser. Types only: lifecycle.ts computes the punches.

import type { PendingBriefView, RunDetail } from "./views";
import type { CollabMode, TeamMode } from "./modes";

/** The eight steps every commission goes through, in order. */
export const STEPS = ["intake", "plan", "hands", "prove", "review", "ci", "ready", "close"] as const;
export type Step = (typeof STEPS)[number];

/** One step on the ticket. "now" is the step the commission is in; "failed" is a step that went back (CI red, review
 *  asked for changes) and is being worked again. A commission that skips a step (no review in its preset, no PR to
 *  check) shows it "passed" with a note saying why. */
export interface Punch {
  step: Step;
  state: "ahead" | "now" | "passed" | "failed";
  /** One short line of evidence: "3 of 4 pieces done", "PR #142 green", "no review in this preset". Null when ahead. */
  note: string | null;
}

/** A question a foreman put to the master with `atelier-team ask`. The options are the only answers: the master's click
 *  goes back to the foreman as the option's label, word for word. */
export interface Question {
  id: string;
  text: string;
  /** Two to five options. Labels are one line each, unique within the question. */
  options: { label: string; detail: string | null }[];
  /** Index into options of the foreman's recommendation, or null. */
  recommended: number | null;
  at: string;
}

/** A hand on the ticket. */
export interface TicketHand {
  terminalId: string;
  title: string;
  role: string;
  agent: string;
  model: string | null;
  state: string;
  retired: boolean;
  worktree: { name: string; branch: string } | null;
  pr: { number: number; url: string; state: string; verdict: "pass" | "fail" | "pending" | "infra" | null } | null;
}

/** The ticket's stamp: one word for where the commission stands. "waits" means it waits on the master. */
export type Stamp = "intake" | "working" | "waits" | "in-ci" | "ready" | "closed";

export interface TicketView {
  leadId: string;
  runId: string | null;
  project: string;
  /** The run's title, else the brief's, else the team's. */
  title: string;
  team: string;
  /** The mode the session runs in, and whether it is the team file's (no override set from the panel or the CLI). */
  mode: TeamMode;
  modeFromFile: boolean;
  /** The mode the session is locked to, if any: the ticket's mode control is disabled then. */
  locked: CollabMode | null;
  round: number | null;
  rounds: number | null;
  stamp: Stamp;
  ended: boolean;
  /** Worktrees the session's hands left on disk after it ended, for the master to remove (LeadView.worktrees). No path:
   *  the ticket reaches browsers, and a path names the master's home folder. */
  worktreesLeft: { name: string; branch: string }[];
  createdAt: string;
  punches: Punch[];
  foreman: { terminalId: string; agent: string; model: string | null; state: string };
  hands: TicketHand[];
  pendingBrief: PendingBriefView | null;
  question: Question | null;
  /** The run as the report pages read it; null before the brief is confirmed. */
  run: RunDetail | null;
  measures: {
    /** Fresh input plus output tokens across the foreman and hands, when their transcripts can be read. */
    tokens: number | null;
    cost: number | null;
    ciRounds: { finished: number; failed: number };
    /** From the brief's confirmation to the first PR ready to merge, in minutes; null until there is one. */
    readyMinutes: number | null;
  };
}
