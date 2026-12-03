# Jobs By Map — Specification v0.1

Status: **Approved. Search pipeline implemented** (npm workspaces: `shared`/`server`/`web`/`e2e`);
`/api/search` is real end-to-end and the frontend calls it — see the root `README.md` "Current
state" section.

## 1. Overview

A web app that takes **location**, **range**, and a **job title filter**, and returns matching
**companies** — not raw job postings — as pins on a map and rows in a side-by-side list. Each row
carries company name, distance, careers page, and the specific job postings that matched the
filter.

## 2. Intent

Primary use case: find software development jobs (remote or in-person) near the user's home,
anchored on real company locations rather than on where a posting happens to say "remote." Initial
usage is personal, U.S.-only, centered on San Diego, CA.

## 3. Domain model

```
Company
  - name
  - careersPageUrl
  - offices: Office[]          // only offices that qualified for this query
  - matchedJobs: JobPosting[]  // flat list — see §3.2, not attributed per office
  - distance: number           // distance to the NEAREST qualifying office

Office
  - locationLabel (e.g. "San Diego, CA")
  - coordinates (lat/lng)
  - distance: number           // from query location

JobPosting
  - title
  - remote: boolean | "hybrid" | "onsite" | "unknown"
  - applyUrl
  - postedDate?: string        // best-effort, frequently unavailable — see §3.3
```

### 3.1 Office-qualification rule (the core matching logic)

A company appears in results if it has **at least one office within range of the query
location**, regardless of whether any of its job postings are remote-eligible.

- A posting with a concrete city/state in its location field is treated as evidence of an
  office there — **whether or not that specific posting is remote-eligible.** A fully
  remote-eligible role still has a home-base office, and that's what's being matched against the
  query.
- A posting with no city (e.g. "Remote," "Remote (US)") contributes no office evidence.
- If **every** posting at a company is untagged "Remote" with no city anywhere, the company has
  no determinable office and is correctly excluded — e.g. a Seattle-only company should not
  surface for a San Diego query merely because it offers remote work.
- Conversely, a company with a real San Diego office surfaces for a San Diego query even if 100%
  of its current postings are remote-eligible.

**Known v1 gap:** a "remote-first" company that tags _every_ requisition "Remote - US" with zero
city tagging anywhere is invisible to this logic even if it has a real, physical San Diego office
— there is no signal in the job-posting data to find it. Closing this requires a separate
company/office directory (e.g. a curated list, or a data provider like Clearbit) layered on top.
Explicitly deferred — not a v1 blocker, but a known blind spot to disclose if this ships for
other users.

#### 3.1a Empirically confirmed against a live Adzuna key (not just docs)

Tested with real San Diego software-engineer queries. The schema is as documented
(`location.display_name`, `location.area`, `latitude`/`longitude`, `created`, `redirect_url`,
`company.display_name`), and the `distance` param (miles) is genuinely respected — tightening or
widening it measurably changed the result count (5mi → 900, default/no param → 913, 25mi → 1,137
matches for "software engineer" near San Diego).

**But the lat/long fields are area centroids, not per-listing geocodes.** Across 20 distinct
results from 20 different companies, only **two distinct coordinate pairs** appeared — every
"San Diego, San Diego County" result (Leidos, AeroVironment, BAE Systems, Northrop Grumman,
ServiceNow, L3Harris, Noblis, among others) shared the identical pair. Worse, one listing's
geocoding was simply wrong: a Raytheon posting tagged `location: "San Diego, San Diego County"`
had its own description text read _"Location: US-AZ-TUCSON-801..."_ — the job is in Tucson, AZ;
the location field is not reliable at the individual-posting level.

