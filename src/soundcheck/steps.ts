// The numbered sound tests of sound-check.html. Each one builds its OWN audio setup inside the tap that
// started it, so one failure cannot hide another. The app's own audio code is imported (as separate
// copies, see vite.config.ts) and is not changed. Nothing here is sent anywhere.

import { Sampler, type SampleManifest } from '../audio/sampler';
import { SilentSwitchKeepAlive } from '../audio/silentSwitch';
import { Synth } from '../audio/synth';
import { beepWav, fmtNum, frozenAfterReturn, nearestSample, wavDataUri } from './pure';

/** What the page shows live and what the report copies. */
export interface Probe {
  label: string;
  ctx: AudioContext;
  created: string;
  afterResume: string;
  resume: string;
  advanced: string;
  baseLatency: string;
  outputLatency: string;
  sampleRate: string;
}

export const diag = {
  t0: performance.now(),
  probe: null as Probe | null,
  errors: [] as string[],
  lines: [] as string[],
  gestures: {} as Record<string, number>,
  lastGesture: 'none yet',
  hideShow: 0,
  sampler: { manifest: 'not tried', ok: 0, failed: 0, decoded: 0, total: 0, errors: [] as string[] },
  cleanups: [] as (() => void)[],
};

export function log(msg: string): void {
  diag.lines.push(`+${((performance.now() - diag.t0) / 1000).toFixed(1)}s ${msg}`);
  if (diag.lines.length > 300) diag.lines.shift();
}

