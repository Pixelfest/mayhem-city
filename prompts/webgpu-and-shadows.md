# Switch Mayhem City to WebGPU, with proper shadows

Read `AGENTS.md`, `CONTEXT.md` and `docs/game.md` first; follow their rules (clock rule, settings,
detail budgets, scenarios + e2e tests, keep docs current, `npm run test:all` before done).

## Goal
Move rendering from three.js `WebGLRenderer` to `WebGPURenderer` (`three/webgpu`, shaders in TSL),
and use the switch to fix shadows. Browsers without WebGPU are not supported: show a clear message
instead of falling back to WebGL. The look (low-poly, flat shading, vertex colours, palette) must not
change, except shadows, which must get much better.

## Why
Measured on an RTX 3070 laptop: the GPU sits at ~20% while the main thread is the bottleneck.
WebGPU lowers the CPU cost of each draw call, and later lets us animate people and particles on the
GPU. Shadows look poor today:
- `renderer.ts` asks for `PCFSoftShadowMap`, which this three.js version removed (it logs a warning
  and uses `PCFShadowMap`), so edges are hard and jagged.
- One shadow map over a square of `DETAIL.shadowRange` (`game/shadows.ts`): about 7–8 cm per texel,
  so it stair-steps near you and fades out beyond the square. Bias is fixed (`-0.0005`, normal bias
  ¼ texel), so thin things (people, poles, frames) get acne or lose their shadow.

## What has to move (look at each before planning)
- `src/game/renderer.ts`: renderer, sky, fog, lights, detail changes; `render()` draws a second pass
  (the gun in your hands, `game/viewModel.ts`) on top with a depth clear.
- `src/game/shadows.ts`: `patchShadowFade` patches a three.js shader chunk so shadows fade near the
  map's edge; `placeSun` snaps the shadow camera to texels and moves it ahead of you.
- `src/people/swing.ts`: patches two lines of three.js shader chunks so far people's arms and legs
  swing in the vertex shader (shadow pass too). A unit test checks those lines; replace both with TSL
  node materials and update the test.
- Every material (shared building and foliage materials, people batches with face textures, cars,
  particles, fireball, glass, debris). Prefer the node-material equivalents; keep one material per
  family.
- `gl.info` use: `mc.drawing()` in `src/api/testApi.ts` and the HUD/perf readouts.
- Anything calling `gl.readPixels`/`getContext()` (tests and perf timing). The note on timing the
  drawing in `docs/people.md` must be rewritten for WebGPU.
- `WebGPURenderer` needs `await renderer.init()` before the first render.

## Shadows
- **Cascaded shadow maps** (`CSMShadowNode`) for the sun: a sharp cascade near the camera, coarser
  ones further out. Number of cascades, map size, split distances, softness and bias per cascade come
  from `DETAIL` (`src/core/detail.ts`), with a comment per value.
- Soft, filtered edges (PCF with a radius, or whatever the node system offers that looks best
  without light leaking). Thin objects (a person, a lamp post, a window frame) must keep a clean
  shadow at all detail levels except low.
- No crawling or swimming when the camera moves (snap to texels, as `placeSun` does now) and no
  visible seams between cascades.
- **Whole town shadows** as an option, on by default on ultra: everything in the town casts shadows,
  whatever the camera. Suggested approach: a far cascade or a separate large map covering the whole
  town that is only re-rendered when something in it changes (a building breaks, a tree falls), plus
  the normal cascades for moving things near you. Measure the cost and say what it is.
- Low keeps shadows off.

## Tests and checks
- Playwright runs headless Chromium. It needs flags for WebGPU (e.g. `--enable-unsafe-webgpu`, and a
  software adapter such as SwiftShader or Vulkan in CI). Get `npm run test:all` working, and say which
  flags and why.
- Add a scenario that shows shadows clearly (people, poles, a tall building, a tree, at noon-ish sun)
  plus an e2e check that shadows are on and the cascades exist (`mc.snapshot()` or `mc.drawing()`).
- Compare frame time before and after with `npm run perf`, and on the real GPU (headed, or headless
  with `--use-angle=d3d11` / a hardware WebGPU adapter): draw calls, CPU time to submit a frame, time
  until the GPU is done. Report the numbers.
- Precompile shaders while the city loads (`compileAsync`), so the first explosion does not stall.

## Way of working
Plan first and show me the plan: the order of steps, what you will cut over at once and what can be
done step by step, and the risks (shader patches, test flags, the overlay pass). Then build it on a
branch, keeping the game playable after each step. Keep it to a few screenshot rounds, then tell me
exactly what to open and what I should see.