This doesn't break §3.1's company-level qualification logic (Raytheon's real San Diego presence
is genuine, so that specific mis-tag doesn't cause a false company inclusion), but it does
confirm — empirically, not just as a theoretical caveat — that **distance is city/area-level
precision at best, and individual postings can be flatly mis-located.** The UI should present
distance as approximate, not implied-GPS-accurate. Also confirmed: Adzuna has no native remote
filter (`what=remote software engineer` returned 0 results) — "Adzuna reports where a job sits,
never how it's worked" — so the remote/hybrid/onsite badge must come from text-parsing the
title/description, as already planned in §6.

### 3.2 Why jobs aren't nested per office

Originally considered nesting `office → jobs`. Rejected: individual job postings very often don't
specify which physical office they belong to (especially once a role is tagged
hybrid/remote-eligible), so that attribution is frequently impossible to make reliably. Instead:

- A company with multiple qualifying offices still renders as **one row**, not one row per
  office.
- Its `matchedJobs` list is flat — jobs aren't claimed to belong to a specific one of the
  company's qualifying offices unless the data actually says so.
- The map may show **multiple pins** for that one company (one per qualifying office).
  Hovering the single list row highlights _all_ of that company's qualifying pins together.

### 3.3 Posted date is best-effort only

Many sources (especially outside dedicated job boards) don't expose a reliable posted date.
`postedDate` is optional and shown when present, but is **not** relied on as a sort/filter
guarantee in v1 — "sort by date posted" is a future nice-to-have, not a v1 commitment.

## 4. Inputs

| Input                             | Required                | Notes                                                                                                                          |
| --------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Location                          | Yes                     | Address, city, or ZIP — any precision down to city-level. US only for now.                                                     |
| Range                             | No, defaults to 25 mi   |                                                                                                                                |
| Job title filter                  | Yes                     | Free text; matched by intent, not exact string (see §5).                                                                       |
| Exclude defense/DoD/military jobs | No, defaults to **off** | Best-effort heuristic, not a guarantee — see §7's "Defense/DoD/military exclusion" for exactly what it does and doesn't catch. |

## 5. Title relevance matching

Deterministic, staged approach — no ML/LLM dependency for v1:

1. **Normalize** — lowercase, strip seniority/location noise tokens.
2. **Alias table** — synonym clustering (e.g. `software engineer / developer / SWE / programmer
/ full-stack engineer` all satisfy a "Software Developer" filter).
3. **Negative list** — explicit exclusions that share vocabulary but aren't the same discipline
   (`sales engineer`, `solutions architect`, `engineering manager`, `recruiter`), plus an optional
   exclusion of intern/contract postings.
4. **Qualifier-word disambiguation** — a second, differently-shaped exclusion mechanism, for a
   false positive the negative list's exact-phrase matching can't catch: the cluster's bare
   `programmer` alias is deliberately broad, but collides with manufacturing/machining titles
   using the same word for an unrelated discipline (`CNC Programmer`, `CMM Programmer`, `Senior
CNC Machinist / Programmer` — the qualifier word isn't always adjacent to "programmer", so an
   exact-phrase negative-list entry alone can't catch every case). A small set of qualifier words
   (`cnc`, `cmm`, `plc`, `machinist`) appearing _anywhere_ in a title alongside `programmer`
   marks it as that different discipline instead — exempted only when the filter itself names the
   _same_ qualifier (e.g. filter `CNC` or `CNC Programmer` still finds a `CNC Programmer` job; a
   `CMM Programmer` filter does not).
5. Seniority is modeled as an **independent axis** from discipline, so a future "exclude
   senior-only" filter doesn't require touching the discipline matcher.

The alias/negative tables are built as a small curated dataset with paired test fixtures (real
title → expected match/no-match), so matcher changes are regression-tested, not vibes-checked.
Embedding similarity or an LLM reranker are explicitly future upgrades (§10), swapped in once the
fixture set shows the deterministic matcher's ceiling.

**Implemented** as its own module, `packages/server/src/matching/titleMatcher.ts` (tests in the
adjacent `.test.ts`). The curated cluster set is intentionally small, not exhaustive: one alias
cluster for "software engineer / software developer / SWE / programmer / full-stack engineer /
backend-or-frontend engineer/developer / application developer", and a short negative list (sales
engineer, solutions architect, engineering manager/director, recruiter). A `titleFilter` that
doesn't match a curated cluster falls back to direct substring containment rather than matching
nothing, so the matcher still behaves reasonably for disciplines not yet curated. Growing the
clusters/negative list for other disciplines is expected as real usage surfaces gaps — add a
fixture pair alongside each addition.

Each cluster also carries a `searchKeywords` list — single curated words (not the exact alias
phrases) used to build Adzuna's `what_or` pre-filter (§7), kept separate from this module's own
precise matching logic even though both live in the same cluster definition.

## 6. Output / UI

- **Map + list, side-by-side.** Hovering a list row highlights its office pin(s) on the map, and
  vice versa.
- List columns: company name, distance (to nearest qualifying office), careers page link,
  expandable matched-jobs sub-list (title, remote/hybrid/onsite badge, apply link).
- Distance is displayed as **approximate** (e.g. "~4 mi"), not implied-precise — confirmed by
  testing that provider geocoding is city/area-centroid level, occasionally mis-tagged (§3.1a).
- Default sort: distance. Also sortable by company name.
- Distance buckets (0–5/5–10/etc.) are **derived from the active range**, not a fixed ladder —
  deferred to post-v1 regardless (see §9).
- No separate "remote" section/toggle: remote-eligibility is a per-job badge, not a filtering
  axis — a remote job simply rides along under whichever qualifying office anchored the company
  into the results.
- Shareable state: search parameters encoded in the URL query string (no accounts needed to get
  "save/share a search" for free).

## 7. Architecture

- **Frontend:** TypeScript + React (Vite), map library TBD at scaffold time (Leaflet/MapLibre —
  avoid a paid-key dependency for a personal-use v1).
- **Backend:** TypeScript (Node), required because API keys/secrets can't live in the browser and
  providers won't grant CORS to a browser-side caller. Shared types between matcher logic and UI
  live in a common package.
- **Data source, v1:** aggregator-first. Default pick: **Adzuna's API** (US coverage, built-in
  radius search, posting-level location strings usable as office-evidence per §3.1). Swappable —
  flag now if you have a preferred provider/key already.
  - "Stepping through a company's own careers page" was the original framing but is a _means_,
    not a requirement — the actual goal is "return companies with current openings matching the
    filter." Direct ATS adapters (Greenhouse/Lever/Ashby expose structured public job boards) are
    a quality upgrade to layer in later, not a v1 blocker.
  - **Validated against a real local employer sample, not assumed:** probed 20 companies pulled
    from Tech San Diego's regional directory (402 listings total, only reliably sampled the first
    20 without a headless browser) against Greenhouse/Lever/Ashby's public APIs plus each
    company's own careers page. Result: **2/20 (10%)** hit an easy structured ATS API (Drata on
    Ashby, Netradyne on Greenhouse); **3/20 (15%)** run enterprise HR suites with no comparable
    public API (Dexcom on Eightfold/SuccessFactors; Flock Freight and HM Electronics on UKG);
    the remaining **15/20 (75%)** showed no detectable ATS signature from a static fetch. This
    confirms ATS adapters would cover only a small slice of a representative local directory —
    the reason aggregator-first stays the primary source, with ATS adapters as a later
    enrichment for the subset where it's actually easy, not a primary strategy.
  - Explicitly avoided: scraping LinkedIn/Indeed directly — against terms of service and hostile
    to automation; not worth the fragility for a dual-use win that aggregator APIs already cover.
  - **Adzuna query strategy: `what_or` as a coarse pre-filter, our matcher as the precise one.**
    Adzuna's `what` param was originally passed the user's `titleFilter` directly — but that let
    Adzuna's own fuzzy text match pre-filter which jobs we ever fetched, _before_ our own
    alias-cluster matcher (titleMatcher.ts, §5) ever saw them. That both defeated the point of
    having a curated matcher (a job titled only "SWE" might never come back from Adzuna at all)
    and risked silently dropping a company's only locally-posted job that's needed purely as
    office-evidence (§3.1) regardless of its title. `what` was dropped entirely for that reason —
    but doing so exposed a worse problem once `results_per_page`'s hard cap at 50 was confirmed
    (below): an unfiltered fetch draws from every job category in the area (nursing, retail,
    everything), not just the target discipline. Empirically, a local pool of ~8,094 jobs with
    "software engineer" at only ~5.8% of it (470, checked against Adzuna's own site) means an
    unfiltered random 50-result page would expect only ~3 matches — nowhere near the ~470 that
    exist. Precision went up when `what` was dropped; recall collapsed to almost nothing, because
    of the one-page ceiling.
    - Fixed with **`what_or`** — empirically confirmed (live call) to do genuine OR matching
      across its space-separated terms, unlike `what`'s stricter phrase/AND match: a
      two-unrelated-term query ("nurse accountant") returned a mix of both disciplines, not an
      intersection. Each curated title cluster (§5) now also carries a `searchKeywords` list of
      single words (not phrases — `what_or`'s OR semantics are per-word regardless), and the
      pipeline sends that cluster's keywords as `what_or` (or the filter's own normalized words,
      for a filter outside any curated cluster) — narrowing what lands in the one affordable page
      toward relevance, while `what` stays unset and titleMatcher.ts remains the precise,
      authoritative gate on whatever comes back. Same two-layer principle (provider = coarse, our
      code = authoritative) already used for location/distance.
    - **Honest limitation:** this meaningfully improves the typical case but doesn't fully solve
      recall — a single 50-result page still can't guarantee completeness for a very high-volume
      search term in a dense area. Not pursued further for v1 (pagination would fix it but costs
      real calls on a rate-limited key — see §9).
    - A search fetches a single page (`results_per_page=50`) by default — more pages means more
      Adzuna calls, which is real call-budget cost on a rate-limited key, not just latency. **50
      is Adzuna's actual hard cap, empirically confirmed** (requesting `results_per_page=100`
      against a real query still returned exactly 50) — not an estimate. "Load more" (below) is
      the explicit, on-request way to fetch additional pages; nothing paginates automatically.