export function noteError(where: string, e: unknown): string {
  const text = `${where}: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
  diag.errors.push(text);
  log(`ERROR ${text}`);
  return text;
}

export function runCleanups(): void {
  for (const fn of diag.cleanups.splice(0)) {
    try {
      fn();
    } catch (e) {
      noteError('cleanup', e);
    }
  }
}

export interface Env {
  /** The gesture event that started this step (click, ...). */
  eventType: string;
  fact(text: string): void;
  status(text: string): void;
}

export interface FollowUp {
  text: string;
  label: string;
  /** When set, the button stays disabled until this returns true. */
  ready?: () => boolean;
  run(env: Env): Promise<void>;
}

export interface Step {
  id: number;
  title: string;
  plain: string;
  run(env: Env): Promise<FollowUp | void>;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | 'timeout'> => Promise.race([p, sleep(ms).then(() => 'timeout' as const)]);

// ---- audioSession --------------------------------------------------------------------------------

type Session = { type: string };
const session = (): Session | undefined => (navigator as unknown as { audioSession?: Session }).audioSession;
export const sessionType = (): string => {
  try {
    const s = session();
    return s ? String(s.type) : 'not supported';
  } catch (e) {
    return `error: ${String(e)}`;
  }
};
export function setSession(type: string, env: Env): void {
  const s = session();
  if (!s) return env.fact(`audioSession not supported (cannot set '${type}')`);
  try {
    s.type = type;
    env.fact(`audioSession.type set to '${type}' (reads back '${s.type}')`);
  } catch (e) {
    env.fact(`audioSession set failed: ${noteError('audioSession', e)}`);
  }
}
function resetSession(env: Env): void {
  const s = session();
  if (!s) return;
  const was = sessionType();
  try {
    s.type = 'auto';
  } catch (e) {
    noteError('audioSession reset', e);
  }
  env.fact(`audioSession was '${was}' at start, reset to 'auto' so earlier tests do not leak into this one`);
}

// ---- contexts ------------------------------------------------------------------------------------

/** Create a context. Call it synchronously inside the tap. */
export function newContext(label: string, env: Env): AudioContext {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error('This browser has no AudioContext');
  const ctx = new Ctor();
  attach(ctx, label, env);
  diag.cleanups.push(() => void ctx.close().catch(() => {}));
  return ctx;
}

function attach(ctx: AudioContext, label: string, env: Env): Probe {
  const p: Probe = {
    label,
    ctx,
    created: ctx.state,
    afterResume: 'not yet',
    resume: 'not yet',
    advanced: 'not yet',
    baseLatency: fmtNum(ctx.baseLatency),
    outputLatency: fmtNum((ctx as unknown as { outputLatency?: number }).outputLatency),
    sampleRate: String(ctx.sampleRate),
  };
  diag.probe = p;
  ctx.addEventListener('statechange', () => log(`${label}: context state -> ${ctx.state}`));
  env.fact(`context created, state '${ctx.state}', sampleRate ${ctx.sampleRate}`);
  log(`${label}: context created, state '${ctx.state}'`);
  return p;
}

/** resume(), then check the clock moves. The resume promise can hang on iOS, so it is timed out. */
export async function startContext(ctx: AudioContext, env: Env): Promise<void> {
  const p = diag.probe!;
  let result = 'resolved';
  try {
    const r = await withTimeout(Promise.resolve(ctx.resume()), 2000);
    if (r === 'timeout') result = 'did not settle in 2 s';
  } catch (e) {
    result = `rejected: ${noteError('resume', e)}`;
  }
  p.resume = result;
  p.afterResume = ctx.state;
  const t = ctx.currentTime;
  await sleep(300);
  p.advanced = ctx.currentTime > t ? `yes (${fmtNum(t)} -> ${fmtNum(ctx.currentTime)})` : `NO, stuck at ${fmtNum(t)}`;
  p.baseLatency = fmtNum(ctx.baseLatency);
  p.outputLatency = fmtNum((ctx as unknown as { outputLatency?: number }).outputLatency);
  env.fact(`state before resume '${p.created}', after '${p.afterResume}' (resume ${result}); clock advanced: ${p.advanced}`);
}

export function tone(ctx: AudioContext, dest: AudioNode, freq = 440, secs = 1): void {
  const t = ctx.currentTime + 0.05;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
  g.gain.setValueAtTime(0.3, t + secs - 0.1);
  g.gain.exponentialRampToValueAtTime(0.0001, t + secs);
  osc.connect(g).connect(dest);
  osc.start(t);
  osc.stop(t + secs + 0.02);
}

/** Same numbers as the app's master limiter (src/audio/synth.ts LIMITER, not exported there). */
function appLimiter(ctx: AudioContext): DynamicsCompressorNode {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = -6;
  c.knee.value = 6;
  c.ratio.value = 12;
  c.attack.value = 0.003;
  c.release.value = 0.15;
  c.connect(ctx.destination);
  return c;
}

// ---- samples -------------------------------------------------------------------------------------

const sampleBase = () => new URL('audio/piano/', document.baseURI).href;

async function trackedFetch(url: string): Promise<Response> {
  const s = diag.sampler;
  try {
    const r = await fetch(url);
    if (url.endsWith('manifest.json')) s.manifest = `HTTP ${r.status}`;
    else if (r.ok) s.ok++;
    else {
      s.failed++;
      if (s.errors.length < 5) s.errors.push(`${url.split('/').pop()}: HTTP ${r.status}`);
    }
    return r;
  } catch (e) {
    if (url.endsWith('manifest.json')) s.manifest = `failed: ${String(e)}`;
    else s.failed++;
    if (s.errors.length < 5) s.errors.push(`${url.split('/').pop()}: ${String(e)}`);
    throw e;
  }
}

function decode(ctx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  const real = new Promise<AudioBuffer>((resolve, reject) => {
    const p = ctx.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined;
    p?.then?.(resolve, reject);
  });
  // Some browsers never answer; do not hang the test.
  return withTimeout(real, 10_000).then((r) => {
    if (r === 'timeout') throw new Error('decodeAudioData did not answer in 10 s');
    return r;
  });
}

// ---- real Synth ----------------------------------------------------------------------------------

/** Close functions of rigs kept past the next test (the watch page's). */
const closers = new WeakMap<Synth, () => void>();
export const closeRig = (r: Rig): void => closers.get(r.synth)?.();

export interface Rig {
  synth: Synth;
  sampler: Sampler | null;
  keepAlive: SilentSwitchKeepAlive;
  ctx: AudioContext;
}

const synthCtx = (s: Synth) => (s as unknown as { ctx: AudioContext | null }).ctx;

/** The app's Synth, unlocked inside the tap exactly as the app does (Synth.unlock). */
export function unlockSynth(env: Env, label: string, withSampler: boolean, idleMs?: number, keep = false): Rig {
  const keepAlive = new SilentSwitchKeepAlive(idleMs ? { idleMs } : {});
  const sampler = withSampler ? new Sampler({ fetchFn: trackedFetch }) : null;
  const synth = new Synth({ sampler, keepAlive });
  synth.unlock(env.eventType); // the app passes the event type, so a broken context can be replaced at an activating tap
  const ctx = synthCtx(synth);
  if (!ctx) throw new Error('Synth.unlock() made no AudioContext');
  attach(ctx, label, env);
  // As in the app: tell the Synth when the page comes back, so it checks the clock then.
  const onShown = () => {
    if (document.visibilityState === 'visible') synth.pageShown();
  };
  document.addEventListener('visibilitychange', onShown);
  const close = () => {
    document.removeEventListener('visibilitychange', onShown);
    synth.stopAll();
    keepAlive.stop();
    void (synthCtx(synth) ?? ctx).close().catch(() => {});
  };
  if (keep) closers.set(synth, close);
  else diag.cleanups.push(close);
  env.fact(`after Synth.unlock(): keep-alive active ${keepAlive.active}, audioSession '${sessionType()}'`);
  // `ctx` is always the Synth's current context: the Synth may replace a broken one.
  return { synth, sampler, keepAlive, get ctx() { return synthCtx(synth) ?? ctx; } };
}

export async function waitRunning(ctx: AudioContext, ms: number): Promise<void> {
  const end = performance.now() + ms;
  while (ctx.state !== 'running' && performance.now() < end) await sleep(50);
  const p = diag.probe!;
  p.afterResume = ctx.state;
  const t = ctx.currentTime;
  await sleep(250);
  p.advanced = ctx.currentTime > t ? `yes (${fmtNum(t)} -> ${fmtNum(ctx.currentTime)})` : `NO, stuck at ${fmtNum(t)}`;
  p.baseLatency = fmtNum(ctx.baseLatency);
  p.outputLatency = fmtNum((ctx as unknown as { outputLatency?: number }).outputLatency);
}

export async function waitPiano(rig: Rig, env: Env, ms: number): Promise<void> {
  const end = performance.now() + ms;
  const s = diag.sampler;
  const count = () => ((rig.sampler as unknown as { buffers: Map<number, unknown> }).buffers.size);
  while (!rig.sampler!.ready && performance.now() < end) {
    env.status(`Loading piano sounds... ${count()} ready`);
    await sleep(200);
  }
  await sleep(rig.sampler!.ready ? 600 : 0); // let a few more decode (the core range is first)
  s.decoded = count();
  env.fact(`piano samples: manifest ${s.manifest}, ${s.decoded} decoded, ${s.failed} failed${s.errors.length ? `, errors: ${s.errors.join('; ')}` : ''}`);
}

export function playReal(rig: Rig, env: Env): void {
  const { synth, ctx, sampler, keepAlive } = rig;
  const piano = !!sampler?.covers([60]);
  env.fact(`note C4 requested with context '${ctx.state}', piano used: ${piano ? 'yes (sample)' : 'no (oscillators)'}`);
  synth.note(261.63, 0, 1.0, 0.35);
  env.fact(`after Synth.note(): pendingMs ${Math.round(synth.pendingMs())}, keep-alive active ${keepAlive.active}, audioSession '${sessionType()}'`);
}

// ---- the steps -----------------------------------------------------------------------------------

export const STEPS: Step[] = [
  {
    id: 1,
    title: 'Plain audio element beep',
    plain: 'The most basic web sound: a beep from an HTML audio player.',
    async run(env) {
      const a = new Audio();
      a.setAttribute('playsinline', '');
      a.src = wavDataUri(beepWav(440, 1));
      diag.cleanups.push(() => {
        a.pause();
        a.removeAttribute('src');
      });
      a.addEventListener('error', () => log(`audio element error code ${a.error?.code}`));
      a.addEventListener('ended', () => log('audio element ended'));
      const played = await withTimeout(Promise.resolve(a.play()).then(() => 'ok'), 3000);
      env.fact(played === 'timeout' ? 'audio element play() did not settle in 3 s (the browser kept it pending)' : 'audio element play() accepted');
      await sleep(500);
      env.fact(`audio element position after 0.5 s: ${fmtNum(a.currentTime)} (paused: ${a.paused})`);
      await sleep(700);
    },
  },
  {
    id: 2,
    title: 'Web Audio, straight to the speakers',
    plain: 'A tone made with Web Audio. No audio-session setting.',
    async run(env) {
      const ctx = newContext('test 2', env);
      await startContext(ctx, env);
      tone(ctx, ctx.destination);
      await sleep(1200);
    },
  },
  {
    id: 3,
    title: 'Web Audio, playback mode set BEFORE',
    plain: "Same tone, but the page's audio mode is set to 'playback' before the sound system starts.",
    async run(env) {
      setSession('playback', env);
      const ctx = newContext('test 3', env);
      await startContext(ctx, env);
      tone(ctx, ctx.destination);
      await sleep(1200);
    },
  },
  {
    id: 4,
    title: 'Web Audio, playback mode set AFTER',
    plain: "Same tone, with 'playback' set right after the sound system starts (what the app does today).",
    async run(env) {
      const ctx = newContext('test 4', env);
      setSession('playback', env);
      await startContext(ctx, env);
      tone(ctx, ctx.destination);
      await sleep(1200);
    },
  },
  {
    id: 5,
    title: 'Tone through the app limiter',
    plain: "The tone goes through the same volume limiter the app uses.",
    async run(env) {
      const ctx = newContext('test 5', env);
      await startContext(ctx, env);
      tone(ctx, appLimiter(ctx));
      await sleep(1200);
    },
  },
  {
    id: 6,
    title: 'A piano sample, no limiter',
    plain: 'One recorded piano note, decoded and played directly.',
    async run(env) {
      const ctx = newContext('test 6', env);
      env.status('Loading a piano note...');
      const res = await trackedFetch(sampleBase() + 'manifest.json');
      if (!res.ok) throw new Error(`manifest HTTP ${res.status}`);
      const manifest = (await res.json()) as SampleManifest;
      const s = nearestSample(manifest.samples, 60);
      if (!s) throw new Error('manifest has no samples');
      const r = await trackedFetch(sampleBase() + s.file);
      if (!r.ok) throw new Error(`${s.file} HTTP ${r.status}`);
      const buf = await decode(ctx, await r.arrayBuffer());
      env.fact(`decoded ${s.file}: ${fmtNum(buf.duration, 1)} s, ${buf.sampleRate} Hz`);
      await startContext(ctx, env);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = 0.8;
      src.connect(g).connect(ctx.destination);
      src.start();
      src.stop(ctx.currentTime + 1.2);
      await sleep(1300);
    },
  },
  {
    id: 7,
    title: "The app's real sound, piano off",
    plain: "The app's own sound engine (Synth), playing its built-in tone instead of the piano.",
    async run(env) {
      const rig = unlockSynth(env, 'test 7', false);
      await waitRunning(rig.ctx, 2000);
      env.fact(`context '${rig.ctx.state}' after unlock`);
      playReal(rig, env);
      await sleep(1300);
    },
  },
  {
    id: 8,
    title: "The app's real sound, piano on",
    plain: "The app's own sound engine with the piano samples, as in the game.",
    async run(env) {
      const rig = unlockSynth(env, 'test 8', true);
      await waitRunning(rig.ctx, 2000);
      await waitPiano(rig, env, 8000);
      playReal(rig, env);
      await sleep(1300);
    },
  },
  {
    id: 9,
    title: "The app's sound after being idle",
    plain: "The game lets go of the sound after 30 seconds of quiet (sped up to 2). Then a new tap plays a note.",
    async run(env) {
      const rig = unlockSynth(env, 'test 9', true, 1500);
      await waitRunning(rig.ctx, 2000);
      await waitPiano(rig, env, 8000);
      env.status('Waiting 3 seconds for the idle release...');
      await sleep(3000);
      env.fact(`after idle: keep-alive active ${rig.keepAlive.active}, audioSession '${sessionType()}', context '${rig.ctx.state}'`);
      return {
        text: 'Now tap the button to play a note, as a kid tapping an answer would.',
        label: 'Tap to play the note',
        run: async (env2) => {
          rig.synth.unlock(); // what the app does on every gesture
          await waitRunning(rig.ctx, 1500);
          env2.fact(`gesture ${env2.eventType}: context '${rig.ctx.state}'`);
          playReal(rig, env2);
          await sleep(1300);
        },
      };
    },
  },
  {
    id: 10,
    title: "The app's sound after leaving the page",
    plain: 'Start the app sound, leave this page for a few seconds, come back, then tap to play a note. This uses the app\'s own repair: if the sound system froze while you were away, the tap replaces it.',
    async run(env) {
      const rig = unlockSynth(env, 'test 10', true);
      await waitRunning(rig.ctx, 2000);
      await waitPiano(rig, env, 8000);
      const before = diag.hideShow;
      // The clock is read from the moment the page returns, on the context as it was, BEFORE the tap and the app's repair.
      const ret: { ctx: AudioContext | null; t0: number; w0: number } = { ctx: null, t0: 0, w0: 0 };
      const onBack = () => {
        if (document.visibilityState !== 'visible') return;
        ret.ctx = rig.ctx;
        ret.t0 = rig.ctx.currentTime;
        ret.w0 = performance.now();
      };
      document.addEventListener('visibilitychange', onBack);
      diag.cleanups.push(() => document.removeEventListener('visibilitychange', onBack));
      env.status('Now press the Home button (or switch to another app), wait 5 seconds, and come back here.');
      return {
        text: 'Leave this page (Home button or another app) for 5 seconds, then come back. Wait a second, then tap the button below (it turns on when you are back).',
        label: 'Tap to play the note',
        ready: () => diag.hideShow > before,
        run: async (env2) => {
          const first = rig.ctx;
          // 1. Before anything: did the clock freeze while we were away? (the read happened between coming back and this tap)
          const reading =
            ret.ctx === first
              ? frozenAfterReturn({ state: first.state, from: ret.t0, to: first.currentTime, ms: performance.now() - ret.w0 })
              : { answer: 'unknown' as const, text: 'no reading was taken between coming back and the tap' };
          env2.fact(`clock frozen after return: ${reading.answer} (${reading.text}; read before the tap, on the original context)`);
          env2.fact(`after returning: context '${first.state}', keep-alive active ${rig.keepAlive.active}, audioSession '${sessionType()}', app rebuilds so far ${rig.synth.rebuilds}`);
          // 2. The app's own path: the tap goes to Synth.unlock with its event type, then the note is requested at once.
          const rebuilds0 = rig.synth.rebuilds;
          rig.synth.unlock(env2.eventType);
          const rebuilt = rig.synth.rebuilds > rebuilds0 || rig.ctx !== first;
          env2.fact(`the app's action: rebuilt: ${rebuilt ? 'yes (the sound system was replaced in this tap)' : 'no'}`);
          playReal(rig, env2);
          await sleep(1300);
          env2.fact(`RETURN CHECK: frozen=${reading.answer}; rebuilt=${rebuilt ? 'yes' : 'no'} (gesture ${env2.eventType}, context '${rig.ctx.state}', app rebuilds ${rig.synth.rebuilds}). Now answer: heard or not heard.`);
        },
      };
    },
  },
];

/** Run a step's first phase with the shared prologue (clean up the last test, reset the audio session). */
export async function runStep(step: Step, env: Env): Promise<FollowUp | void> {
  runCleanups();
  resetSession(env);
  return step.run(env);
}
