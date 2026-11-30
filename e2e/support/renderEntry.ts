// Browser-side harness for e2e/piano-render.spec.ts: renders the real Synth (and the real samples) in an
// OfflineAudioContext, so loudness and the limiter are measured on actual audio, not modelled.
import { Sampler } from '../../src/audio/sampler';
import { midiToFreq } from '../../src/audio/sequence';
import { Synth } from '../../src/audio/synth';

export interface Hit {
  kind: 'melody' | 'chord' | 'bass';
  midi: number;
  at: number;
  dur: number;
  vol: number;
}
export interface RenderOptions {
  piano: boolean;
  limiter: boolean;
  /** With a sampler present, skip loading it: the Synth plays its fallback voice (at the level it uses beside the piano). */
  load?: boolean;
  seconds: number;
  hits: Hit[];
  /** Return the samples too (for exporting a clip). */
  samples?: boolean;
}
export interface RenderResult {
  peak: number;
  /** RMS (linear) of the first 0.5 s after the first hit. */
  rms05: number;
  /** Same RMS after a 250 Hz two-stage high-pass: a stand-in for a small (iPad) speaker. */
  rms05Small: number;
  pianoUsed: boolean;
  samples?: number[];
}

const RATE = 44100;

async function render(o: RenderOptions): Promise<RenderResult> {
  const ctx = new OfflineAudioContext(1, Math.ceil(o.seconds * RATE), RATE);
  const sampler = o.piano ? new Sampler({ baseUrl: new URL('/audio/piano/', location.href).href }) : null;
  const synth = new Synth({
    createContext: () => ctx as unknown as AudioContext,
    keepAlive: { start() {}, stop() {}, touch() {} } as never,
    sampler,
    limiter: o.limiter,
  });
  synth.unlock();
  if (sampler && o.load !== false) await sampler.load(ctx as unknown as AudioContext);
  const priv = synth as unknown as {
    voiceAt(f: number, t: number, d: number, v: number, k: string, piano: boolean): unknown;
    pianoFor(m: number[]): boolean;
  };
  const piano = priv.pianoFor(o.hits.map((h) => h.midi));
  for (const h of o.hits) priv.voiceAt(midiToFreq(h.midi), h.at, h.dur, h.vol, h.kind, piano);
  const buf = await ctx.startRendering();
  const data = buf.getChannelData(0);
  let peak = 0;
  for (const x of data) peak = Math.max(peak, Math.abs(x));
  const start = Math.floor(Math.min(...o.hits.map((h) => h.at)) * RATE);
  let sum = 0;
  const n = Math.floor(0.5 * RATE);
  for (let i = start; i < start + n; i++) sum += data[i]! ** 2;
  // Small speaker: play the render through two high-pass filters at 250 Hz.
  const small = new OfflineAudioContext(1, buf.length, RATE);
  const srcNode = small.createBufferSource();
  srcNode.buffer = buf;
  const hp1 = small.createBiquadFilter();
  const hp2 = small.createBiquadFilter();
  for (const f of [hp1, hp2]) {
    f.type = 'highpass';
    f.frequency.value = 250;
  }
  srcNode.connect(hp1).connect(hp2).connect(small.destination);
  srcNode.start();
  const sd = (await small.startRendering()).getChannelData(0);
  let ss = 0;
  for (let i = start; i < start + n; i++) ss += sd[i]! ** 2;
  return { peak, rms05: Math.sqrt(sum / n), rms05Small: Math.sqrt(ss / n), pianoUsed: piano, samples: o.samples ? Array.from(data) : undefined };
}

(window as unknown as { renderPiano: typeof render }).renderPiano = render;
