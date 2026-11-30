// Real piano voice: Salamander Grand Piano samples (CC-BY 3.0, see public/audio/piano/LICENSE).
// A sample every minor third; a note plays the nearest one, pitch-shifted by playbackRate (never more
// than MAX_SHIFT semitones). The Synth owns scheduling, polyphony and mute; this module only loads and
// decodes the samples (lazily, after the first gesture) and builds one note's nodes. It never throws:
// until the samples are decoded, or if they cannot load, `play` returns null and the Synth plays its
// built-in oscillators instead.

/** One entry of public/audio/piano/manifest.json. */
export interface SampleInfo {
  midi: number;
  file: string;
}

export interface SampleManifest {
  samples: SampleInfo[];
}

/** Farthest a sample may be pitch-shifted (semitones). The shipped set is at most 1.5 away. */
export const MAX_SHIFT = 2;
/** Gain applied on top of the voice volume: the samples are normalized to about -19 dBFS RMS. */
export const SAMPLE_GAIN = 2.5;
/** Attack ramp (s): the samples start at silence, this only guards against a click on a late start. */
export const ATTACK = 0.003;
/** Fade (s) when a voice is stopped early (stopAll, polyphony steal, mute): in the 30-80 ms band, click-free. */
export const STOP_FADE = 0.05;
/** Fade (s) at a note's natural end (a damper), at most half the note. */
export const NATURAL_RELEASE = 0.15;
/** Retry a failed load no sooner than this (ms), on a later gesture. */
export const RETRY_MS = 30_000;

export interface Pick {
  /** Index into the list of sample MIDI numbers. */
  index: number;
  /** playbackRate that brings that sample to the wanted pitch. */
  rate: number;
}

/** Fractional MIDI number of a frequency. */
export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

/**
 * The sample nearest to `midi` (fractional allowed) and the playbackRate to reach it, or null if none is
 * within MAX_SHIFT semitones (or the input is not a finite number). Ties go to the lower sample, which
 * is shifted up (a sample shifted up sounds brighter and shorter; shifted down it sounds duller).
 */
export function pickSample(sampleMidis: readonly number[], midi: number): Pick | null {
  if (!Number.isFinite(midi)) return null;
  let best = -1;
  let bestDist = Infinity;
  sampleMidis.forEach((m, i) => {
    const d = Math.abs(midi - m);
    if (d < bestDist - 1e-9) {
      best = i;
      bestDist = d;
    }
  });
  if (best < 0 || bestDist > MAX_SHIFT + 1e-9) return null;
  return { index: best, rate: 2 ** ((midi - sampleMidis[best]!) / 12) };
}

/** A sounding sample note, as the Synth sees it. */
export interface SampleVoice {
  /** Fade out from `at` (audio clock) and stop. Idempotent. */
  kill(at: number): void;
  /** Set by the caller; fires once when the nodes are gone (ended or killed). */
  onEnded: (() => void) | null;
}

export interface SamplerDeps {
  /** Folder URL of the samples (ends with "/"). Default: audio/piano/ next to the page. */
  baseUrl?: string;
  fetchFn?: (url: string) => Promise<Response>;
  now?: () => number;
}

function defaultBase(): string {
  return new URL('audio/piano/', typeof document !== 'undefined' ? document.baseURI : 'http://localhost/').href;
}

/** decodeAudioData in both its promise and its callback form (older Safari has only the callbacks). */
function decode(ctx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    const p = ctx.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined;
    p?.then?.(resolve, reject);
  });
}

const KILL_CLEANUP_MS = 150;

export class Sampler {
  private readonly base: string;
  private readonly fetchFn: (url: string) => Promise<Response>;
  private readonly now: () => number;
  private buffers = new Map<number, AudioBuffer>(); // sample MIDI -> decoded audio
  private midis: number[] = []; // sorted MIDI numbers of the decoded samples
  private loading: Promise<void> | null = null;
  private lastAttempt = -Infinity;
  private done = false;

  constructor(deps: SamplerDeps = {}) {
    this.base = deps.baseUrl ?? defaultBase();
    this.fetchFn = deps.fetchFn ?? ((u) => fetch(u));
    this.now = deps.now ?? Date.now;
  }