- **Query-location geocoding:** Adzuna's own lat/long is area-centroid precision for _job
  postings_, not a geocode of the _query_ location (§3.1a) — we need our own coordinate for the
  query location to compute real distances against results and enforce our own range filter,
  rather than trusting Adzuna's `distance` param alone. Implemented with **Nominatim**
  (OpenStreetMap's free geocoder, `packages/server/src/geocoding/nominatim.ts`) — no API key,
  consistent with already picking Leaflet/OSM for the map over a paid-key provider. Per
  Nominatim's usage policy: requests carry a descriptive `User-Agent`, and results are cached
  in-process by location string (no retries/backoff for v1 — a failed or empty lookup throws a
  typed error, surfaced to the client as a 400). Scoped to `countrycodes=us` (§2's already-stated
  US-only scope) — found via manual testing, not a theoretical concern: a bare ZIP like "92121"
  (San Diego, CA) is globally ambiguous without this and resolved to a matching postal code in
  Klaipėda, Lithuania instead, silently zeroing out every real result (every company failed the
  distance check against an origin ~6,000 miles off) rather than erroring in any visible way.
- **Adzuna `where`-resolution fallback.** Adzuna resolves its own `where` param with a far coarser
  geocoder than Nominatim's — confirmed empirically against a live key: a real San Diego
  neighborhood/submarket ("Sorrento Mesa, CA") that Nominatim geocodes correctly returns Adzuna
  `count: 0` verbatim, while that same place's ZIP code or city name returns tens of thousands of
  real results. Left as-is, this silently presented as "0 companies found" — indistinguishable
  from a location that genuinely has no nearby jobs. Nominatim's response is requested with
  `addressdetails=1` so a broader, Adzuna-recognizable fallback (its postal code, else
  city/town/village + state) can be derived from the same lookup
  (`geocoding/nominatim.ts`'s `GeocodeResult.adzunaFallbackWhere`). `search/searchPipeline.ts`
  retries with this fallback exactly once, only when the primary attempt (at the raw query text)
  reports zero total results on the initial page-1 search — "load more" never retries, since
  reaching it already implies page 1 succeeded with real jobs. The retry's result overwrites the
  zero-result cache entry, and a `fallbackAttempted` flag on the cache entry prevents re-retrying a
  genuine dead-end location (one where the fallback also comes back empty) on every repeated
  identical search within the cache TTL.
- **Caching, v1:** in-process only, no database. This is v1 infrastructure (not deferred) —
  without it, every identical query re-fans-out to every provider call during normal day-to-day
  dev/use (`packages/server/src/cache/ttlCache.ts`). Two layers, with deliberately different
  policies since they have different staleness profiles:
  - _Geocoded location → coordinates_ (`geocoding/nominatim.ts`): effectively immutable — a
    location string's coordinates don't change — so this cache has **no TTL at all**, just a plain
    in-process map that lives for the process's lifetime.
  - _Provider (Adzuna) search results_ (`search/searchPipeline.ts`), which office-qualification is
    derived from (§3.1): keyed on provider+**location+the `what_or` keyword set** (see the Adzuna
    query strategy bullet above) — not radius, and not the raw titleFilter text either. Filters
    that map to the same curated cluster (e.g. "Software Developer" / "Software Engineer") share
    one cache entry, same as if keyed on location alone; a filter outside any cluster gets its own
    entry keyed by its own words, because the actual fetch differs then, not just the filter text.
    Range enforcement already happens in our own distance math (`officeGrouping.ts`), not Adzuna's
    `distance` param, so the radius we _request_ and the radius we _enforce_ are decoupled: every
    fetch requests a **50mi ceiling** (or the requested range, if wider) regardless of the range
    actually asked for, and the same cached result set is re-filtered locally for whatever
    narrower range a given query needs. One provider call this way covers a user trying 10mi,
    then 25mi, then 40mi on the same search (or a different same-cluster title filter), instead of
    several. If a later request's range exceeds the cached ceiling, that's a real miss: refetch at
    a widened ceiling (the larger of the old ceiling and the newly requested range), overwriting
    the cache entry. Concurrent identical-key requests (a
    double-click, two tabs) share the same in-flight fetch rather than each triggering a separate
    live call. TTL is **45 minutes** (midpoint of the "~30-60 minute" target) — long enough that
    back-to-back identical searches in one sitting don't re-hit Adzuna, short enough that a user
    returning later the same day still sees newly posted roles.
- **"Load more" pagination.** Adzuna's 50-results-per-page cap (confirmed above) means a search
  only ever saw page 1, even when Adzuna's own `count` reported far more matches existed. The
  provider cache entry now tracks accumulated jobs across however many pages have actually been
  fetched (`pagesFetched`), plus Adzuna's reported `totalCount`, instead of holding just one
  page's worth. `/api/search` takes an optional `page` param (default 1); the response carries a
  `hasMore` flag (`pagesFetched * 50 < totalCount`) so the frontend knows whether to offer a "Load
  more" control at all.
  - Fetching "page N" never re-fetches pages already cached: if the cached ceiling radius still
    covers the request and enough pages are already accumulated (or no more exist, per
    `totalCount`), it's a no-op — no wasted Adzuna call. Otherwise, exactly **one** additional page
    is fetched (the next unfetched one, at the same `where`/`distance`/`what_or` as the original
    search) and appended to the cached entry — never more than one Adzuna call per "load more"
    click.
  - A **wider range** (exceeding the cached ceiling) is a genuinely different Adzuna result set —
    that resets pagination and refetches fresh at page 1 rather than appending to a now-stale
    generation of pages.
  - Frontend: a "Load more" button at the bottom of the results list (`ResultsList.tsx`), shown
    only when `hasMore` is true. Deliberately **does not** share the main search's loading/error
    state — a "load more" request is additive, not a replacement search, so a failure (or the
    in-flight state while it's loading) never clears the results already on screen. It does share
    the same `AbortController`-based cancellation as a fresh search (only one network operation is
    ever "the current one"), so submitting a brand-new search correctly cancels a still-pending
    "load more" and vice versa.
  - **Honest limitation, stated plainly, not hidden:** "load more" extends how far a user can dig,
    but each additional page still costs a real Adzuna call, and a very large `totalCount`
    (8,094 was observed for an unfiltered local search) means a user who keeps clicking "load
    more" burns through call budget fast on a rate-limited free-tier key. That's an inherent
    tradeoff of the provider's pricing/rate-limit model, not a bug.
- **Client-side results persistence.** The most recent search's results, the query that produced
  them, and when they were fetched are written to the browser's `localStorage`
  (`packages/web/src/storage/resultsCache.ts`), so returning to the site shows the same results
  (and the same search form) without re-searching, and displays a "Results from &lt;timestamp&gt;"
  caption. This is a **single slot**, not a history — a new search's successful response
  overwrites it outright, same as it overwrites `App`'s in-memory state. It's distinct from the
  server-side provider-response cache above: that one is in-process, keyed by query, and shared
  across requests on the server; this one is per-browser and only ever holds the one most-recently
  viewed search.
  - Written on every successful fresh search or "load more" (the "load more" write stores the same
    already-accumulated company set the response carries — see above — not a client-side append).
  - **Left untouched on a failed fetch**, fresh search or "load more" alike — a transient error
    shouldn't cost the user their last known-good results/timestamp on the next reload, mirroring
    "load more"'s existing never-clear-what's-on-screen rule.
  - **No TTL/expiry.** Staleness is surfaced only via the displayed timestamp, never auto-cleared —
    the user decides whether to re-search. (The 45-minute server-side provider cache above still
    governs whether a re-search actually re-hits Adzuna or not.)
  - A read/write failure (storage disabled, quota exceeded, corrupt stored JSON) is swallowed:
    this is a nice-to-have, never allowed to block or break a search.
- **Company/ATS registry data** (if/when ATS adapters are added): a JSON file checked into the
  repo — doesn't require a database.
- **Defense/DoD/military exclusion** (optional, default **off** — §4). San Diego has a heavy
  defense-contractor presence (Raytheon, Leidos, Northrop Grumman, BAE Systems, L3Harris, General
  Dynamics NASSCO, plus less-obvious staffing/subcontractor names like Alutiiq and Prodigy One
  seen in real local test data), so this is a real, requested filter, not hypothetical.
  - **Can Adzuna do this alone? Investigated, concretely: no.** There's no employer-exclude
    param documented or found. There's no dedicated "defense" category in Adzuna's category
    taxonomy — the standard category list (accounting-finance, it-jobs, engineering,
    trade-construction, healthcare-nursing, etc., confirmed against Adzuna's own category docs)
    has nothing defense-specific; `it-jobs`/`engineering-jobs` are the closest fits but aren't
    defense-specific either. `what_exclude` exists and (confirmed empirically, same live call as
    the `what_or` verification above) does full-text exclusion — a test excluding "remote" found
    it in 0/50 results' titles **and** descriptions, consistent with Adzuna's own docs language
    ("exclude any ads that contain the keyword"). But `what_exclude` alone would still miss
    defense-adjacent work at companies that don't say "defense"/"military" in the posting text,
    and its behavior with _multiple_ space-separated terms (AND vs. OR vs. phrase) wasn't
    verified — so v1 does **not** wire `what_exclude` into the Adzuna request at all, rather than
    guess at unverified semantics. A single well-chosen keyword passed to `what_exclude` as a
    coarse assist is a reasonable future enhancement once that's actually confirmed; not pursued
    now.
  - **So this is entirely local**, implemented in `packages/server/src/search/defenseFilter.ts`,
    combining two signals (same shape as workArrangement.ts's existing text-derived signal):
    1. A small, **explicitly incomplete** company-name denylist for the obvious primes plus a
       couple of less-obvious names from real local data. Any posting at a denylisted company is
       excluded by company affiliation — not just postings whose own text mentions defense work.
    2. A keyword heuristic over title+description (security/secret clearance, DoD, classified,
       military, defense contractor) for companies not on the denylist.
  - Applied to the candidate job list itself, before office-grouping — a defense-only posting
    never counts as office-evidence either, but a company with both defense and non-defense local
    postings still qualifies on its non-defense one(s); its defense postings just don't appear.
  - **Honest limitation, stated in the UI copy too:** this is best-effort, not a guarantee. The
    denylist is inherently incomplete (it cannot enumerate every defense-industry employer or
    subcontractor). The keyword heuristic can have false negatives (defense work described
    without any of these words) and false positives (e.g. a building/facilities "security
    clearance" requirement unrelated to defense work, or a cybersecurity role that happens to
    mention a clearance-adjacent term) — pinned as an accepted trade-off in
    `defenseFilter.test.ts`, not something future-fixed.

## 8. Engineering practices

- Conventional commits; atomic commits pairing logic with its tests.
- GitHub as source control. `main` is branch-protected: every change lands via a feature branch
  and pull request (never a direct commit), gated on the `build-and-test` CI check. A pre-push
  hook runs format/lint/typecheck/unit-tests locally before that. See `CONTRIBUTING.md`.
- Living documentation: this file and the `README.md`s are audited against every PR, not updated
  only when someone remembers to (enforced socially via the PR template's checklist, not by CI).
- Testing: unit tests with fixtures for matcher logic and geo/distance math; adapter tests against
  recorded provider responses (no live-network tests in CI); one Playwright end-to-end happy path.
  No arbitrary coverage-percentage gate.
- Accessibility: WCAG 2.2 AA target. The **list is the accessible source of truth**; the map is a
  visual enhancement layered on top. Every map interaction (hover-highlight, click-select) has a
  keyboard/focus-driven list equivalent. `axe` wired into the Playwright run so this is enforced,
  not aspirational.

## 9. Explicitly cut from v1 (cheap to add later, teach nothing about core viability now)

- Distance buckets / categorization.
- Address-level geocoding precision (city-level is accepted as the practical ceiling given
  posting data).
- Sort by posted date (data too unreliable to commit to).
- Persisted/shared caching across users, any database, auth. (The client-side `localStorage`
  results cache added in §7 doesn't count — it's per-browser, single-slot, and holds no server
  state.)
- Automatic/greedy pagination (looping through every available Adzuna page without explicit user
  action) — §7's "load more" fetches exactly one additional page per click, on request; it never
  fetches ahead speculatively, since each page is a real call-budget cost on a rate-limited key.
- Commute-time-based distance (traffic-aware "minutes away").
- Search history / multiple saved searches / cross-device sync of cached results — §7's client-side
  cache deliberately holds only the single most-recent search.

## 10. Future extensions (post-v1, order not committed)

- Direct ATS adapters (Greenhouse/Lever/Ashby/SmartRecruiters/Workable) for office-attributable,
  higher-quality data than aggregator postings.
- A curated or purchased company/office directory, to close the "remote-first, no city tagged"
  blind spot in §3.1.
- Embedding-similarity or LLM-reranker upgrade to the title matcher, once fixture results show the
  deterministic matcher's ceiling.
- Persisted cache; cache sharing across users in the same area, if/when this moves beyond personal
  use.
- A much longer-lived cache tier (days/weeks) for a dedicated company/office directory, if one is
  ever built (the bullet above) — that data is genuinely stable in a way neither of today's two
  cache layers are, so it would warrant its own lifetime rather than reusing either existing TTL.
- Commute-time-based distance ("30 minutes without traffic" / "30 minutes in rush hour").
- Multi-user hosting: auth, per-user saved searches, rate limiting. Nothing in v1 should assume a
  single hardcoded user, even though v1 itself has only one.

## 11. Decisions log

| Decision                                    | Resolution                                                                                                                                                                                                                                                                                                                         | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Row unit                                    | Company, not job posting                                                                                                                                                                                                                                                                                                           | Map pins are places; a company row with nested jobs fits a map-first UI better than a job-per-row list.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Multi-office companies                      | One row per company, flat job list                                                                                                                                                                                                                                                                                                 | Job→office attribution usually isn't in the data; faking it would be misleading.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Remote jobs                                 | Included under whichever qualifying office anchors the company; no separate remote filter                                                                                                                                                                                                                                          | Office _existence_ near the query is the filter; remote-eligibility is a job attribute, not a location signal.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Office qualification signal                 | City-tagged job postings, not a remote flag                                                                                                                                                                                                                                                                                        | It's the only location signal aggregator/ATS data reliably gives in v1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Careers-page scraping                       | Means, not requirement                                                                                                                                                                                                                                                                                                             | Aggregator-first satisfies the actual intent faster and more reliably; ATS adapters are a later quality layer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Posted date                                 | Best-effort display only                                                                                                                                                                                                                                                                                                           | Frequently absent outside dedicated job boards; not safe as a sort guarantee.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Caching                                     | In v1, in-process only                                                                                                                                                                                                                                                                                                             | Needed for usable dev/day-to-day latency; persistence/sharing stay deferred.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Backend language                            | TypeScript                                                                                                                                                                                                                                                                                                                         | Avoids a second toolchain; shared types with frontend; workload is I/O-bound fan-out, which Node handles fine.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Hosting                                     | Local/personal v1; architecture shouldn't preclude multi-user later                                                                                                                                                                                                                                                                | Stated as a soft future goal, not a current requirement.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Geographic scope                            | US-only, San Diego first                                                                                                                                                                                                                                                                                                           | Narrows geocoding and provider choice; avoids i18n address parsing for now.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Package manager                             | npm, with npm workspaces for the monorepo (frontend/backend/shared packages)                                                                                                                                                                                                                                                       | User is familiar with npm; workspaces give shared types without adding Turborepo/Nx-level tooling the project doesn't need yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Data provider, confirmed                    | Adzuna, kept as v1 default                                                                                                                                                                                                                                                                                                         | Live-tested with a real key: schema and `distance` (miles) radius param both work as documented. Caveat found and accepted: lat/long are area-centroid precision, not per-listing, and can occasionally be mis-tagged (§3.1a) — judged acceptable since it doesn't break company-level qualification, only fine-grained distance precision, which was already cut from v1.                                                                                                                                                                                                        |
| ATS-adapter priority                        | Confirmed secondary, not primary                                                                                                                                                                                                                                                                                                   | Empirically tested 20 real local companies: only 2/20 (10%) had an easy structured ATS API; 15/20 showed none. Validates aggregator-first over a company-directory-first approach.                                                                                                                                                                                                                                                                                                                                                                                                |
| Branching/PR workflow                       | `main` branch-protected; every change via branch + PR, gated on CI; no required approvals (solo project)                                                                                                                                                                                                                           | "Do not commit to main" needed to be an actual rule, not just a habit — enforced via GitHub branch protection, not only documentation.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Query-location geocoding                    | Nominatim (OSM), no API key; in-process cache keyed by location string, with no TTL at all                                                                                                                                                                                                                                         | Adzuna's own coordinates are for job postings, not the query location (§3.1a) — a separate geocode is needed to compute real distances and self-enforce the range filter. Matches the no-paid-key posture already chosen for the map. Coordinates for a given location string don't change, so unlike the provider-response cache below, this one is intentionally permanent for the process's lifetime, not TTL'd.                                                                                                                                                               |
| Geocoding country scope                     | `countrycodes=us` added to the Nominatim query                                                                                                                                                                                                                                                                                     | Found via manual testing: a bare ZIP ("92121", San Diego) resolved to a matching postal code in Lithuania without this, ~6,000 miles off — every real result then silently failed the distance check with no visible error. Matches §2's already-stated US-only scope.                                                                                                                                                                                                                                                                                                            |
| Adzuna `where`-resolution fallback          | Nominatim's structured address (`addressdetails=1`) derives a postcode/city+state fallback; retried once against Adzuna only when the raw query text's primary attempt reports zero total results on page 1; the retry's cache entry is flagged `fallbackAttempted` so a dead-end location isn't retried on every repeat search    | Found via manual testing: a real neighborhood ("Sorrento Mesa, CA") Nominatim geocodes correctly returned Adzuna `count: 0` verbatim — indistinguishable from a location with genuinely no nearby jobs. One bounded retry, not a general retry policy, to stay consistent with this project's rate-limited-key call-budget discipline (§7, §9).                                                                                                                                                                                                                                   |
| Adzuna `what` param                         | Dropped entirely — never sent                                                                                                                                                                                                                                                                                                      | Letting Adzuna's own fuzzy text match pre-filter which jobs we fetch, before our own alias-cluster matcher ever saw them, defeated the point of having that matcher and could silently drop a company's only office-evidence posting. 100% of precise discipline matching is ours — but see the `what_or` row below for the recall problem this created.                                                                                                                                                                                                                          |
| Adzuna `what_or` param                      | Reintroduced as a coarse, OR-matched pre-filter — cluster/filter keywords, not the raw titleFilter text                                                                                                                                                                                                                            | Dropping `what` combined with the (now-confirmed) 50-result hard cap meant an unfiltered fetch drew from every job category, not the target discipline — empirically, ~3 expected matches in a 50-result sample vs. ~470 actually existing for "software engineer" locally. `what_or`'s confirmed OR semantics narrow the one affordable page toward relevance without reintroducing `what`'s precision problem; titleMatcher.ts stays the authoritative filter on top. Doesn't fully solve recall for a very high-volume term in a dense area — accepted, documented limitation. |
| Adzuna single-page fetch                    | `results_per_page=50` (confirmed Adzuna's actual hard cap via a live call); one page per search by default, explicit "load more" for additional pages                                                                                                                                                                              | Explicit and deliberate rather than silently defaulting — pagination means more Adzuna calls, real cost on a rate-limited key. Automatic/greedy pagination stays cut (§9); on-request "load more" is implemented — see the row below.                                                                                                                                                                                                                                                                                                                                             |
| "Load more" pagination                      | Provider cache tracks accumulated jobs + pagesFetched + totalCount per key; `/api/search` takes an optional `page`, returns `hasMore`; fetches exactly one next-unfetched page per request, never re-fetching an already-cached page; a wider range resets to page 1 fresh                                                         | Lets a user see beyond Adzuna's 50-result cap without wasting a call re-fetching a page already held. Kept to one page per request deliberately — each page is a real, budget-costing Adzuna call on a rate-limited key, so nothing fetches ahead speculatively.                                                                                                                                                                                                                                                                                                                  |
| Provider-response cache key/ceiling         | Keyed on provider+location+the `what_or` keyword set (not radius, not the raw titleFilter text); always fetched at a 50mi ceiling (or the requested range, if wider), re-filtered locally per request; refetch with a widened ceiling if a request exceeds the cached one; concurrent identical requests share one in-flight fetch | Range enforcement already happens in our own distance math, so caching per exact radius caused a miss on every range tweak. Keying on the what_or keyword set (not raw title text) means same-cluster filters still share a cache entry, while a filter that genuinely changes the fetch correctly gets its own; in-flight dedup avoids a double-click or two tabs each triggering a separate live call.                                                                                                                                                                          |
| Provider-response cache TTL                 | 45 minutes                                                                                                                                                                                                                                                                                                                         | Midpoint of the "~30-60 minute" target: long enough that repeated searches in one sitting don't re-hit Adzuna, short enough that newly posted roles show up again within the same day.                                                                                                                                                                                                                                                                                                                                                                                            |
| Geocode + provider fetch concurrency        | Run with `Promise.all`, not sequentially                                                                                                                                                                                                                                                                                           | The two calls are independent (one depends on neither's result) — running them concurrently pays the max of the two round-trips instead of their sum.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Title matcher implementation                | One small curated alias cluster (software engineer/developer/SWE/...) plus a short negative list; substring fallback for anything outside a curated cluster                                                                                                                                                                        | Matches §5's deterministic design as specified; kept intentionally small rather than pre-curating every discipline — real usage will surface which other clusters are worth adding.                                                                                                                                                                                                                                                                                                                                                                                               |
| Title matcher qualifier-word disambiguation | A small qualifier-word set (`cnc`/`cmm`/`plc`/`machinist`) excludes a job when it appears anywhere alongside the bare `programmer` alias, unless the filter names the same qualifier — a second mechanism alongside the negative list, not a replacement for it                                                                    | The negative list only catches an exact adjacent phrase; the real false positive observed ("Senior CNC Machinist / Programmer") has another word between the qualifier and "programmer", so phrase-containment alone couldn't catch it. Kept as two mechanisms (§5 documents the decision criteria for which one a future addition should use) rather than forcing one shape to cover both cases.                                                                                                                                                                                 |
| Office qualification scope                  | Evaluated over all of a company's jobs in the result set, not just title-matching ones — but a company is still excluded if its `matchedJobs` ends up empty                                                                                                                                                                        | Office existence is a location fact independent of which specific posting states it (§3.1), but a row with zero matched jobs has nothing to show for the query (§1) — both a qualifying office and at least one matched job are required.                                                                                                                                                                                                                                                                                                                                         |
| Careers-page URL                            | First matched job's own apply URL, used as a stand-in                                                                                                                                                                                                                                                                              | Adzuna has no canonical careers-page field; a real lookup (deriving a domain and guessing a path) is out of scope for v1 — a known, flagged-in-code simplification, not a permanent answer.                                                                                                                                                                                                                                                                                                                                                                                       |
| Defense/DoD/military exclusion              | Entirely local (company denylist + text keyword heuristic), optional, default off; `what_exclude` investigated but not wired in                                                                                                                                                                                                    | Confirmed no employer-exclude param and no defense category exist on Adzuna's side; `what_exclude` alone would miss defense-adjacent companies that don't name it in the text, and its multi-term semantics weren't verified. Our own code has to be authoritative here, not Adzuna.                                                                                                                                                                                                                                                                                              |
| Client-side results persistence             | `localStorage`, single most-recent-search slot (query + companies + page + hasMore + fetchedAt); written on every successful search/load-more, left untouched on a failed fetch; no TTL — staleness shown via a displayed timestamp only                                                                                           | Cookies' ~4KB budget and per-request round-trip don't fit a payload of companies+jobs that's never sent to the server. Single-slot matches "the most recent set of results," not a search history. Leaving a failed fetch's write untouched mirrors "load more"'s existing never-clear-what's-on-screen rule, extended to persistence; no TTL because the displayed timestamp already tells the user how stale it is.                                                                                                                                                             |

## 12. Open items to confirm before/at scaffold time

- Map library choice (Leaflet vs MapLibre vs other) — no strong constraint yet, deferred to
  scaffold time.
- Whether to pursue full ATS coverage of Tech San Diego's 402-company directory (would need a
  small headless-browser script, since the directory itself is a JS-rendered Salesforce widget) —
  optional follow-up, not required for v1.
