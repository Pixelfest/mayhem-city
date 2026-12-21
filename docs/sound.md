# Sound

Every sound is synthesised while the game runs: noise, a few oscillators, filters and envelopes.
There are no recordings and no music. Sounds are abstract, not lifelike: a shot is a crack and a
thump, a scream is a buzz through three formant filters, and glass is a burst of noise followed by
many little pings.

## How it fits together

```
modules ──world.sound.emit(sound, x, y, z, size)──▶ SoundCues (core/sound.ts)
                                                       │ drained each frame
game/soundscape.ts ── places each cue around the camera (audio/space.ts)
                   ── works out the beds from the world: groups talking, footsteps, engines, fire, wind, rockets
                   ── one MixMessage a frame ──▶ AudioWorklet (audio/worklet.ts, the audio thread)
                                                       │
                                     Mixer + recipes (audio/synth.ts) ──▶ both ears
```

- **Cues are simulation data.** When something happens, a module calls
  `world.sound.emit('glass', x, y, z, size)`. A cue changes nothing in the world and never touches
  the seeded random numbers, so a run with sound is the same as one without. Cues are counted
  (`mc.snapshot().sound`), which is how tests check them. Some limits keep a nuke from flooding the
  mixer: at most 24 cues of one sound are queued per step (all are still counted), and at most 512
  wait in all, the oldest going first, since tests never drain them.
- **The soundscape is page side.** It reads module state (people, cars, fires, rockets, the nuke's
  countdown) but changes none of it. Like the cameras it runs on real time. Its own variation, such
  as which fleeing person screams next, comes from its own random numbers.
- **The audio thread does the work.** The AudioWorklet makes every sample. The main thread only
  places sounds and posts one message a frame. In a town of 4000 people and 200 cars that costs
  about 0.02 ms a frame, plus a 0.4 ms scan of the people around you every 0.1 s. On the audio thread the worst
  case is every voice playing a heavy sound (glass, explosions, screams) with all the beds going.
  At 40 voices (medium) that takes about 0.7 ms of each 2.7 ms block. To stay cheap, filters work
  out their coefficient only when the frequency changes, sines and envelopes use fast
  approximations (`fsin`, `fexp`), the pings of glass and metal are rotating phasors, and at most
  `perFrame` cues of one sound start in a frame (the loudest).

## Placing a sound (`audio/space.ts`)

