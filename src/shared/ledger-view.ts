// The ledger: what the shop delivered over the last 28 days, week by week, and the CI steps that failed most. Built by
// the worker from ledger.jsonl and the commissions' transcripts (api.ledger); drawn by src/ui/shop/ledger.tsx at /ledger.

export interface LedgerWeek {
  /** The week's first day (ISO date, UTC), oldest week first. */
  start: string;
  /** PRs merged that week, each once. */
  accepted: number;
  /** CI verdicts on PR heads that week (one per head, the last), and how many failed. */
  ciFinished: number;
  ciFailed: number;
}

export interface LedgerView {
  /** Four weeks, oldest first; the last is the current one, so far. */
  weeks: LedgerWeek[];
  totals: {
    accepted: number;
    /** Median minutes from a PR's first green to its merge; null with none. */
    readyMedianMinutes: number | null;
    ci: { finished: number; failed: number; infra: number };
    /** Merged PRs a later revert named; null when GitHub could not be asked. */
    reverts: number | null;
    /** Fresh tokens and API-price cost per accepted change; null when the spend can't be counted. */
    tokensPerAccepted: number | null;
    costPerAccepted: number | null;
  };
  /** The CI steps that failed most (`job · step`), up to five. Only verdicts recorded with their failing step count. */
  topSteps: { step: string; count: number }[];
  /** The first entry the ledger has, when inside the 28 days: the measures cover less than four weeks. */
  since: string | null;
  at: string;
}
