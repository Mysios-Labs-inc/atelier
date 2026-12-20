---
name: atelier-prove
description: Prove a piece of work before pushing it. Use when you are a hand (a worker agent) that finished a piece and is about to push, or when asked to "prove", "verify before push" or "push once".
---

# Prove a piece before pushing

Your piece is pushed once, after the checks that cover your change pass. Each push restarts CI, so a
push that fails a check you could have run first costs everyone a CI cycle. If your piece says the foreman
pushes (a piece on its own bench, from the Atelier engine), commit and report instead of pushing.

## 1. Find the checks that cover what you touched

From `git diff --name-only <base>...HEAD`:

- the typecheck of each package you touched;
- the tests of the files you changed, and the tests that import them;
- the linter on the changed files;
- integration or database-backed tests that exercise the code you changed. The project's CI config
  tells you which suites exist and how they are run.

## 2. Run them where they belong

- Typechecks, unit tests and lint on the changed files: run them locally.
- Heavy suites (full test runs, database-backed or end-to-end tests): don't run them on a shared
  machine. Run only the files that cover your change, on a remote box or in a container; where you
  push yourself, you may push to a draft PR and let CI run them. Say which you did, or list them under
  "Not verified" for the foreman.

A check that fails: fix the cause and run it again. Don't skip it, weaken it, or mark it as expected
to fail.

## 3. Push once (or commit) and report evidence

When every check that covers your change has passed, push, or commit only if the foreman pushes. Then
report:

```
Piece: <one line>
Branch / PR: <name or link>
Head SHA: <sha>
Checks run: <command> → <result>, one per line
Not verified: <what you could not run, and why>
```

"Not verified" is required. Write "nothing" only when it is true.
