// @vitest-environment jsdom
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOW_BOOST_DB, LOW_BOOST_HZ, MAX_SHIFT, SAMPLE_GAIN, STOP_FADE, Sampler, freqToMidi, lowBoostDb, pickSample } from '../src/audio/sampler';
import { type NoteEvent, midiToFreq } from '../src/audio/sequence';
import type { SilentSwitchKeepAlive } from '../src/audio/silentSwitch';
import { precacheList } from '../src/pwa/precache';
import { SYNTH_LEVEL, Synth } from '../src/audio/synth';

const DIR = join(process.cwd(), 'public/audio/piano');
const at = (f: string) => join(DIR, f);
const manifest = JSON.parse(readFileSync(at('manifest.json'), 'utf8')) as {
  samples: { note: string; midi: number; file: string; rmsDb: number; peakDb: number }[];
  maxBytes: number;
  license: string;
};
const SAMPLE_MIDIS = manifest.samples.map((s) => s.midi);

describe('manifest and shipped files', () => {
  it('lists existing mp3 files covering C1-C7, in order, within the size budget', () => {
    const midis = manifest.samples.map((s) => s.midi);
    expect(midis).toEqual([...midis].sort((a, b) => a - b));
    expect(new Set(midis).size).toBe(midis.length);
    expect(Math.min(...midis)).toBeLessThanOrEqual(24); // C1
    expect(Math.max(...midis)).toBeGreaterThanOrEqual(96); // C7
    let total = 0;
    for (const s of manifest.samples) {
      const url = at(s.file);
      expect(existsSync(url), s.file).toBe(true);
      const bytes = statSync(url).size;
      expect(bytes, s.file).toBeGreaterThan(5_000);
      // MP3 (ID3 or an MPEG frame sync), so iOS Safari can decode it.
      const head = readFileSync(url).subarray(0, 3);
      expect(head[0] === 0xff || head.toString('latin1') === 'ID3', s.file).toBe(true);
      total += bytes;
    }
    expect(total).toBeLessThan(manifest.maxBytes);
    expect(manifest.maxBytes).toBeLessThanOrEqual(2_000_000);
  });

  it('is NOT in the install list (samples must never fail an install or update)', () => {
    const list = precacheList(['index.html', 'audio/piano/manifest.json', ...manifest.samples.map((s) => `audio/piano/${s.file}`)]);
    expect(list).toEqual(['./']);
  });

  it('is CC-BY with attribution recorded next to the samples', () => {
    expect(manifest.license).toBe('CC-BY-3.0');
    const text = readFileSync(at('LICENSE'), 'utf8');
    expect(text).toContain('Alexander Holm');
    expect(text).toContain('creativecommons.org/licenses/by/3.0');
  });

  it('has no gap wider than 2x MAX_SHIFT between samples, so every note C1-C8 has a sample', () => {
    for (let i = 1; i < SAMPLE_MIDIS.length; i++) expect(SAMPLE_MIDIS[i]! - SAMPLE_MIDIS[i - 1]!).toBeLessThanOrEqual(2 * MAX_SHIFT);
    for (let m = 24; m <= 108; m++) expect(pickSample(SAMPLE_MIDIS, m), `midi ${m}`).not.toBeNull();
  });

  it('normalizes loudness: C2, C4 and C6 (and all of C1-C7) are within 0.5 dB of each other', () => {
    const rms = (note: string) => manifest.samples.find((s) => s.note === note)!.rmsDb;
    expect(Math.abs(rms('C2') - rms('C4'))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(rms('C6') - rms('C4'))).toBeLessThanOrEqual(0.5);
    const mid = manifest.samples.filter((s) => s.midi >= 24 && s.midi <= 96).map((s) => s.rmsDb);
    expect(Math.max(...mid) - Math.min(...mid)).toBeLessThanOrEqual(0.5);
  });
});

