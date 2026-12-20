<!--
Write an ADR when someone could reasonably undo a deliberate choice because the code does not show why it was made. How-tos, inventories and settings belong in the docs, specs or config comments.

Name the file `NNNN-short-topic.md`, numbered one above the highest ever used, deleted ones included: `git log --format= --name-only -- docs/adr | grep -oE '[0-9]{4}' | sort | tail -1`. Check again before merging, since a parallel branch may have taken it; once merged, a number never changes. Keep the record current: edit it when the decision changes, delete it when the decision no longer applies.

Delete this comment, and the Alternatives section if nothing else was plausible.
-->

# ADR-NNNN State the decision

## Context

The constraint that makes the choice non-obvious.

## Decision

What we do and why, precisely enough to settle the next case. Link the code or spec that implements it.

## Alternatives

- **Option** – why not.

## Consequences

What gets easier, what gets harder, and what must stay true.
