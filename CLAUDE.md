# Operating rules for this repository

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the full policy. The essentials,
for any agent session working here:

- **Never commit or push directly to `main`.** It's branch-protected
  (requires a PR + passing `build-and-test` check) — but follow the rule
  regardless of whether protection is active. Create a branch
  (`<type>/<short-description>`, matching Conventional Commits types) for
  any change, however small.
- Open a pull request to merge into `main`. Don't merge it yourself unless
  explicitly asked to — default to leaving it for the user to merge.
- A pre-push hook already runs format/lint/typecheck/unit-tests; don't
  bypass it (`--no-verify`) without saying so explicitly.
- Before opening or updating a PR, audit `docs/SPEC.md` and `README.md`
  against the change — update them if a decision, capability, or documented
  gap changed, and say explicitly in the PR if no doc change was needed.
