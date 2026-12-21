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
npm run test:changed               # typecheck + unit and browser tests for what changed since main
npm run test:all                   # everything: typecheck + vitest + all browser tests (~11 min)
npx playwright test --project=vehicles   # one browser test group (tests/e2e/groups.json)
npm run perf                       # speed measurements, see docs/plans/PERFORMANCE.md
```

**Keep testing light.** While working, run the unit tests (`npx vitest run`), `npx playwright test
golden`, and only the browser test group(s) of the area you changed (`npx playwright test
--project=<group>`, see `tests/e2e/groups.json`). `npm run test:changed` runs every group as soon as
`src/core/` or another shared path changes, so it is not the loop to repeat. Run `npm run test:all`
(~11 min) once, at the end of a piece of work that will be merged, not per small step. Never run
browser tests or measurements while another session does: they share the machine, and the commit
hook's unit tests time out on a loaded machine. A commit runs typecheck and unit tests itself
(`.githooks/pre-commit`). Every new spec in `tests/e2e/`
goes into one group in `tests/e2e/groups.json`. Browser tests start their own dev server (each
checkout on its own port), and their screenshots go to `test-results/` (git-ignored).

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

## Testing

Test with the scenarios (`?scenario=…`, see `src/scenarios/`) and the `window.mc` test API
(`src/api/testApi.ts`): they are seeded and run on the simulation clock, so the same steps give the
same result. Wait in game time, not wall-clock time. Need a new setup? Add a scenario rather than a
one-off harness. Keep it to a few runs; don't fine-tune looks or feel through endless screenshot
rounds. Then ask the user to try it in their browser, saying exactly what to do and what they should
see.

## Conventions

- Code and comments in English.
- Keep `CONTEXT.md` (layout, rules), the pages in `docs/` (how each feature works) and `README.md`
  (scenarios, controls, URL options) current with every change.
