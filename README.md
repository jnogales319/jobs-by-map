# Jobs by Map

Find software development jobs near a location, anchored on real company
office presence rather than raw job postings. See [`docs/SPEC.md`](docs/SPEC.md)
for the full specification, rationale, and decisions log.

## Structure

npm workspaces monorepo:

- `packages/shared` — domain types and geo/distance math, used by both apps.
- `packages/server` — TypeScript/Express backend. Proxies the job-search
  provider (API keys can't live in the browser) and will host the
  office-qualification and title-matching logic (see `docs/SPEC.md` §3, §5).
- `packages/web` — React/Vite frontend. Map + list, side-by-side.
- `packages/e2e` — Playwright end-to-end tests.

## Getting started

```bash
nvm use         # or: install Node from .nvmrc
npm install
cp packages/server/.env.example packages/server/.env
# fill in ADZUNA_APP_ID / ADZUNA_APP_KEY — free key: https://developer.adzuna.com/signup

npm run dev:web     # http://localhost:5173
npm run dev:server  # http://localhost:3001
```

## Scripts

| Command                           | What it does                                                     |
| --------------------------------- | ---------------------------------------------------------------- |
| `npm run lint`                    | ESLint across the repo (includes `jsx-a11y` for the frontend).   |
| `npm run typecheck`               | `tsc --noEmit` across every package.                             |
| `npm run test`                    | Unit tests (shared, server, web).                                |
| `npm run test:e2e`                | Playwright end-to-end tests (requires `npx playwright install`). |
| `npm run build`                   | Production build of every package.                               |
| `npm run format` / `format:check` | Prettier.                                                        |

Commits are enforced as [Conventional Commits](https://www.conventionalcommits.org/)
via commitlint + husky (`.husky/commit-msg`), and a pre-push hook
(`.husky/pre-push`) runs format/lint/typecheck/unit-tests before any push
reaches the remote.

## Contributing

`main` is branch-protected — all changes land via a feature branch and pull
request. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the branching
convention and the living-documentation audit every PR requires.

## Current state

This is a scaffold: the domain model, geo math, Adzuna adapter (normalization
only, tested against a recorded fixture), and UI layout are real and tested.
The actual search pipeline — fan out to the adapter, run office-qualification
and title matching, return results — is not wired up yet (`/api/search`
currently returns `501`, and the UI renders sample data). See `docs/SPEC.md`
§7 and the `TODO`s in `packages/server/src/app.ts` and `packages/web/src/App.tsx`.
