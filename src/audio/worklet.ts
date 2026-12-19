/**
 * The audio thread: an AudioWorkletProcessor that runs the synthesiser (`synth.ts`). The page posts
 * one `MixMessage` a frame; everything else (making every sample, placing, echo) happens here, off
 * the main thread.
 */
import { Mixer, type MixMessage } from './synth';

// The AudioWorkletGlobalScope's names (not in TypeScript's DOM library).
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

class MayhemSynth extends AudioWorkletProcessor {
  private readonly mixer = new Mixer(sampleRate);
  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<MixMessage>) => this.mixer.take(e.data);
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (out.length >= 2) this.mixer.render(out[0], out[1]);
    else if (out.length === 1) this.mixer.render(out[0], new Float32Array(out[0].length));
    return true;
  }
}

registerProcessor('mayhem-synth', MayhemSynth);