  /** True once any sample is decoded (notes near a decoded sample can already use it). */
  get ready(): boolean {
    return this.midis.length > 0;
  }

  /**
   * Start loading, once. Safe to call at every gesture: it does nothing while a load runs or after one
   * succeeded, and after a failure retries at most every RETRY_MS. Resolves when finished; never rejects.
   */
  load(ctx: AudioContext): Promise<void> {
    if (this.done) return Promise.resolve();
    if (this.loading) return this.loading;
    if (typeof ctx.decodeAudioData !== 'function' || this.now() - this.lastAttempt < RETRY_MS) return Promise.resolve();
    this.lastAttempt = this.now();
    this.loading = this.run(ctx)
      .catch(() => {
        /* offline or blocked: the synth keeps playing, a later gesture retries */
      })
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  private async run(ctx: AudioContext): Promise<void> {
    const res = await this.fetchFn(this.base + 'manifest.json');
    if (!res.ok) throw new Error(`manifest: HTTP ${res.status}`);
    const manifest = (await res.json()) as SampleManifest;
    const todo = manifest.samples.filter((s) => !this.buffers.has(s.midi));
    // Fetched in parallel, nearest middle C first (the region the app
    // uses most), so those can sound before the rest has arrived.
    const order = [...todo].sort((a, b) => Math.abs(a.midi - 60) - Math.abs(b.midi - 60));
    let failed = 0;
    await Promise.all(
      order.map(async (s) => {
        try {
          const r = await this.fetchFn(this.base + s.file);
          if (!r.ok) throw new Error(`${s.file}: HTTP ${r.status}`);
          const buf = await decode(ctx, await r.arrayBuffer());
          this.buffers.set(s.midi, buf);
          this.midis = [...this.buffers.keys()].sort((a, b) => a - b);
        } catch {
          failed++;
        }
      }),
    );
    this.done = failed === 0;
  }

  /**
   * One note: sample -> envelope gain -> `dest`. Returns null when there is no suitable decoded sample
   * (the caller plays its fallback). `t` is the start on the audio clock, `duration` how long it rings.
   */
  play(ctx: AudioContext, dest: AudioNode, freq: number, t: number, duration: number, volume: number): SampleVoice | null {
    try {
      const pick = pickSample(this.midis, freqToMidi(freq));
      if (!pick) return null;
      const buffer = this.buffers.get(this.midis[pick.index]!);
      if (!buffer) return null;

      const level = volume * SAMPLE_GAIN;
      const release = Math.min(NATURAL_RELEASE, duration / 2);
      const end = t + duration;
      const out = ctx.createGain();
      out.gain.setValueAtTime(0, t);
      out.gain.linearRampToValueAtTime(level, t + ATTACK);
      out.gain.setValueAtTime(level, end - release);
      out.gain.linearRampToValueAtTime(0, end);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = pick.rate;
      src.connect(out).connect(dest);
      src.start(t);
      src.stop(end + 0.02);

      let cleanup: ReturnType<typeof setTimeout> | null = null;
      let gone = false;
      const teardown = () => {
        if (gone) return;
        gone = true;
        if (cleanup !== null) clearTimeout(cleanup);
        cleanup = null;
        try {
          src.disconnect();
          out.disconnect();
        } catch {
          /* already disconnected */
        }
        voice.onEnded?.();
      };
      const voice: SampleVoice = {
        onEnded: null,
        kill: (at) => {
          if (gone || cleanup !== null) return;
          // Hold the level where it is (no jump), then a short linear fade to silence and stop.
          const g = out.gain;
          const now = Math.max(at, ctx.currentTime);
          const current = Math.max(0, Math.min(level, g.value));
          g.cancelScheduledValues(now);
          g.setValueAtTime(current, now);
          g.linearRampToValueAtTime(0, now + STOP_FADE);
          try {
            src.stop(now + STOP_FADE + 0.01);
          } catch {
            /* already stopped */
          }
          cleanup = setTimeout(teardown, KILL_CLEANUP_MS);
        },
      };
      src.onended = teardown;
      return voice;
    } catch {
      return null;
    }
  }
}
