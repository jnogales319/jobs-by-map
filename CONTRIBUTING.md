# Contributing

Applies to every change, whether made by a human or an AI agent working in
this repository.

## Branching and pull requests

- `main` is protected: no direct commits or pushes, including by the repo
  owner. Every change lands via a branch + pull request.
- Branch names follow `<type>/<short-description>` (e.g.
  `feat/title-matcher`, `fix/office-distance-bug`), using the same `type`
  vocabulary as commit messages (see below).
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/)
  and are enforced by commitlint via husky (`.husky/commit-msg`). Keep logic
  and its tests in the same commit.
- Merging requires the `build-and-test` CI check to pass. Prefer squash or
  regular merge over rebase-merge so the PR's commit history is preserved
  (atomic commits are part of the point).

## Before pushing

A pre-push hook (`.husky/pre-push`) runs `format:check`, `lint`, `typecheck`,
and the unit test suite automatically. If any of those fail, the push is
rejected — fix the issue rather than bypassing the hook (`--no-verify`)
except in a genuine emergency, and say so in the PR if you do.

End-to-end tests (`npm run test:e2e`) are **not** part of the pre-push hook —
they need installed browsers and are slower. CI runs them on every push to a
PR.

## Living documentation

`docs/SPEC.md` and the `README.md` files are living documentation: they
describe current decisions and state, not a point-in-time snapshot. Every
PR must audit them against the change being made:

- If the PR changes a decision, adds a capability, or closes a known
  gap/limitation documented in `docs/SPEC.md`, update the relevant section
  (and its decisions log, §11) in the same PR.
- If the PR doesn't require a doc change, say so explicitly in the PR
  description rather than leaving it unaddressed — the PR template's
  checklist exists to make this a conscious decision every time, not an
  afterthought.
- Treat stale documentation as a bug: if you notice `docs/SPEC.md` no longer
  matches reality while working on something else, fix it in that PR (or
  flag it) rather than leaving it for later.
