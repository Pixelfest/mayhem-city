#!/usr/bin/env node
/**
 * One heavy run at a time on this machine, from any checkout: browser tests, speed measurements and the
 * commit hook's unit tests share the CPU, so two at once time out or measure wrong. Whoever comes second
 * waits for its turn. The lock is a file in the temp folder that names the run holding it; a lock whose
 * process is gone is taken over. GitHub Actions (`CI`) has a machine per job and takes no lock.
 *
 * As Playwright's `globalSetup` (both configs), or round a command: `node scripts/machine-lock.mjs "<command>"`.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const LOCK = process.env.MAYHEM_LOCK ?? join(tmpdir(), 'mayhem-city.lock');
/** Longer than any run takes (the full suite is ~11 min). */
const MAX_WAIT_MINUTES = 30;

function holder() {
  try {
    return JSON.parse(readFileSync(LOCK, 'utf8'));
  } catch (err) {
    // Gone just now, or its owner is still writing it.
    return err.code === 'ENOENT' ? null : { pid: 0 };
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/** Waits for the lock, takes it, and returns how to give it back. */
export default async function takeLock() {
  if (process.env.CI) return () => {};
  const until = Date.now() + MAX_WAIT_MINUTES * 60_000;
  let told = false;
  let unreadable = 0;
  for (;;) {
    try {
      writeFileSync(LOCK, JSON.stringify({ pid: process.pid, folder: process.cwd(), since: new Date().toISOString() }), { flag: 'wx' });
      return () => rmSync(LOCK, { force: true });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    const held = holder();
    if (!held) continue;
    unreadable = held.pid ? 0 : unreadable + 1;
    if ((held.pid && !alive(held.pid)) || unreadable > 5) {
      rmSync(LOCK, { force: true });
      continue;
    }
    if (Date.now() > until) throw new Error(`Still busy after ${MAX_WAIT_MINUTES} min: pid ${held.pid} in ${held.folder}, since ${held.since}. Its lock is ${LOCK}.`);
    if (!told && held.pid) console.log(`Waiting for another test run or measurement (pid ${held.pid} in ${held.folder}, since ${held.since})…`);
    told ||= !!held.pid;
    await sleep(1000);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const release = await takeLock();
  let status = 1;
  try {
    status = spawnSync(process.argv[2], { stdio: 'inherit', shell: true }).status ?? 1;
  } finally {
    release();
  }
  process.exit(status);
}
