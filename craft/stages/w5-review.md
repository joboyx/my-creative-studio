---
# Adapted from OpenMontage skills/meta/reviewer.md (critique rules, severity, two rounds) and
# skills/meta/checkpoint-protocol.md (AGPL-3.0); modified: the W5 review rounds of mycs.
id: stages/w5-review
kind: stage
title: 'W5 Review rounds: what good looks like'
verified: 2026-12-03
sources:
  - OpenMontage skills/meta/reviewer.md
  - OpenMontage skills/meta/checkpoint-protocol.md
---

# W5 Review rounds: what good looks like

An independent review, then the user's notes when they give some, then a better version. Ends with: the final gate passed (at once on a free job).

## The independent reviewer

A reviewer that did not make the work and does not see your reasoning: a subagent or the user's reviewer command. Give it each version file, a contact sheet, the plan row and the brief; nothing else. Ask for:

- a score from 1 to 10 and pass or fail per deliverable;
- findings that are **accurate** (each names a time, a frame or a field), **complete** (after one problem, look for the same class elsewhere) and **constructive** (each critical finding has a concrete fix: "the caption at 4.2 s says 'there', the speaker says 'their'; change the word");
- a finding with no fix is an "investigation", not a "critical".

It checks: the hook in the first 3 s, the payoff at the end, standalone sense, captions against the speech, framing, the "AI look" list (`principles/ai-look`), the promise against the brief.

Record the result on each version: a `reviewed` check named `reviewer` with the score and the findings. No reviewer available: record `not_run` and tell the user.

## Rounds

- Fix every critical finding, then review the new version. At most 2 reviewer rounds per version; then the user decides.
- The user's notes come pinned to a time or a region. Answer every note: what changed and in which version, or why not, in one sentence.
- Make a new version for changes; never overwrite one. Reject the version it replaces.
- After 3 rounds on one deliverable, propose a new brief or plan for it instead of a fourth version.

## Review it

- Compare the new version with the old: the check diff shows what changed; nothing that passed may now fail.
- Every note answered, every critical finding fixed or explained, before the final gate opens again.