The listener is the camera: its position, its right and its forward. The look round the listener
asks the `people` layer of the spatial index for the people within the farthest distance it counts,
instead of going through everyone (see [Finding what is near](explosions.md#finding-what-is-near)).

- **Loudness** is full within `reference` m. Beyond that it falls as (reference ÷ distance) ^
  `falloff`. With a falloff of 1.6 it drops faster than in open air, since the streets, the walls and
  the town's own noise swallow a sound: someone talking 40 m off is barely there. A few sounds
  carry further (`carries`): an explosion has a reference of 40 m, the
  nuke 600 m.
- **Stereo** is equal-power panning by how far to the right the sound is. Close by, a sound
  surrounds you instead of coming from one side.
- **Air and your head:** a lowpass falls with distance (`airDistance`), and behind you it drops to
  `behind` of that.
- **Echo:** far sounds send more to the street's echo, a small Freeverb on the master bus.
- **Speed of sound:** a sound starts `distance ÷ 343` s late, so you see a far blast before you
  hear it.
- **From the top view** the camera is high above the street, so all of it is soft and far away, and
  the wind grows louder the higher you are (`wind.top`).

## Beds

Beds are sounds that keep going. The page tells the mixer which beds should sound now. A bed
glides to its new loudness and position, and fades out when it is no longer asked for.

| Bed | From |
|---|---|
| `talk` | People standing or walking within `talk.together` m of each other are a group, and a group of two or more talks; someone alone is silent. Only the nearest `talk.groups` groups within `talk.radius` m are heard, each from its middle. One person speaks at a time: a phrase of a few syllables, a short pause, sometimes another answers, now and then a long silence (they talk about a third of the time). A voice is a soft buzz through two formants gliding from vowel to vowel, muffled, so no words come through. |
| `steps` | Walkers within `steps.radius` m: random footstep taps, more with more walkers. Each walker is too quiet to pick out, so their energy is summed per ear. |
| `engine` | The nearest `traffic.engines` moving cars, each its own bed that follows the car. The pitch rises with speed; tyre noise is added on top. |
| `fire` | The nearest `fire.things` burning trees and cars: a roar with crackles. |
| `wind` | Always on, louder high up. |
| `rocket` | Each rocket in flight: a hiss and a roar. |

People who are running away also scream now and then (`panic.perSecond`). A scream is a one-shot
the soundscape starts, not a bed.

## The sounds and where they come from

| Sound | Emitted by |
|---|---|
| `pistol`, `rifle` | `GunModule.shoot`, at the muzzle |
| `dryFire`, `reload` | `GunModule`: the trigger pulled during a reload; a reload (by hand, or after the last round; `size` is its length) |
| `launch` | `LauncherModule.shoot` |
| `hitHard`, `hitMetal`, `hitWood`, `hitFlesh` | `GunModule.impact`: what the resolver says (`Impact.sound`), people → flesh, else hard. Glass makes its own sound. |
| `step`, `land` | `PlayerModule`: each foot down while walking; coming down faster than `cues.landSpeed` |
| `scream`, `screamChild` | `Casualties.begin('flee')`: every child, and the share `cues.grownUpsScream` of grown-ups (picked by id) |
| `pain`, `death`, `bodyFall` | `Casualties`: flinching or falling; dying (not from a head shot); the end of a death fall |
| `splat`, `limb` | `GoreModule.burst` (size from the burst), a body blown away; a severed limb landing |
| `glass`, `tinkle` | `BuildingsModule.breakPane` and car windows (size from the pane's area); one landing shard in `cues.shardsPerTinkle` |
| `explosion` | `BlastModule.explode` (rockets, cars blowing up) |
| `ignite` | A car or a plant catching fire |
| `rubble`, `collapse` | Building debris landing (`collapse` when a piece is at least `cues.collapseSize` m); a section of a building giving way |
| `treeBreak` | A tree felled by a blast or a nuke |
| `horn` | A driver standing still longer than `CAR_SETTINGS.honk.after` s, then every `every` s; only `share` of drivers honk (picked by id) |
| `crash`, `carAlarm` | A car blowing up or running someone down; a parked car shot at (once) |
| `nuke` | `NukeModule.goOff` (size is the yield in kt) |
| `switch` | Changing weapons (the page emits it) |

## Mixer, voices and limits

- A one-shot is a `Recipe` with a set life. The mixer plays at most `DETAIL.maxVoices` at once
  (24 on low, 40 on medium, 48 on high, 56 on ultra). When a new sound comes in and all voices are in use, the
  quietest one-shot gives way, unless the new sound is quieter still. Beds don't count against
  this limit and are never cut.
- A soft limiter on the master output keeps a nuke on top of everything from clipping harshly.
- **Slow motion** plays new sounds slower and lower: the rate is the time scale ^ 0.5, kept
  within 0.35 to 1.6.
- **Paused**, every bed but the wind fades out. One-shots already playing finish.
- **A hidden tab** or **M** (muted) suspends the AudioContext, which then costs nothing.
  `?sound=0` starts muted.
- Browsers allow sound only after you did something, so the first click or key press starts the
  AudioContext.

## Numbers

How the world carries sound is in `SOUND_SETTINGS` (`audio/settings.ts`): loudness per sound,
distances, cutoffs, echo, talk, footsteps, traffic, fire, wind and the thresholds above. A city file can
change them with `settings.sound`, except `cues`: the modules that emit cues read those defaults
directly. What each sound *is* (frequencies, envelopes) is in the
recipes in `audio/synth.ts`, much as a model file holds a model's measurements.

## Testing

- `tests/unit/sound.test.ts` covers the cue limits, the placing maths, every recipe and bed (they
  run, they are not silent, they end) and the mixer (stereo, delay, voice limit).
- `tests/e2e/sound.spec.ts` checks that the worklet loads in the browser after a key press and
  that M mutes. It then makes things happen in the `sounds` scenario, checks the cue counts, and
  runs it all again to show the counts are the same.
- **To listen:** open `?scenario=sounds`, click once, and follow the description in the scenario.

The police siren is a spatial bed keyed by vehicle ID. It follows the vehicle during dispatch
and stops when paused, switched off or the vehicle is lost.