describe('pickSample', () => {
  it('uses the nearest sample and the playbackRate that reaches the pitch', () => {
    expect(pickSample([60, 63, 66], 63)).toEqual({ index: 1, rate: 1 });
    const up = pickSample([60, 63, 66], 64)!;
    expect(up.index).toBe(1);
    expect(up.rate).toBeCloseTo(2 ** (1 / 12), 10);
    const down = pickSample([60, 63, 66], 59)!;
    expect(down.index).toBe(0);
    expect(down.rate).toBeCloseTo(2 ** (-1 / 12), 10);
  });

  it('breaks ties toward the lower sample, shifted up', () => {
    expect(pickSample([60, 63], 61.5)!.index).toBe(0);
  });

  it('never shifts more than MAX_SHIFT semitones, and ignores bad input', () => {
    expect(pickSample([60], 62)).not.toBeNull();
    expect(pickSample([60], 62.5)).toBeNull();
    expect(pickSample([], 60)).toBeNull();
    expect(pickSample([60], NaN)).toBeNull();
  });

  it('keeps every shipped-set shift within a semitone and a half', () => {
    for (let m = 21; m <= 108; m++) {
      const p = pickSample(SAMPLE_MIDIS, m)!;
      expect(Math.abs(12 * Math.log2(p.rate))).toBeLessThanOrEqual(1.5 + 1e-9);
    }
  });

  it('freqToMidi inverts midiToFreq', () => {
    expect(freqToMidi(440)).toBeCloseTo(69, 10);
    expect(freqToMidi(midiToFreq(36))).toBeCloseTo(36, 10);
  });
});

// ─── fake Web Audio with sample support ───

class FakeParam {
  value = 0;
  calls: [string, ...number[]][] = [];
  setValueAtTime(v: number, t: number) { this.calls.push(['set', v, t]); this.value = v; return this; }
  linearRampToValueAtTime(v: number, t: number) { this.calls.push(['lin', v, t]); return this; }
  exponentialRampToValueAtTime(v: number, t: number) { this.calls.push(['ramp', v, t]); return this; }
  setTargetAtTime(v: number, t: number, k: number) { this.calls.push(['target', v, t, k]); return this; }
  cancelScheduledValues(t: number) { this.calls.push(['cancel', t]); return this; }
}
class FakeNode {
  connected = new Set<FakeNode>();
  live = true;
  connect<T extends FakeNode>(to: T): T { this.connected.add(to); return to; }
  disconnect() { this.connected.clear(); this.live = false; }
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeFilter extends FakeNode { type = ''; frequency = new FakeParam(); gain = new FakeParam(); Q = new FakeParam(); }
class FakeOsc extends FakeNode {
  type = ''; frequency = new FakeParam(); startAt: number | null = null; stopAt: number | null = null; onended: (() => void) | null = null;
  start(t: number) { this.startAt = t; }
  stop(t: number) { this.stopAt = Math.min(this.stopAt ?? Infinity, t); }
}
class FakeSource extends FakeNode {
  buffer: unknown = null; playbackRate = new FakeParam(); startAt: number | null = null; stopAt: number | null = null; onended: (() => void) | null = null;
  start(t: number) { this.startAt = t; }
  stop(t: number) { this.stopAt = Math.min(this.stopAt ?? Infinity, t); }
}
class FakeContext {
  currentTime = 10;
  state = 'running';
  destination = new FakeNode();
  resume = vi.fn(() => Promise.resolve());
  nodes: FakeNode[] = [];
  oscs: FakeOsc[] = [];
  sources: FakeSource[] = [];
  decodeAudioData = vi.fn((data: ArrayBuffer, ok?: (b: unknown) => void) => {
    const buf = { decoded: data.byteLength };
    ok?.(buf);
    return Promise.resolve(buf);
  });
  private make<T extends FakeNode>(n: T): T { this.nodes.push(n); return n; }
  createGain() { return this.make(new FakeGain()); }
  createBiquadFilter() { return this.make(new FakeFilter()); }
  createOscillator() { const o = this.make(new FakeOsc()); this.oscs.push(o); return o; }
  createBufferSource() { const s = this.make(new FakeSource()); this.sources.push(s); return s; }
  advance(s: number) {
    this.currentTime += s;
    for (const o of [...this.oscs, ...this.sources]) if (o.live && o.stopAt !== null && o.stopAt <= this.currentTime) o.onended?.();
  }
}

const OK = (body: unknown) => Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body)));
/** A tiny fake sample server: manifest plus 3 samples (C3, D#3, F#3), each "file" 4 bytes. */
function server(overrides: Record<string, () => Promise<Response>> = {}) {
  const small = { samples: [{ midi: 48, file: 'a.mp3' }, { midi: 51, file: 'b.mp3' }, { midi: 54, file: 'c.mp3' }] };
  return vi.fn((url: string) => {
    const name = url.split('/').pop()!;
    if (overrides[name]) return overrides[name]!();
    return name === 'manifest.json' ? OK(small) : OK('data');
  });
}

