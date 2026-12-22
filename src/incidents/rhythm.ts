/**
 * The rhythm of simulation LOD (phase 4 of docs/plans/archive/PERFORMANCE-LOG.md): when an agent on a level acts,
 * and how much time it then covers. Pure: no world, only the step counter and the clock's time.
 *
 * - An agent with period p acts in step N when (N + phase) mod p = 0, N = `world.clock.frame` and
 *   the phase a fixed whole number of its own (its index or id), which spreads the agents over the
 *   period. One counter for everyone: no module keeps its own.
 * - Periods are powers of two, so an agent due on a coarse period is also due on every finer one:
 *   changing level never skips more turns than the coarser period does.
 * - *Owed time*: a turn covers the simulation time since the agent's last turn (`clock.time −
 *   last`), not `p × dt`, so a change of time scale in between counts right. An agent that also acted
 *   in the step before gets `dt` itself, so full rate stays bit for bit what it was (in floating point
 *   `(t + dt) − t` is not always `dt`).
 */

/** When an agent last acted: the step (`clock.frame`) and the simulation time then. */
export interface Turn {
  turnFrame: number;
  turnTime: number;
}

/** A turn for an agent that has not acted yet: as if it acted in step 0, at time 0. */
export const firstTurn = (): Turn => ({ turnFrame: 0, turnTime: 0 });

/** Whether an agent with this phase and period acts in step `frame`. */
export function due(frame: number, phase: number, period: number): boolean {
  return period <= 1 || (frame + phase) % period === 0;
}

/**
 * The time a turn in step `frame` (clock at `time`, step `dt`) covers, and the turn recorded: `dt`
 * when the agent also acted in the step before, else the time since its last turn.
 */
export function take(turn: Turn, frame: number, time: number, dt: number): number {
  const owed = turn.turnFrame === frame - 1 ? dt : time - turn.turnTime;
  turn.turnFrame = frame;
  turn.turnTime = time;
  return owed;
}

/** Whether `n` is a whole power of two (1, 2, 4, 8, …). */
export const isPeriod = (n: number): boolean => Number.isInteger(n) && n >= 1 && (n & (n - 1)) === 0;

/** Checks a list of periods per level: one per level, powers of two, never finer further out. */
export function checkPeriods(periods: readonly number[], levels: number, path: string): void {
  const ok = periods.length === levels && periods.every(isPeriod) && periods.every((p, i) => i === 0 || p >= periods[i - 1]);
  if (!ok) throw new Error(`Invalid city file:\n- ${path}: expected ${levels} powers of two (1, 2, 4, 8, …), each at least the one before`);
}

/** Levels of simulation LOD: 0 full, 1 edge, 2 far (`IncidentRegistry.level`). */
export const LEVELS = 3;
