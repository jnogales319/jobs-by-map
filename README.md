# Jobs by Map

Find software development jobs near a location, anchored on real company
office presence rather than raw job postings. See [`docs/SPEC.md`](docs/SPEC.md)
for the full specification, rationale, and decisions log.

## Structure

npm workspaces monorepo:

- `packages/shared` — domain types and geo/distance math, used by both apps.
- `packages/server` — TypeScript/Express backend. Proxies the job-search
  provider (API keys can't live in the browser) and hosts the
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

The search pipeline is real end-to-end: `/api/search` geocodes the query
location (Nominatim, cached), calls the Adzuna adapter (also cached), groups
results into companies, and runs office-qualification (`docs/SPEC.md` §3.1)
and the title matcher (`docs/SPEC.md` §5, `packages/server/src/matching/`)
itself rather than trusting the provider's own filtering. The frontend calls
this endpoint directly — no more sample data — with a loading/error state on
the search form. The most recent search's results persist across visits via
`localStorage` (`docs/SPEC.md` §7), with a "Results from ..." timestamp shown
alongside them. A Nominatim-geocodable location Adzuna's own coarser `where`
resolver can't recognize (e.g. a real neighborhood/submarket) falls back to a
derived postcode/city, retried once (`docs/SPEC.md` §7), instead of silently
reporting zero results.

Known v1 gaps carried over from `docs/SPEC.md`: distance is area-centroid
precision at best (§3.1a), a remote-first company with zero city-tagged
postings anywhere is invisible to office-qualification (§3.1's known gap),
and a company's "careers page" link is actually its first matched job's
apply URL (Adzuna has no canonical careers-page field).
