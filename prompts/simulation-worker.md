# Move Mayhem City's simulation to worker threads

Read `AGENTS.md`, `CONTEXT.md`, `docs/people.md`, `docs/walkers.md` and `docs/cars.md` first. Follow
their rules: the clock rule, seeded variation, modules, detail budgets, scenarios + e2e tests,
keeping docs current, and testing as `AGENTS.md` says.

## Goal
Keep the main thread for what needs to respond at once or touch three.js:
- input, camera, HUD;
- you and your guns;
- Rapier queries;
- applying events;
- drawing.

Move the town's life (walkers, traffic, standing people) to workers. That way a city of 400 lots with
10 people per lot, or a crowd of 4000, uses several cores instead of one.

## Why (measured, RTX 3070 laptop, medium, 400 lots × 10 people ≈ 4000 walkers)
Each simulation step costs on the main thread:
- walkers (`pedestriansModule.update`: `avoid`, `lead`, `fillHash`, `spot`, `drop`, `bodies`): 11.5 ms
- Rapier step: 2.5–3.4 ms
- cars (`traffic.decide`): 2.1 ms

Each drawn frame adds about 4–5 ms (drawing about 3–4 ms, people instances about 1.4 ms).

CPU use shows about 10% because all of this is one thread. (A separate change limits how many steps
the clock catches up per frame, and adds a `?perf=1` overlay with ms per module. Build on that and
use the overlay for numbers.)

## Facts to design around
- **Rapier is mostly a collision database here, not a physics engine:**
  - ray casts: bullets, rockets, blasts, line of sight in `casualties.ts`, placing things;
  - a character controller for you, and for people who stagger or fall;
  - cars as moving (kinematic) bodies, moved by `traffic.ts`;
  - about 4000 fixed capsules for people, mainly so that rays hit them.

  Walkers avoid each other with our own grid. Debris flies worked-out arcs without Rapier.
- **Traffic and people meet in two places only:**
  - traffic gets where people stand (`carsModule.ts`, the `people` list for `traffic.step`);
  - a walker asks `mayCross` before stepping onto a crossing.
- **People's models are drawn by `people/batches.ts`, never by the scene.** Positions, capsules,
  walk phase and snapshots must never depend on the camera. A person that is not drawn must still
  feel every blast and bullet, and must be drawn correctly as soon as it is seen.
- **Results must stay repeatable.** The same seed, steps and input must give the same
  `mc.snapshot()` whatever the number of cores or which thread finishes first.

## Suggested design (check it against the code, then propose your own if it is better)
1. **People out of Rapier first** (useful on its own):
   - hit-test bullets and blasts against people with our own grid (a ray against each capsule);
   - Rapier bodies only for people near you (walkers already use `bodyRange`) and for people who are
     falling.
   - Measure the Rapier step before and after.
2. **Shared state:**
   - walkers, standing people and cars live in typed arrays in a `SharedArrayBuffer`, double
     buffered per step: workers write step N+1 while the main thread reads step N;
   - set the COOP/COEP headers in `vite.config.ts` (dev and preview) and document them for hosting.
     Everything loads from our own domain, so that is fine.
3. **A town worker** runs walkers and traffic together, so their contact (crossings, people in the
   lane) needs no hand-over:
   - **events in:** a queue applied at the start of a step, in a fixed order: a blast at a point, a
     person hit or frightened, you moving, a building or tree that changed the way;
   - **results out:** a queue as well: who started running or fell, a car that stopped, and so on.
4. **Later, several workers**, each taking a fixed area of the town (never "however many cores
   there are"). Each area has its own seeded random numbers. Areas see their neighbours' edges from
   the previous step, and results are merged in a fixed order.
5. **Cheaper simulation far from you** (not from the camera, so it stays repeatable): skip stepping
   aside from each other beyond a distance set in settings. Everyone keeps a position, so events
   still reach them.
6. **The main thread copies positions and poses into the drawing batches** once per drawn frame.
   Animating people on the GPU is a separate task (WebGPU); don't do it here, but don't make it
   harder.

## Constraints
- **The clock rule holds in workers too:**
  - workers advance only when the main thread tells them to step, with `dt`;
  - no real time and no `Math.random`;
  - `tests/unit/rules.test.ts` must keep covering the worker code.
- **Pausing, slow motion, `mc.step(n)` and `mc.wait()` keep working.** Tests run paused and step;
  stepping must wait for the workers so a snapshot is exact.
- **Building break-up already runs in a worker** (`buildings/fracturer.ts`, `fractureWorker.ts`).
  Reuse its setup.
- **`window.mc` and `mc.snapshot()` keep their shape**, so existing e2e tests pass unchanged, or with
  as few changes as possible (say which).

## Way of working
1. Plan first and show me the plan:
   - the order of steps (people out of Rapier → shared state → one worker → several);
   - what stays on the main thread and why;
   - how events go between threads;
   - how repeatability is kept and tested;
   - the risks.
2. Then build it on a branch, one step at a time, keeping the game playable and the tests that `AGENTS.md` asks for
   green after each step.
3. After each step, report the main-thread frame time and the CPU and GPU use for:
   - `?scenario=town-buildings&people=10&lots=400`
   - `?scenario=town-crowd`

   each both idle and during explosions.
4. Add a unit or e2e test showing the same seed gives the same snapshot with 1 worker and with
   several.
5. At the end, tell me exactly what to open and what I should see.