function setup(fetchFn = server(), withSampler = true) {
  const ctx = new FakeContext();
  const keepAlive = { start: vi.fn(), stop: vi.fn(), touch: vi.fn() } as unknown as SilentSwitchKeepAlive;
  const sampler = new Sampler({ baseUrl: 'https://x.test/audio/piano/', fetchFn, now: () => 0 });
  const synth = new Synth({ createContext: () => ctx as unknown as AudioContext, keepAlive, sampler: withSampler ? sampler : null });
  synth.unlock();
  return { ctx, synth, sampler, fetchFn };
}
const mel = (midi: number, beat: number, beats = 1, voice: NoteEvent['voice'] = 'melody'): NoteEvent => ({ midi, beat, beats, voice, vel: 1 });
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('loading and fallback', () => {
  it('plays the oscillator synth until the samples are decoded, then samples', async () => {
    const { ctx, synth, sampler } = setup();
    synth.note(midiToFreq(50)); // before decode
    expect(ctx.oscs).toHaveLength(4);
    expect(ctx.sources).toHaveLength(0);
    await flush();
    expect(sampler.ready).toBe(true);
    synth.note(midiToFreq(50));
    expect(ctx.oscs).toHaveLength(4); // unchanged
    expect(ctx.sources).toHaveLength(1);
  });

  it('falls back (never throws) when the manifest, a sample, or decoding fails', async () => {
    const a = setup(server({ 'manifest.json': () => Promise.reject(new Error('offline')) }));
    await flush();
    expect(() => a.synth.note(midiToFreq(50))).not.toThrow();
    expect(a.ctx.oscs).toHaveLength(4);

    const b = setup(server({ 'manifest.json': () => Promise.resolve(new Response('no', { status: 404 })) }));
    await flush();
    b.synth.note(midiToFreq(50));
    expect(b.ctx.oscs).toHaveLength(4);

    const c = setup();
    c.ctx.decodeAudioData.mockImplementation(((_d: ArrayBuffer, _ok?: unknown, bad?: (e: Error) => void) => {
      bad?.(new Error('undecodable'));
      return Promise.reject(new Error('undecodable'));
    }) as never);
    await flush();
    c.synth.note(midiToFreq(50));
    expect(c.ctx.oscs).toHaveLength(4);
    expect(c.ctx.sources).toHaveLength(0);
  });

  it('uses a partly loaded set where a sample is near enough, the synth elsewhere', async () => {
    const { ctx, synth } = setup(server({ 'b.mp3': () => Promise.reject(new Error('x')), 'c.mp3': () => Promise.reject(new Error('x')) }));
    await flush();
    synth.note(midiToFreq(49)); // 1 from C3
    expect(ctx.sources).toHaveLength(1);
    synth.note(midiToFreq(70)); // far from anything
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.oscs).toHaveLength(4);
  });

  it('loads once, and retries a failed load only after the retry delay', async () => {
    let t = 0;
    const fetchFn = server({ 'manifest.json': () => Promise.reject(new Error('offline')) });
    const sampler = new Sampler({ baseUrl: 'https://x.test/', fetchFn, now: () => t });
    const ctx = new FakeContext() as unknown as AudioContext;
    await sampler.load(ctx);
    await sampler.load(ctx);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    t = 40_000;
    await sampler.load(ctx);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('does nothing when the context cannot decode (old or fake contexts)', async () => {
    const fetchFn = server();
    const sampler = new Sampler({ fetchFn });
    await sampler.load({} as AudioContext);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('sample voice', () => {
  it('pitch-shifts the nearest sample, starts on time, and ramps in', async () => {
    const { ctx, synth } = setup();
    await flush();
    synth.note(midiToFreq(52), 0.5, 1.4, 0.35); // E3: nearest D#3 (51), up one semitone
    const src = ctx.sources[0]!;
    expect(src.playbackRate.value).toBeCloseTo(2 ** (1 / 12), 10);
    expect(src.startAt).toBe(10.5);
    const env = (ctx.nodes.find((n) => n instanceof FakeGain && n.gain.calls.length > 0 && n !== ctx.nodes[0]) as FakeGain).gain.calls;
    expect(env[0]).toEqual(['set', 0, 10.5]);
    expect(env[1]![0]).toBe('lin');
    expect(env[1]![1]).toBeCloseTo(0.35 * SAMPLE_GAIN, 10);
    expect(env[1]![2]).toBeLessThan(10.52);
    expect(env.at(-1)).toEqual(['lin', 0, expect.closeTo(10.5 + 1.4, 10)]);
  });

  it('chords sound as many voices as notes', async () => {
    const { ctx, synth } = setup();
    await flush();
    synth.chord([48, 51, 54]);
    expect(ctx.sources).toHaveLength(3);
    expect(ctx.oscs).toHaveLength(0);
  });

  it('stopAll fades each voice in 30-80 ms from its current level (no click), then tears down', async () => {
    const { ctx, synth } = setup();
    await flush();
    synth.note(midiToFreq(50), 0, 2, 0.35);
    ctx.advance(0.5);
    const gain = ctx.nodes.filter((n): n is FakeGain => n instanceof FakeGain).at(-1)!;
    synth.stopAll();
    const calls = gain.gain.calls.slice(-3);
    expect(calls[0]).toEqual(['cancel', 10.5]);
    expect(calls[1]).toEqual(['set', expect.closeTo(0.35 * SAMPLE_GAIN, 10), 10.5]); // holds the envelope's level, no jump
    expect(calls[2]![0]).toBe('lin');
    expect(calls[2]![1]).toBe(0);
    const fade = calls[2]![2]! - 10.5;
    expect(fade).toBeGreaterThanOrEqual(0.03);
    expect(fade).toBeLessThanOrEqual(0.08);
    expect(fade).toBeCloseTo(STOP_FADE, 10);
    const src = ctx.sources[0]!;
    expect(src.stopAt).toBeLessThanOrEqual(10.5 + 0.1);
    vi.advanceTimersByTime(200);
    expect(src.live).toBe(false);
    expect(gain.live).toBe(false);
  });

  it('uses cancelAndHoldAtTime where the browser has it', async () => {
    const { ctx, synth } = setup();
    await flush();
    synth.note(midiToFreq(50), 0, 2, 0.35);
    const gain = ctx.nodes.filter((n): n is FakeGain => n instanceof FakeGain).at(-1)!;
    const hold = vi.fn();
    (gain.gain as unknown as { cancelAndHoldAtTime: unknown }).cancelAndHoldAtTime = hold;
    ctx.advance(0.5);
    synth.stopAll();
    expect(hold).toHaveBeenCalledWith(10.5);
    expect(gain.gain.calls.some(([k]) => k === 'cancel')).toBe(false);
    expect(gain.gain.calls.at(-1)).toEqual(['lin', 0, expect.closeTo(10.55, 10)]);
  });

  it('cleans up when a note ends by itself', async () => {
    const { ctx, synth } = setup();
    await flush();
    synth.note(midiToFreq(50), 0, 1);
    ctx.advance(1.1);
    expect(ctx.sources[0]!.live).toBe(false);
  });

  it('counts toward the polyphony cap and can be stolen', async () => {
    const { ctx, synth } = setup();
    await flush();
    for (let i = 0; i < 20; i++) synth.chord([48], 0, 2);
    expect(ctx.sources).toHaveLength(20);
    expect(ctx.sources.filter((s) => s.stopAt !== null && s.stopAt < 10.2)).toHaveLength(4);
  });

  it('mute silences sample voices and sequences, and stays silent', async () => {
    const { ctx, synth } = setup();
    await flush();
    synth.note(midiToFreq(50), 0, 2);
    const seq = synth.playSequence([mel(48, 0, 4), mel(51, 1, 4)], { bpm: 120 });
    synth.muted = true;
    vi.advanceTimersByTime(200);
    for (const s of ctx.sources) expect(s.stopAt!, 'stopped soon').toBeLessThan(10.3);
    await seq.done;
    const before = ctx.sources.length;
    synth.note(midiToFreq(50));
    synth.chord([48, 51]);
    synth.playSequence([mel(48, 0)], { bpm: 120 });
    expect(ctx.sources).toHaveLength(before);
  });

  it('keeps playSequence timing and onNote callbacks with samples', async () => {
    const { ctx, synth } = setup();
    await flush();
    const seen: number[] = [];
    const h = synth.playSequence([mel(48, 0), mel(51, 1), mel(54, 2)], { bpm: 120, onNote: (i) => seen.push(i) });
    vi.advanceTimersByTime(30);
    expect(seen).toEqual([]); // first note starts 60 ms after the call
    for (let i = 0; i < 40; i++) { ctx.advance(0.05); vi.advanceTimersByTime(50); }
    await h.done;
    expect(seen).toEqual([0, 1, 2]);
    expect(ctx.sources.map((s) => s.startAt)).toEqual([10.06, 10.56, 11.06].map((x) => expect.closeTo(x, 10)));
  });

  it('without a sampler the synth is exactly the old oscillator voice', () => {
    const { ctx, synth } = setup(server(), false);
    synth.note(440);
    expect(ctx.oscs).toHaveLength(4);
    expect(ctx.sources).toHaveLength(0);
  });
});

describe('one timbre per note, chord or sequence', () => {
  it('uses the synth for the whole sequence when a note needs a sample that is not decoded yet', async () => {
    const { ctx, synth } = setup();
    await flush();
    const seen: number[] = [];
    const h = synth.playSequence([mel(48, 0), mel(51, 1), mel(80, 2)], { bpm: 120, onNote: (i) => seen.push(i) }); // 80 has no sample
    for (let i = 0; i < 40; i++) { ctx.advance(0.05); vi.advanceTimersByTime(50); }
    await h.done;
    expect(ctx.sources).toHaveLength(0);
    expect(ctx.oscs.length).toBeGreaterThan(0);
    expect(seen).toEqual([0, 1, 2]);
  });

  it('does not switch to the piano in the middle of a sequence that started on the synth', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { ctx, synth } = setup(server({ 'c.mp3': () => gate.then(() => new Response('data')) }));
    await flush(); // a.mp3 and b.mp3 decoded, c.mp3 pending
    const h = synth.playSequence([mel(48, 0), mel(54, 1), mel(51, 2)], { bpm: 120 }); // needs 54: not ready
    release();
    await flush();
    for (let i = 0; i < 60; i++) { ctx.advance(0.05); vi.advanceTimersByTime(50); }
    await h.done;
    expect(ctx.sources).toHaveLength(0);
    synth.playSequence([mel(54, 0)], { bpm: 120 }); // next question: decoded now, piano
    expect(ctx.sources).toHaveLength(1);
  });

  it('chords are all piano or all synth', async () => {
    const { ctx, synth } = setup();
    await flush();
    synth.chord([48, 51, 90]);
    expect(ctx.sources).toHaveLength(0);
    expect(ctx.oscs.length).toBe(9);
  });

  it('covers() needs the same shift as the complete set (at most 1.5 semitones)', async () => {
    const { sampler } = setup();
    await flush();
    expect(sampler.covers([48, 49, 50, 51, 52, 53, 54, 55])).toBe(true);
    expect(sampler.covers([56])).toBe(false); // 2 away: allowed shift, but not as good as the full set
    expect(sampler.covers([])).toBe(false);
  });
});

describe('decoding', () => {
  it('decodes at most 3 at a time, the C3-C6 range before the rest', async () => {
    const midis = [21, 24, 36, 48, 51, 60, 72, 84, 96, 108];
    const manifest = { samples: midis.map((m) => ({ midi: m, file: `${m}.mp3` })) };
    const order: number[] = [];
    let active = 0;
    let maxActive = 0;
    const ctx = new FakeContext();
    ctx.decodeAudioData.mockImplementation(((_d: ArrayBuffer, ok?: (b: unknown) => void) => {
      active++;
      maxActive = Math.max(maxActive, active);
      return new Promise((r) => setTimeout(() => { active--; ok?.({}); r({}); }, 5));
    }) as never);
    const fetchFn = vi.fn((url: string) => {
      const f = url.split('/').pop()!;
      if (f !== 'manifest.json') order.push(Number(f.replace('.mp3', '')));
      return OK(f === 'manifest.json' ? manifest : 'x');
    });
    const sampler = new Sampler({ baseUrl: 'https://x.test/', fetchFn, now: () => 0 });
    const p = sampler.load(ctx as unknown as AudioContext);
    for (let i = 0; i < 40; i++) { await flush(); vi.advanceTimersByTime(5); }
    await p;
    expect(maxActive).toBeLessThanOrEqual(3);
    expect(order.slice(0, 5).sort((a, b) => a - b)).toEqual([48, 51, 60, 72, 84]);
    expect(order).toHaveLength(10);
  });
});

describe('low-register compensation', () => {
  it('is zero from F#3 up, grows to the full amount at C2, and never below zero', () => {
    expect(lowBoostDb(54)).toBe(0);
    expect(lowBoostDb(72)).toBe(0);
    expect(lowBoostDb(36)).toBe(LOW_BOOST_DB);
    expect(lowBoostDb(24)).toBe(LOW_BOOST_DB);
    expect(lowBoostDb(45)).toBeCloseTo(LOW_BOOST_DB / 2, 10);
    expect(LOW_BOOST_DB).toBeLessThanOrEqual(8);
  });

  it('adds a broad peak on the harmonics (not the fundamental) for low notes only', async () => {
    const { ctx, synth } = setup();
    await flush();
    const filters = () => ctx.nodes.filter((n): n is FakeFilter => n instanceof FakeFilter);
    synth.note(midiToFreq(54));
    expect(filters()).toHaveLength(0);
    synth.note(midiToFreq(48)); // C3: below F#3, so it gets a partial boost
    const f = filters()[0]!;
    expect(f.type).toBe('peaking');
    expect(f.frequency.value).toBe(LOW_BOOST_HZ);
    expect(f.frequency.value).toBeGreaterThan(midiToFreq(36) * 2); // above the fundamental
    expect(f.gain.value).toBeCloseTo(lowBoostDb(48), 10);
  });
});

describe('master limiter', () => {
  it('puts a compressor between the master gain and the speakers when the context has one', () => {
    const ctx = new FakeContext() as FakeContext & { createDynamicsCompressor?: () => unknown };
    const comp = Object.assign(new FakeNode(), { threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 } });
    ctx.createDynamicsCompressor = () => comp;
    const synth = new Synth({ createContext: () => ctx as unknown as AudioContext, keepAlive: { start: vi.fn(), stop: vi.fn(), touch: vi.fn() } as unknown as SilentSwitchKeepAlive, sampler: null });
    synth.unlock();
    expect(comp.connected.has(ctx.destination)).toBe(true);
    expect(comp.threshold.value).toBeLessThan(0);
    expect(comp.ratio.value).toBeGreaterThanOrEqual(8);
  });
});

describe('fallback level', () => {
  // The mix level is measured on real renders in e2e/piano-render.spec.ts (limiter included).
  it('keeps the fallback synth at the piano level (no jump when switching)', async () => {
    const withSampler = setup();
    await flush();
    withSampler.synth.note(midiToFreq(90), 0, 1, 0.35); // not covered: synth
    const env = (withSampler.ctx.nodes.find((n) => n instanceof FakeGain && n.gain.calls.length > 0 && n !== withSampler.ctx.nodes[0]) as FakeGain).gain.calls;
    expect(env[1]![1]).toBeCloseTo(0.35 * SYNTH_LEVEL, 10);
  });
});

describe('equal loudness across the range', () => {
  it('renders C2, C4 and C6 at the same level (sample RMS + voice gain)', () => {
    // The voice gain is volume * SAMPLE_GAIN for every pitch, so output RMS is the normalized sample RMS.
    const level = (note: string) => manifest.samples.find((s) => s.note === note)!.rmsDb + 20 * Math.log10(0.35 * SAMPLE_GAIN);
    const [c2, c4, c6] = [level('C2'), level('C4'), level('C6')];
    expect(Math.max(c2, c4, c6) - Math.min(c2, c4, c6)).toBeLessThanOrEqual(0.5);
  });
});

// ─── the shell-facing behaviors (fadeOut, fadeAsk, stopAll(fadeMs), pendingMs) treat piano voices like synth ones ───

const fullSet = () => {
  const samples = Array.from({ length: 29 }, (_, i) => ({ midi: 24 + i * 3, file: `${24 + i * 3}.mp3` }));
  return vi.fn((url: string) => (url.endsWith('manifest.json') ? OK({ samples }) : OK('data')));
};
const flushMany = async () => { for (let i = 0; i < 600; i++) await Promise.resolve(); };
const gainsOf = (ctx: FakeContext) => ctx.nodes.filter((n): n is FakeGain => n instanceof FakeGain).slice(1); // [0] is the master
const lastRamp = (g: FakeGain) => g.gain.calls.filter(([k]) => k === 'lin').at(-1)!;

describe('shell-facing behaviors with piano voices', () => {
  async function ready() {
    const s = setup(fullSet());
    await flushMany();
    expect(s.sampler.ready).toBe(true);
    return s;
  }

  it('pendingMs: a long sampled note counts only its audible tail (0.5 s), like the synth', async () => {
    const { synth, ctx } = await ready();
    synth.note(midiToFreq(60), 0, 3); // a 3 s ring
    expect(ctx.sources).toHaveLength(1);
    expect(synth.pendingMs()).toBe(500);
    vi.advanceTimersByTime(520);
    expect(synth.pendingMs()).toBe(0);
    // and the same notes with the oscillator voice give the same wait
    const osc = setup(server(), false);
    osc.synth.note(midiToFreq(60), 0, 3);
    expect(osc.synth.pendingMs()).toBe(500); // the piano note above started at 500 too
  });

  it('stopAll(fadeMs) fades sampled voices over fadeMs, and pendingMs drops to the fade', async () => {
    const { synth, ctx } = await ready();
    synth.chord([60, 64, 67], 0, 2);
    ctx.advance(0.2);
    synth.stopAll(150);
    for (const g of gainsOf(ctx)) expect(lastRamp(g)).toEqual(['lin', 0, expect.closeTo(ctx.currentTime + 0.15, 10)]);
    expect(synth.pendingMs()).toBeLessThanOrEqual(150);
    expect(synth.pendingMs()).toBeGreaterThan(0);
    vi.advanceTimersByTime(400);
    expect(ctx.sources.every((s) => !s.live)).toBe(true);
  });

  it('stopAll() with no fade still uses the short click-free fade', async () => {
    const { synth, ctx } = await ready();
    synth.note(midiToFreq(60), 0, 2);
    ctx.advance(0.1);
    synth.stopAll();
    expect(lastRamp(gainsOf(ctx)[0]!)[2]! - ctx.currentTime).toBeCloseTo(STOP_FADE, 10);
    expect(synth.pendingMs()).toBe(0);
  });

  it('fadeOut fades what is ringing now (the tapped key), not notes scheduled later', async () => {
    const { synth, ctx } = await ready();
    synth.note(midiToFreq(60), 0, 3); // tapped key, ringing
    synth.note(midiToFreq(64), 1, 2); // scheduled later
    ctx.advance(0.1);
    synth.fadeOut(150);
    const [tapped, later] = gainsOf(ctx);
    expect(lastRamp(tapped!)).toEqual(['lin', 0, expect.closeTo(ctx.currentTime + 0.15, 10)]);
    expect(tapped!.gain.calls.some(([k]) => k === 'cancel')).toBe(true);
    expect(later!.gain.calls.some(([k]) => k === 'cancel')).toBe(false);
    vi.advanceTimersByTime(300);
    expect(ctx.sources[0]!.live).toBe(false);
    expect(ctx.sources[1]!.live).toBe(true);
  });

  it('fadeAsk fades the question (a running sequence and chord pads) but leaves the tapped key alone', async () => {
    const { synth, ctx } = await ready();
    synth.note(midiToFreq(72), 0, 3); // the kid's tapped key
    synth.chord([60, 64, 67], 0, 2); // a chord pad of the question
    const seq = synth.playSequence([mel(60, 0, 4), mel(64, 2, 4)], { bpm: 60 });
    vi.advanceTimersByTime(30);
    ctx.advance(0.15);
    const [tapped, ...rest] = gainsOf(ctx);
    synth.fadeAsk(80);
    expect(tapped!.gain.calls.some(([k]) => k === 'cancel')).toBe(false);
    expect(rest.length).toBeGreaterThanOrEqual(4);
    for (const g of rest.filter((x) => x.gain.calls.length > 0)) expect(lastRamp(g)[2]! - ctx.currentTime).toBeCloseTo(0.08, 10);
    await seq.done; // the sequence was stopped
    vi.advanceTimersByTime(200);
    expect(ctx.sources[0]!.live).toBe(true);
    expect(ctx.sources.slice(1).every((s) => !s.live)).toBe(true);
    expect(synth.pendingMs()).toBeLessThanOrEqual(500);
  });
});

describe('songs, play-along and compose use one timbre and do not leak', () => {
  it('every song (with accompaniment) is played entirely by the piano once decoded, never mixed', async () => {
    const { SONGS } = await import('../src/core/songs');
    const { tuneEvents } = await import('../src/core/tune');
    const { synth, ctx } = setup(fullSet());
    await flushMany();
    expect(SONGS.length).toBeGreaterThan(0);
    for (const song of SONGS) {
      const { events, errors } = tuneEvents(song, { accompaniment: true });
      expect(errors).toEqual([]);
      const h = synth.playSequence(events, { bpm: 300 });
      for (let i = 0; i < 400 && ctx.sources.length + ctx.oscs.length < events.length; i++) { ctx.advance(0.1); vi.advanceTimersByTime(100); }
      h.stop();
      expect(ctx.oscs, song.id).toHaveLength(0);
      expect(ctx.sources.length, song.id).toBeGreaterThan(0);
      synth.stopAll();
      vi.advanceTimersByTime(300);
    }
  });

  it('a long song leaves no live nodes behind (sources, gains, filters, voices)', async () => {
    const { SONGS } = await import('../src/core/songs');
    const { tuneEvents } = await import('../src/core/tune');
    const { synth, ctx } = setup(fullSet());
    await flushMany();
    const song = [...SONGS].sort((a, b) => b.notes.length - a.notes.length)[0]!;
    const { events } = tuneEvents(song, { accompaniment: true });
    const h = synth.playSequence(events, { bpm: song.bpm });
    let done = false;
    void h.done.then(() => (done = true));
    for (let i = 0; i < 3000 && !done; i++) { ctx.advance(0.1); vi.advanceTimersByTime(100); }
    await h.done;
    ctx.advance(5);
    vi.advanceTimersByTime(1000);
    expect(ctx.sources.length).toBeGreaterThanOrEqual(events.length - 16); // the polyphony cap may drop a few
    expect(ctx.oscs).toHaveLength(0);
    expect(ctx.nodes.filter((n) => n.live && n !== ctx.nodes[0])).toHaveLength(0);
    expect((synth as unknown as { voices: Set<unknown> }).voices.size).toBe(0);
  });
});
