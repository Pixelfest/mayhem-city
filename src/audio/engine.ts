/**
 * The page's end of the audio: an AudioContext with the synthesiser running in an AudioWorklet
 * (`worklet.ts`, on the audio thread). Browsers only allow sound after the person did something,
 * so it starts on the first click or key (`unlock`). Without Web Audio (or an AudioWorklet) it
 * stays silent and costs nothing.
 */
import workletUrl from './worklet.ts?worker&url';
import type { MixMessage } from './synth';

export class SoundEngine {
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private starting = false;
  /** Asked for before the worklet was there; sent once it is (the beds and settings only). */
  private waiting: MixMessage | null = null;
  failed = false;

  /** Is it playing (unlocked, loaded and not suspended)? */
  get running(): boolean {
    return !!this.node && this.context?.state === 'running';
  }

  /** Start (or resume) the audio. Call from a click or key press. */
  unlock(): void {
    if (this.failed) return;
    if (this.context) {
      if (this.context.state === 'suspended') void this.context.resume().catch(() => {});
      return;
    }
    if (this.starting || typeof AudioContext === 'undefined') return;
    this.starting = true;
    let context: AudioContext;
    try {
      context = new AudioContext({ latencyHint: 'interactive' });
    } catch {
      this.failed = true;
      return;
    }
    this.context = context;
    if (!context.audioWorklet) {
      this.failed = true;
      return;
    }
    context.audioWorklet
      .addModule(workletUrl)
      .then(() => {
        const node = new AudioWorkletNode(context, 'mayhem-synth', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
        node.connect(context.destination);
        this.node = node;
        if (this.waiting) node.port.postMessage(this.waiting);
        this.waiting = null;
      })
      .catch((err: unknown) => {
        this.failed = true;
        console.warn('Sound is off: the audio worklet did not load.', err);
      });
  }

  /** Pause or go on (muting, a hidden tab): a suspended context costs no work at all. */
  setSuspended(suspended: boolean): void {
    const c = this.context;
    if (!c) return;
    if (suspended && c.state === 'running') void c.suspend().catch(() => {});
    if (!suspended && c.state === 'suspended') void c.resume().catch(() => {});
  }

  /** One message a frame to the audio thread. */
  send(m: MixMessage): void {
    if (this.node) this.node.port.postMessage(m);
    else if (this.context) this.waiting = { master: m.master, maxVoices: m.maxVoices };
  }
}
