import type { Rng } from '../core/rng';

/** Sample a low, upward-facing patch on the actual remaining ruin mesh. */
export function ruinFirePosition(vertices: Float32Array, top: number, up: number, rng: Rng) {
  let selected: { x: number; y: number; z: number } | null = null;
  let found = 0;
  for (let i = 0; i < vertices.length; i += 9) {
    const ax = vertices[i + 3] - vertices[i];
    const ay = vertices[i + 4] - vertices[i + 1];
    const az = vertices[i + 5] - vertices[i + 2];
    const bx = vertices[i + 6] - vertices[i];
    const by = vertices[i + 7] - vertices[i + 1];
    const bz = vertices[i + 8] - vertices[i + 2];
    const y = (vertices[i + 1] + vertices[i + 4] + vertices[i + 7]) / 3;
    if (y > top) continue;
    const ny = az * bx - ax * bz;
    if (ny <= 0 || ny < Math.hypot(ay * bz - az * by, ny, ax * by - ay * bx) * up) continue;
    if (rng.int(1, ++found) === 1) selected = {
      x: (vertices[i] + vertices[i + 3] + vertices[i + 6]) / 3, y,
      z: (vertices[i + 2] + vertices[i + 5] + vertices[i + 8]) / 3,
    };
  }
  return selected;
}
