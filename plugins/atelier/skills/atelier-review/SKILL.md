---
name: atelier-review
description: Review a worker's subtask or a pull request with the atelier rubric. Use when you are the orchestrator checking a worker's report, or when asked to review a diff or PR before it goes to the user.
---

# Review a subtask

The reviewer finds; it does not fix. Required findings go back to the worker that owns the subtask.

## 1. Spawn the reviewer

Give the diff to the `atelier-reviewer` agent (it runs on the `@review` role, ideally a different
model family from the workers). Its spec: the task's goal in one line, the subtask's spec, the
branch or PR, and the worker's evidence report.

## 2. Large or risky subtasks: try to break it

A subtask is large or risky when it changes a public contract, data or schema, auth or permissions,
money, or more than a few hundred lines. For those, spawn two or three `atelier-reviewer` agents in
parallel, each with one lens:

- **correctness:** logic errors, edge cases, wrong assumptions, missing tests on error-prone logic;
- **failures:** swallowed errors, fallbacks that hide problems, retries that mask bugs;
- **security:** new trust boundaries, input validation, secrets, permissions, dependencies.

Keep only findings backed by evidence: a `file:line` that shows the problem, a reproduction, or a
failing test. Drop findings that are only plausible. When two lenses report the same problem, it is
one finding.

## 3. Decide

- Any required finding: send the findings back to the worker, with the scenario and how to verify the
  fix. Review the new head again when it comes back.
- No required finding: the subtask is ready. Put the suggestions in the ready message; they don't block.

Don't block on style a linter could enforce. If the same finding comes up a second time across subtasks
or tasks, run the `atelier-correct` skill on it.
