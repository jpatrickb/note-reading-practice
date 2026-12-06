// Tiny piano-ish synth on the Web Audio API. No samples to download, so it works offline.
// iOS only allows audio after a user gesture, so call unlock() from a tap/click handler.
//
// Everything audible goes through `voiceAt`, which tracks live voices so stopAll() can silence them
// and the polyphony cap can keep old iPads from stuttering. Timing math lives in ./sequence (pure).

import { type Facts, DEAD_CLOCK_MS, FROZEN_EPS, PROBE_EVERY_MS, PROBE_MS, YOUNG_MS, diagnose, isActivating, probeVerdict, rebuildAllowed, stillFrozen } from './health';
import { Sampler, freqToMidi } from './sampler';
import { SilentSwitchKeepAlive } from './silentSwitch';
import { type NoteEvent, type VoiceKind, dueNotes, midiToFreq, pickVoiceToSteal, scheduleSequence } from './sequence';

/** Max notes sounding or scheduled at once. */
export const MAX_VOICES = 16;
/** How far ahead (seconds of audio clock) the scheduler queues notes, and how often it wakes. */
export const LOOKAHEAD = 0.2;
export const TICK_MS = 25;
/** Gap before a sequence starts, so the first note is scheduled rather than "now". */
const START_DELAY = 0.06;
/** The oscillator voices are scaled by this so a switch between synth and piano is not a jump in loudness. */
export const SYNTH_LEVEL = 0.82;
/** Master limiter: catches the rare stack of simultaneous loud attacks (melody + chord + bass + a ringing note). */
const LIMITER = { threshold: -6, knee: 6, ratio: 12, attack: 0.003, release: 0.15 };
/**
 * How long past its start a single note counts as "still sounding" for pacing (seconds). A note's
 * written duration includes a long, very quiet decay; only this much of it can overlap the next question.
 */
export const AUDIBLE_TAIL = 0.5;
/** A killed voice is disconnected this long after (fade 8 ms + stop at 50 ms), even if `onended` never fires. */
const KILL_CLEANUP_MS = 120;

interface Timbre {
  harmonics: number[];
  attack: number;
  /** Level (fraction of volume) reached at `decay` seconds, before the final fade. */
  sustain: number;
  decay: number;
  /** Lowpass opens to freq * open and closes to freq * close over the note (capped at ceil). */
  open: number;
  close: number;
  ceil: number;
  volume: number;
}

// 'melody' is the original piano-ish tone, unchanged. Chords and bass are softer and rounder
// (fewer overtones, slower attack, darker filter) so they sit under the tune.
const TIMBRES: Record<VoiceKind, Timbre> = {
  melody: { harmonics: [1, 0.45, 0.2, 0.1], attack: 0.008, sustain: 0.35, decay: 0.25, open: 8, close: 2, ceil: 8000, volume: 0.35 },
  chord: { harmonics: [1, 0.2, 0.06], attack: 0.03, sustain: 0.6, decay: 0.3, open: 4, close: 1.5, ceil: 3000, volume: 0.16 },
  bass: { harmonics: [1, 0.25], attack: 0.02, sustain: 0.55, decay: 0.3, open: 3, close: 1.5, ceil: 1200, volume: 0.24 },
};

interface Voice {
  start: number;
  end: number;
  voice: VoiceKind;
  kill(now: number, fadeSec?: number): void;
}

export interface SequenceOptions {
  bpm: number;
  /** Called (in score order) when a note starts sounding; `i` indexes the events you passed. */
  onNote?(i: number): void;
}

export interface SequenceHandle {
  /** Silence this sequence now. Idempotent. */
  stop(): void;
  /** Resolves when the last note has finished, or the sequence was stopped. */
  done: Promise<void>;
}

export interface SynthDeps {
  createContext?: () => AudioContext | null;
  keepAlive?: SilentSwitchKeepAlive;
  /** Real piano samples; `null` disables them (oscillators only). Default: the shipped Salamander set. */
  sampler?: Sampler | null;
  /** The master limiter (default on). Off only for measuring how much it does. */
  limiter?: boolean;
  /** Rebuild a demonstrably broken context at a tap (default: on, except in automated browsers). */
  repair?: boolean;
  /** The silent clock probe (default on with repair). Tests of the older rules switch it off. */
  probe?: boolean;
  /** Is the page visible? Default: the document's visibility. */
  isVisible?: () => boolean;
}

