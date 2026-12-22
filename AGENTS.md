# Mayhem City: instructions for agents

A low-poly city sandbox where everything can be destroyed: TypeScript, three.js, Rapier (physics),
Vite. It started inside [savings-city-after-dark](https://github.com/Pixelfest/savings-city-after-dark)
and will take over the features of those userscripts, built into the game itself.

**Before changing anything, read `CONTEXT.md`.** It has the goals that shape every change (low-poly,
everything destructible, smooth at 4000 people, one simulation clock, seeded variation, real-world
scale), the code layout, and the rules every change follows (the clock rule, modules, …).
Its layout table names the page in `docs/` to read for the part you are changing.
`README.md` has how to run it, the URL options, scenarios and controls.

## Commands

```bash
npm install
npx playwright install chromium   # once, for the browser tests
npm run dev                        # http://localhost:5173, scenario picker at /scenarios.html
npx playwright test golden <spec>  # the golden run plus the browser tests of what you changed
npm run perf                       # speed measurements, see docs/plans/PERFORMANCE.md
```

## Testing

Testing locally is **light**; GitHub Actions runs the full suite on every push to `main` and every pull
request (`.github/workflows/test.yml`).

- **Browser tests: once per piece of work, by name.** Run `golden` when the simulation can have changed,
  plus the one or few specs that cover the change (`tests/e2e/`). After a failure, rerun only that test.
- **Unit tests: leave them to the commit hook** (typecheck + vitest; skipped when only documentation
  changed). While building, run at most the one test file you are working on.
- **Documentation and comments need no tests. Measure** (`npm run perf`) only when speed is
  the point of the change.
- **The full suite locally** (`npm run test:all`, ~11 min) only when the user asks for it.
- Tests, measurements and commits wait for each other through one lock (`scripts/machine-lock.mjs`), so
  a run that says it is waiting is fine: let it wait.
- Every new spec goes into one group in `tests/e2e/groups.json`. Screenshots go to `test-results/`.

### How to test

Use the scenarios (`?scenario=…`, see `src/scenarios/`) and the `window.mc` test API
(`src/api/testApi.ts`): seeded and on the simulation clock, so the same steps give the same result. Wait
in game time. Need a new setup? Add a scenario rather than a one-off harness. Leave looks and feel to
the user: ask them to try it in their browser, saying exactly what to do and what they should see.

## Privacy rules (treat this repository as public)

Nothing in this repository may point to a real person or organisation, or contain data that could
be personal information. This applies to every file, commit message, pull request, issue and comment.

- **Made-up data only.** City files, names, figures and descriptions in `public/cities/` and in
  tests are invented. No names of real people, teams, companies or customers; no e-mail addresses,
  phone numbers, user ids or real figures.
- **No private addresses.** Only public hosts (libraries, docs, GitHub, `localhost`) and
  placeholders such as `example.com`. Never a host of the real Savings City app or its owner.
- If something private was given to you (in a prompt, an uploaded file, a log or a screenshot), use
  it only to do the work; don't copy it into the repo, a commit message or a PR. If you find private
  data already committed, stop and tell the user (it has to be removed from history too).

## Conventions

- Code and comments in English.
- Keep `CONTEXT.md` (layout, rules), the pages in `docs/` (how each feature works) and `README.md`
  (scenarios, controls, URL options) current with every change.
