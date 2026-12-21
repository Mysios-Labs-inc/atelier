---
name: atelier-correct
description: Turn a correction made twice into a check that enforces it. Use when the same review finding, instruction or fix has come up twice, or when asked to "encode this", "make it a rule" or "stop this from happening again".
---

# Turn a repeated correction into a check

A rule written in prose is the weakest guard: agents read it and still break it. When the same
correction comes up twice, enforce it in the code instead.

## 1. State the correction

One sentence: what went wrong, and what right looks like. Find the two or more places it happened
(review findings, PR comments, chat) and link them.

## 2. Pick the strongest place to enforce it

Try these in order and use the first that can express the rule:

1. **Structure:** make the wrong thing impossible (a function that owns the operation, a module
   boundary, deleting the old path).
2. **Types:** make the wrong state unrepresentable (narrow types, branded ids, exhaustive switches).
3. **Lint:** a lint rule or a custom rule for the pattern.
4. **Tests:** a test that fails when the behavior is wrong.
5. **CI:** a check script that fails the build.
6. **Docs:** only when none of the above can express it. Then keep it to one line in the project's
   agent instructions, next to the reason.

## 3. Verify the check works

Reproduce the original mistake and confirm the new check fails on it, then confirm it passes on the
correct code. A check that never failed has not been shown to catch anything.

## 4. Record it

In the PR that adds the check, list the occurrences that led to it and the rule it enforces. If an
instruction in the agent docs is now covered by the check, delete the instruction.