/** A note asked for this long ago (ms) is still played on a rebuilt context; older ones are not. */
const RECENT_MS = 1000;

/** The sequence tick gives up this long (ms) after the written end if the audio clock never got there (a dead clock must not hang `done`). */
const END_GRACE_MS = 5000;

function defaultRepair(): boolean {
  if (typeof window === 'undefined') return false;
  if ((window as unknown as { __NR_AUDIO_REPAIR__?: boolean }).__NR_AUDIO_REPAIR__) return true; // lets an automated test switch it on
  return !(typeof navigator !== 'undefined' && navigator.webdriver);
}

function defaultVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

function defaultContext(): AudioContext | null {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return Ctor ? new Ctor() : null;
}

export class Synth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voices = new Set<Voice>();
  private sequences = new Set<() => void>();
  private _muted = false;
  private readonly createContext: () => AudioContext | null;
  private readonly keepAlive: SilentSwitchKeepAlive;
  private readonly sampler: Sampler | null;
  private readonly useLimiter: boolean;
  private unlocked = false;
  /** Wall-clock time (performance.now) when everything scheduled so far has stopped being audible. Not the audio clock: a stalled audio clock must never make anyone wait. */
  private audibleUntil = 0;
  /** Set only while stopAll(fadeMs) runs: the fade its kills use. */
  private fadeSec: number | undefined;
  private readonly repair: boolean;
  private readonly probeOn: boolean;
  private readonly isVisible: () => boolean;
  // Health bookkeeping for the current context (see ./health). Reset whenever a context is built.
  private shownAt = -Infinity;
  private changedAt = -Infinity;
  private askedAt: number | null = null;
  private soundFrom: number | null = null;
  private sample: { time: number; at: number } | null = null;
  private streak = 0;
  private lastRebuildAt = -Infinity;
  private _rebuilds = 0;
  /** A silent probe in flight: a source on the running context, read PROBE_MS later. At most one. */
  private verify: { ctx: AudioContext; wall0: number; time0: number; state0: string; visible0: boolean; shownAt0: number; canRebuild: boolean; stopProbe: (() => void) | null; timer: ReturnType<typeof setTimeout> } | null = null;
  /** A probe found the clock frozen (read at `time`, `wall`) but could not rebuild (no gesture): the next tap does. */
  private suspect: { ctx: AudioContext; time: number; wall: number } | null = null;
  private lastHealthyAt = -Infinity;
  private bornAt = -Infinity;
  /** Notes asked for while a context is under suspicion (a probe runs, or one found frozen): a rebuild plays them on the new context. A key is pressed (pointerdown) before the tap that may rebuild (pointerup). */
  private recent: { at: number; play: (elapsedSec: number) => void }[] = [];

  constructor(deps: SynthDeps = {}) {
    this.repair = deps.repair ?? defaultRepair();
    this.probeOn = deps.probe ?? true;
    this.isVisible = deps.isVisible ?? defaultVisible;
    this.createContext = deps.createContext ?? defaultContext;
    this.keepAlive = deps.keepAlive ?? new SilentSwitchKeepAlive();
    this.sampler = deps.sampler === undefined ? new Sampler() : deps.sampler;
    this.useLimiter = deps.limiter ?? true;
    // The idle release of the iPhone media channel must never cut in while something is sounding.
    this.keepAlive.holdWhile?.(() => this.sounding());
  }

  /** Note that something is scheduled to sound until `until` (wall ms); remember where an unbroken stretch of sound began. */
  private extendAudible(until: number): void {
    const now = performance.now();
    if (this.audibleUntil <= now || this.soundFrom === null) this.soundFrom = now;
    this.audibleUntil = Math.max(this.audibleUntil, until);
  }

  /** How many times a broken context was replaced (for diagnostics and tests). */
  get rebuilds(): number {
    return this._rebuilds;
  }

  /** Is a sequence running or a voice still audible (wall clock, so a dead audio clock cannot make this true forever)? */
  private sounding(): boolean {
    return this.sequences.size > 0 || this.audibleUntil > performance.now();
  }

  get muted(): boolean {
    return this._muted;
  }

  /** Muting silences anything playing and releases the iPhone media channel; unmuting reclaims it. */
  set muted(value: boolean) {
    this._muted = value;
    if (value) {
      this.stopAll();
      this.keepAlive.stop();
    } else if (this.unlocked) {
      this.keepAlive.start();
    }
  }

  /** A compressor acting as a limiter in front of the speakers (skipped where the context has none). */
  private limiter(ctx: AudioContext): AudioNode {
    if (!this.useLimiter || typeof ctx.createDynamicsCompressor !== 'function') return ctx.destination;
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = LIMITER.threshold;
    c.knee.value = LIMITER.knee;
    c.ratio.value = LIMITER.ratio;
    c.attack.value = LIMITER.attack;
    c.release.value = LIMITER.release;
    c.connect(ctx.destination);
    return c;
  }

  /**
   * Milliseconds until everything scheduled (notes, chords, running sequences) has finished sounding.
   * 0 when nothing plays, when muted, or without audio: callers can wait on this without extra delay.
   */
  pendingMs(): number {
    const ctx = this.ctx;
    if (!ctx || this._muted || ctx.state !== 'running') return 0;
    return Math.max(0, this.audibleUntil - performance.now());
  }

  /**
   * Call from a user gesture. `gesture` is the event type: only an activating one (pointerup, touchend,
   * click) may rebuild a broken context, because only then does iOS allow a new context to start.
   */
  unlock(gesture?: string): void {
    this.unlocked = true;
    // The media session first: setting it after the context exists is unproven (and not known to matter), before is harmless.
    if (!this._muted) this.keepAlive.start(); // must run inside the gesture so iOS uses the media channel
    const activating = isActivating(gesture);
    const before = this.ctx;
    if (this.ctx && this.repair && !this._muted && activating) this.repairIfBroken();
    if (!this.ctx) this.build();
    if (!this.ctx) return;
    this.settle(activating);
    if (before && this.ctx !== before) this.replayRecent(); // rebuilt in this tap: what was just pressed sounds now
    if (activating) this.armVerify(true);
  }

  /** A context is in place: load the piano for it and ask it to run. */
  private settle(activating: boolean): void {
    void this.sampler?.load(this.ctx!); // after the first gesture; notes use the synth until it is decoded
    this.wake(activating);
  }

  /** Is sound wanted and repair on? */
  private watching(): boolean {
    return !!this.ctx && this.repair && this.unlocked && !this._muted;
  }

  /**
   * Start a silent probe: a source (gain 0) on a running, visible context, read PROBE_MS later. If the clock did not move
   * the context is frozen (iOS leaves a context 'running' with a stopped clock after the page was hidden). `canRebuild` is
   * true when the probe starts inside a tap: the check then runs from a timer set in that tap, which iOS lets start audio.
   * Without a gesture (page shown) a frozen clock is only noted, and the next tap rebuilds. A not-running context is
   * judged at the same time (a quick rebuild for 'interrupted' only, see health.startWait).
   */
  private armVerify(canRebuild: boolean): void {
    try {
      if (!this.probeOn || !this.watching()) return;
      const v0 = this.verify;
      if (v0) {
        if (canRebuild) v0.canRebuild = true; // a tap while a page-shown probe runs: it may rebuild too
        return;
      }
      const ctx = this.ctx!;
      const now = performance.now();
      if (now - this.bornAt < YOUNG_MS && ctx.state === 'running') return; // a new clock may take a moment to start
      if (ctx.state === 'running' && now - this.lastHealthyAt < PROBE_EVERY_MS && this.lastHealthyAt >= this.shownAt) return;
      const stopProbe = ctx.state === 'running' ? this.startProbe(ctx) : null;
      this.verify = {
        ctx,
        wall0: now,
        time0: ctx.currentTime,
        state0: stopProbe ? 'running' : ctx.state === 'running' ? 'unprobed' : ctx.state, // no source, no evidence
        visible0: this.isVisible(),
        shownAt0: this.shownAt,
        canRebuild,
        stopProbe,
        timer: setTimeout(() => this.finishVerify(), PROBE_MS),
      };
    } catch (e) {
      console.error(e);
    }
  }

  /** A source that makes no sound, so that a running context has something scheduled. Null if the context cannot make one. */
  private startProbe(ctx: AudioContext): (() => void) | null {
    try {
      const src = typeof ctx.createConstantSource === 'function' ? ctx.createConstantSource() : ctx.createOscillator();
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(g);
      g.connect(ctx.destination);
      src.start();
      return () => {
        try {
          src.stop();
          src.disconnect();
          g.disconnect();
        } catch {
          /* already gone */
        }
      };
    } catch {
      return null;
    }
  }

  private cancelVerify(): void {
    const v = this.verify;
    if (!v) return;
    clearTimeout(v.timer);
    v.stopProbe?.();
    this.verify = null;
  }

  private finishVerify(): void {
    const v = this.verify;
    if (!v) return;
    this.verify = null;
    try {
      v.stopProbe?.();
      const ctx = this.ctx;
      if (ctx !== v.ctx || !this.watching()) return;
      const now = performance.now();
      if (v.state0 === 'running') {
        const verdict = probeVerdict({
          state0: v.state0,
          state1: ctx.state,
          visible0: v.visible0,
          visible1: this.isVisible(),
          shownAt0: v.shownAt0,
          shownAt1: this.shownAt,
          wall0: v.wall0,
          wall1: now,
          time0: v.time0,
          time1: ctx.currentTime,
        });
        if (verdict === 'healthy') {
          this.streak = 0;
          this.lastHealthyAt = now;
          this.suspect = null;
          this.recent = [];
        } else if (verdict === 'frozen') {
          if (v.canRebuild && rebuildAllowed(this.streak, this.lastRebuildAt, now)) this.rebuildAndReplay(now);
          else this.suspect = { ctx, time: ctx.currentTime, wall: now };
        }
      } else if (v.canRebuild) {
        this.repairIfBroken(); // not running after the tap's resume(): 'interrupted' is rebuilt at once (once per episode)
        if (this.ctx !== ctx && this.ctx) {
          this.settle(false);
          this.replayWhenRunning();
        }
      }
    } catch (e) {
      console.error(e);
    }
  }

  /** Rebuild from a probe, then play what was asked for while it ran. */
  private rebuildAndReplay(now: number): void {
    this.rebuild(now);
    if (!this.ctx) return;
    this.settle(false); // from a timer: not known to be inside the gesture, so not recorded as an ask made in one
    this.replayWhenRunning();
  }

  /**
   * After a rebuild outside the gesture: replay what was just pressed only if the new context really starts (iOS may refuse
   * it until the next tap). Never queue notes on a context that is not running: they would sound whenever it resumes.
   */
  private replayWhenRunning(): void {
    const ctx = this.ctx;
    const check = (left: number) => {
      if (this.ctx !== ctx || !ctx) return;
      if (ctx.state === 'running') this.replayRecent();
      else if (left > 0) setTimeout(() => check(left - 1), 100);
      else this.recent = [];
    };
    check(3);
  }

  /** Keep a note request for a possible replay, while a context is under suspicion. */
  private remember(play: (elapsedSec: number) => void): void {
    if (!this.verify && !this.suspect) return;
    const now = performance.now();
    this.recent = this.recent.filter((r) => now - r.at < RECENT_MS);
    this.recent.push({ at: now, play });
  }

  private replayRecent(): void {
    const now = performance.now();
    const todo = this.recent;
    this.recent = [];
    for (const r of todo) if (now - r.at < RECENT_MS) r.play((now - r.at) / 1000);
  }

  /** The page came back into view: a context needs time to settle, so nothing counts as stuck yet. */
  pageShown(): void {
    this.shownAt = performance.now();
    this.sample = null;
    this.cancelVerify();
    if (this.ctx?.state === 'running') this.armVerify(false); // iOS may have left it 'running' with a frozen clock
  }

  /** Create the context and wire master gain and limiter. Leaves `ctx` null when the browser has no (or refuses) audio. */
  private build(): void {
    let ctx: AudioContext | null = null;
    try {
      ctx = this.createContext();
    } catch {
      ctx = null;
    }
    this.ctx = ctx;
    this.bornAt = performance.now();
    this.master = null;
    this.askedAt = null;
    this.sample = null;
    this.changedAt = -Infinity;
    if (!ctx) return;
    this.master = ctx.createGain();
    this.master.gain.value = 1;
    this.master.connect(this.limiter(ctx));
    try {
      ctx.addEventListener?.('statechange', () => {
        if (this.ctx !== ctx) return;
        this.changedAt = performance.now();
        this.sample = null;
      });
    } catch {
      /* no events: the gesture checks still work */
    }
  }

  /** At an activating gesture: replace the context if (and only if) it is demonstrably broken. Never throws. */
  private repairIfBroken(): void {
    try {
      const ctx = this.ctx;
      if (!ctx) return;
      const now = performance.now();
      const facts: Facts = {
        state: ctx.state,
        now,
        visible: this.isVisible(),
        shownAt: this.shownAt,
        changedAt: this.changedAt,
        askedAt: this.askedAt,
        streak: this.streak,
        soundFrom: this.audibleUntil > now ? this.soundFrom : null,
        time: ctx.currentTime,
        sample: this.sample,
      };
      let verdict = diagnose(facts);
      const sus = this.suspect;
      if (sus) {
        if (sus.ctx !== ctx || ctx.state !== 'running') this.suspect = null;
        else if (stillFrozen(sus, ctx.currentTime, now)) {
          if (facts.visible) verdict = 'broken'; // a probe saw it frozen, and it has not moved since
        } else {
          this.suspect = null; // it moved: fine
        }
      }
      if (ctx.state === 'running') {
        this.askedAt = null;
        const moved = !!this.sample && ctx.currentTime - this.sample.time >= FROZEN_EPS;
        if (moved) this.streak = 0; // the clock moved: this context is proven healthy
        // A fresh baseline when the clock moved, or when the sample is older than the current stretch of sound.
        if (!this.sample || moved || facts.soundFrom === null || facts.soundFrom > this.sample.at) this.sample = { time: ctx.currentTime, at: now };
      } else this.sample = null;
      if (verdict === 'ok' || !rebuildAllowed(this.streak, this.lastRebuildAt, now)) return;
      this.rebuild(now);
    } catch (e) {
      console.error(e);
    }
  }

  /** Throw away the broken context and start a fresh one: silence and finish everything first, close the old (Safari allows few). */
  private rebuild(now: number): void {
    const old = this.ctx;
    this.cancelVerify();
    this.suspect = null;
    this.streak++;
    this.lastRebuildAt = now;
    this._rebuilds++;
    this.silenceAll();
    this.voices.clear();
    this.audibleUntil = 0;
    try {
      this.master?.disconnect();
    } catch {
      /* already gone */
    }
    try {
      void Promise.resolve(old?.close()).catch(() => {});
    } catch {
      /* already closed */
    }
    this.build();
    this.sampler?.retryNow(); // decoded buffers are kept when they work on the new context; a half-finished load starts over
  }

  /** Stop every sequence (their `done` resolves) and kill every voice, whatever state the context is in. */
  private silenceAll(): void {
    for (const stop of [...this.sequences]) {
      try {
        stop();
      } catch (e) {
        console.error(e);
      }
    }
    for (const v of [...this.voices]) this.killVoice(v);
  }

  /**
   * Resume the context unless it is running. iOS grants audio activation on touchend/click, and can drop
   * a running context back to 'suspended' or 'interrupted' (backgrounding, a call), so every gesture retries.
   * Never plays anything. Safe to call often; a refused resume is retried at the next gesture.
   */
  wake(activating = false): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'running') return;
    // Only a resume asked inside an activating gesture is evidence; the first ask of a spell stays the reference.
    if (activating && this.askedAt === null) this.askedAt = performance.now();
    try {
      void Promise.resolve(ctx.resume()).catch(() => {});
    } catch {
      /* retried at the next gesture */
    }
  }

  /** A soft piano-like tone. */
  note(freq: number, when = 0, duration = 1.4, volume = 0.35): void {
    const ctx = this.ctx;
    if (!ctx || this._muted) return;
    this.keepAlive.touch();
    this.wake();
    this.remember((el) => this.note(freq, Math.max(0, when - el), duration, volume));
    this.voiceAt(freq, ctx.currentTime + when, duration, volume, 'melody', this.pianoFor([freqToMidi(freq)]));
  }

  /** Several notes at once (a soft chord pad). `when` is seconds from now. */
  chord(midis: readonly number[], when = 0, dur = 1.2, volume = TIMBRES.chord.volume): void {
    const ctx = this.ctx;
    if (!ctx || this._muted) return;
    this.keepAlive.touch();
    this.wake();
    this.remember((el) => this.chord(midis, Math.max(0, when - el), dur, volume));
    const piano = this.pianoFor(midis);
    for (const m of midis) this.voiceAt(midiToFreq(m), ctx.currentTime + when, dur, volume, 'chord', piano);
  }

  /** Little rising arpeggio for mastery moments. */
  fanfare(gold: boolean): void {
    const base = gold ? [523.25, 659.25, 783.99, 1046.5] : [523.25, 659.25, 783.99];
    base.forEach((f, i) => this.note(f, 0.35 + i * 0.09, 0.9, 0.18));
  }

  /**
   * Play a tune in time. Notes are queued a short look-ahead at a time on the audio clock, so tempo
   * stays steady even if the page is busy. Muted (or not yet unlocked): schedules nothing, resolves at once.
   */
  playSequence(events: readonly NoteEvent[], opts: SequenceOptions): SequenceHandle {
    const ctx = this.ctx;
    const tl = scheduleSequence(events, opts.bpm);
    if (!ctx || this._muted || tl.notes.length === 0) return { stop() {}, done: Promise.resolve() };

    this.keepAlive.touch();
    this.wake();
    // One timbre per sequence: piano only if it can play every note; a sequence never switches halfway.
    const piano = this.pianoFor(tl.notes.map((n) => n.midi));
    const t0 = ctx.currentTime + START_DELAY;
    this.extendAudible(performance.now() + (START_DELAY + tl.total) * 1000);
    let next = 0; // next note to schedule
    let called = 0; // next note to announce via onNote
    let timer: ReturnType<typeof setInterval> | null = null;
    const mine = new Set<Voice>();
    let finish!: () => void;
    const done = new Promise<void>((r) => (finish = r));
    const wallStart = performance.now();
    let clock = ctx.currentTime; // the audio clock at its last move, and when (wall ms) it moved
    let clockMovedAt = wallStart;

    let stopped = false;
    const end = (silence: boolean) => {
      if (stopped) return;
      stopped = true;
      if (timer !== null) clearInterval(timer);
      timer = null;
      this.sequences.delete(stop);
      if (silence) this.audibleUntil = Math.min(this.audibleUntil, performance.now());
      if (silence) for (const v of mine) this.killVoice(v);
      mine.clear();
      finish();
    };
    const stop = () => end(true);

    const tick = () => {
      const now = ctx.currentTime - t0;
      if (ctx.currentTime !== clock) {
        clock = ctx.currentTime;
        clockMovedAt = performance.now();
      }
      const due = dueNotes(tl, next, now + LOOKAHEAD);
      for (const n of due.notes) {
        // After a throttled or hidden tab, notes already over are skipped, not played in a burst.
        if (n.start + n.ring < now) continue;
        const v =this.voiceAt(midiToFreq(n.midi), t0 + n.start, n.ring, TIMBRES[n.voice].volume * n.vel, n.voice, piano);
        if (v) mine.add(v);
      }
      next = due.upTo;
      while (!stopped && called < tl.notes.length && tl.notes[called]!.start <= now) {
        const n = tl.notes[called++]!;
        if (n.start + n.ring < now) continue; // missed entirely: no stale highlight
        try {
          opts.onNote?.(n.index);
        } catch (e) {
          console.error(e); // a throwing callback must not repeat every tick or stop the music
        }
      }
      if (!stopped && (now >= tl.total || (performance.now() - clockMovedAt > DEAD_CLOCK_MS && performance.now() - wallStart > (START_DELAY + tl.total) * 1000 + END_GRACE_MS))) end(false);
    };

    this.sequences.add(stop);
    timer = setInterval(tick, TICK_MS);
    tick();
    return { stop, done };
  }

  /** Silence everything now (call on screen change): live notes, queued notes and running sequences. */
  stopAll(fadeMs = 0): void {
    this.audibleUntil = fadeMs > 0 ? performance.now() + fadeMs : 0;
    this.fadeSec = fadeMs / 1000;
    try {
      for (const stop of [...this.sequences]) stop();
      const ctx = this.ctx;
      if (!ctx) return;
      for (const v of [...this.voices]) this.killVoice(v);
    } finally {
      this.fadeSec = undefined;
    }
  }

  /**
   * The answer has been given: fade what the QUESTION started (running sequences such as Echo's pair, and
   * chord pads such as Snowman's hear chords) over `ms`. Single notes (the key just tapped) are left alone, and
   * the pace only counts sound scheduled from here on, so a question's own sound never delays the advance.
   */
  fadeAsk(ms = 80): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.fadeSec = ms / 1000;
    try {
      for (const stop of [...this.sequences]) stop();
      for (const v of [...this.voices]) if (v.voice === 'chord') this.killVoice(v);
    } finally {
      this.fadeSec = undefined;
    }
    const nowW = performance.now();
    let until = nowW + ms;
    for (const v of this.voices) until = Math.max(until, nowW + (Math.min(v.end, v.start + AUDIBLE_TAIL) - ctx.currentTime) * 1000);
    this.audibleUntil = until;
  }

  /** Fade out whatever is ringing now (e.g. the key the kid just tapped) over `ms`; notes scheduled later are untouched. */
  fadeOut(ms = 150): void {
    const ctx = this.ctx;
    if (!ctx) return;
    let faded = false;
    for (const v of [...this.voices]) {
      if (v.start > ctx.currentTime) continue;
      this.voices.delete(v);
      v.kill(ctx.currentTime, ms / 1000);
      faded = true;
    }
    // What is left to hear: the fade, plus anything scheduled for later (or a running sequence).
    if (faded && this.sequences.size === 0) {
      let until = performance.now() + ms;
      for (const v of this.voices) until = Math.max(until, performance.now() + (v.start - ctx.currentTime + AUDIBLE_TAIL) * 1000);
      this.audibleUntil = until;
    }
  }

  private killVoice(v: Voice): void {
    this.voices.delete(v);
    try {
      v.kill(this.ctx?.currentTime ?? 0, this.fadeSec);
    } catch {
      /* a dead context: nothing left to silence */
    }
  }

  /** Use the piano for these notes? Only when it is decoded for all of them. */
  private pianoFor(midis: readonly number[]): boolean {
    return !!this.sampler?.covers(midis);
  }

  /** Build one note's nodes. Returns null if the polyphony cap says to drop it. */
  private voiceAt(freq: number, t: number, duration: number, volume: number, kind: VoiceKind, piano: boolean): Voice | null {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return null;

    const now = ctx.currentTime;
    this.extendAudible(performance.now() + (t - now + Math.min(duration, AUDIBLE_TAIL)) * 1000);
    const live = [...this.voices].filter((v) => v.end > now);
    if (live.length >= MAX_VOICES) {
      const victim = pickVoiceToSteal(live, kind);
      if (victim < 0) return null;
      this.killVoice(live[victim]!);
    }

    const sampled = piano ? this.sampler?.play(ctx, master, freq, t, duration, volume) : null;
    if (sampled) {
      const voice: Voice = { start: t, end: t + duration, voice: kind, kill: (at, fadeSec) => sampled.kill(at, fadeSec) };
      this.voices.add(voice);
      sampled.onEnded = () => this.voices.delete(voice);
      return voice;
    }

    if (this.sampler) volume *= SYNTH_LEVEL; // match the piano's level
    const tb = TIMBRES[kind];
    const decayAt = Math.min(tb.decay, duration * 0.9);
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(volume, t + tb.attack);
    out.gain.exponentialRampToValueAtTime(volume * tb.sustain, t + decayAt);
    out.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(tb.ceil, freq * tb.open), t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * tb.close), t + duration);
    filter.connect(out).connect(master);
    const oscs: OscillatorNode[] = [];
    const gains: GainNode[] = [];
    tb.harmonics.forEach((level, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 0 && kind !== 'bass' ? 'triangle' : 'sine';
      osc.frequency.value = freq * (i + 1) * (1 + i * 0.0007); // slight inharmonicity, like real strings
      const g = ctx.createGain();
      g.gain.value = level;
      osc.connect(g).connect(filter);
      osc.start(t);
      osc.stop(t + duration + 0.05);
      oscs.push(osc);
      gains.push(g);
    });

    let cleanup: ReturnType<typeof setTimeout> | null = null;
    const teardown = () => {
      if (cleanup !== null) clearTimeout(cleanup);
      cleanup = null;
      this.voices.delete(voice);
      for (const o of oscs) o.disconnect();
      for (const g of gains) g.disconnect();
      filter.disconnect();
      out.disconnect();
    };
    const voice: Voice = {
      start: t,
      end: t + duration,
      voice: kind,
      kill: (at, fadeSec = 0.05) => {
        // Quick fade (no click), then the oscillators stop. A voice that never started may never fire
        // `onended`, so also disconnect after the fade on a timer.
        out.gain.cancelScheduledValues(at);
        out.gain.setTargetAtTime(0.0001, at, fadeSec <= 0.05 ? 0.008 : fadeSec / 5);
        for (const o of oscs) o.stop(at + fadeSec);
        cleanup ??= setTimeout(teardown, KILL_CLEANUP_MS + Math.max(0, fadeSec - 0.05) * 1000);
      },
    };
    this.voices.add(voice);
    oscs[0]!.onended = teardown;
    return voice;
  }
}
