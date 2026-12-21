import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * One speed measurement at a time on this machine, from any checkout: two at once share the CPU
 * and both measure wrong. A lock in the temp folder names the run holding it; a lock whose process
 * is gone is taken over. Browser tests (`npm run test:e2e`) take no lock, but they disturb a
 * measurement too: run perf only while nothing else is busy.
 */
const LOCK = join(tmpdir(), 'mayhem-city-perf.lock');

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export default function globalSetup(): () => void {
  if (existsSync(LOCK)) {
    const held = JSON.parse(readFileSync(LOCK, 'utf8')) as { pid: number; folder: string; since: string };
    if (held.pid !== process.pid && alive(held.pid))
      throw new Error(`Another speed measurement is running (pid ${held.pid} in ${held.folder}, since ${held.since}). Wait until it is done; its lock is ${LOCK}.`);
  }
  writeFileSync(LOCK, JSON.stringify({ pid: process.pid, folder: process.cwd(), since: new Date().toISOString() }));
  return () => rmSync(LOCK, { force: true });
}
