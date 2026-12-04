/**
 * The frame loop. This is the ONLY place that reads real time; everything else gets time from
 * the simulation clock (see core/clock.ts). A unit test checks that rule.
 */
export function startLoop(frame: (realDt: number) => void): () => void {
  let last = performance.now();
  let id = 0;
  const tick = (now: number) => {
    const dt = (now - last) / 1000;
    last = now;
    frame(dt);
    id = requestAnimationFrame(tick);
  };
  id = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(id);
}

/**
 * Real milliseconds, for measuring what the page spends (the step budget and the timing
 * overlay). Page side only (`src/game/`): a unit test keeps it out of the simulation.
 */
export function realMs(): number {
  return performance.now();
}
