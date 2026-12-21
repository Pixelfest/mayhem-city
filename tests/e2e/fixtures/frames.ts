import type { Page } from '@playwright/test';

/**
 * Wait until the page has drawn `n` frames. For what the frame loop does in real time even while
 * paused (looking around, input, sound): a count of frames holds on a busy machine, where a fixed
 * number of milliseconds may pass before the loop has run at all. Game time: `mc.wait`/`mc.step`.
 */
export function frames(page: Page, n = 10): Promise<void> {
  return page.evaluate(
    (count) =>
      new Promise<void>((done) => {
        let seen = 0;
        const next = () => (++seen >= count ? done() : requestAnimationFrame(next));
        requestAnimationFrame(next);
      }),
    n,
  );
}
