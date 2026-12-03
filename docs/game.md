# Looking around, sun and shadows

## Looking around

First person: one press of the left button captures the mouse (pointer lock), the mouse then looks
around, and Esc releases it. The capture is requested on `pointerdown`, not `click`, so a mouse that
moves while clicking still captures. Where the browser refuses (the built-in pane of the desktop app
does, and some embedded views), dragging with a button held looks around instead, and the hint says
the capture was refused. Browsers also refuse for about a second after Esc, so a very quick second
click can need repeating.

**From the top view:** a double-click goes to that spot in first person (`Game.enterAt`,
`mc.enterAt`), looking the way the top view did. A double-click on a building (wall or roof) puts
you outside its front door, facing the street (`entrance` in `buildings/plan.ts`).
`player.freeSpot` keeps you out of people and things, and `teleport` puts your feet on the ground
there, kerb height included.

## Sun and shadows

One directional light with one shadow map (`game/shadows.ts`), over a square of
`DETAIL.shadowRange` (half side: 80 m medium, 140 m high, 220 m ultra; maps of 2048 / 4096 / 4096).

- In first person the square lies ahead of you (`AHEAD` of its half side), in the top view
  around what you look at.
- It moves in whole texels, so shadows do not crawl or shimmer as you walk; `normalBias` follows
  the texel size.
- Shadows fade out towards its edge (`SHADOW_FADE`) by a patch of three.js'
  `lights_fragment_begin` chunk, so nothing pops in at a line. A unit test fails if a three.js
  update moves the patched line.
- The sun stands far enough away (`HEADROOM`) that the tallest tower is inside the shadow camera.
- Not done: cascades (sharper shadows close by and some far away). Three's CSM add-on overwrites
  every material's `onBeforeCompile`, which the crowd's swing shader also uses.
- `Renderer.render(camera, focus, overlay, ahead)` places the sun every frame.
