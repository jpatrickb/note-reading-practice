// "Watch" mode of the sound check: start the app's real sound engine once, leave it running, and watch it
// (state changes, a frozen clock, the audio session, the page being hidden). When the sound dies, try the
// recoveries one by one, in place, without reloading, and say which one brought it back.

import { ClockWatcher, fmtNum, frozenAfterReturn } from './pure';
import { type Env, type Rig, closeRig, log, noteError, playReal, sessionType, sleep, unlockSynth, waitPiano, waitRunning, withTimeout } from './steps';

type Child = Node | string;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}

export function watchSection(refresh: () => void): HTMLElement {
  let rig: Rig | null = null;
  let raw: AudioContext | null = null;
  let watcher = new ClockWatcher(1500);
  let afterReturn = 'not checked yet (leave this page and come back)';
  const live = el('pre', { class: 'readout', 'data-hook': 'watch-live' }, 'Not watching yet.');
  const status = el('p', { class: 'status', role: 'status', 'data-hook': 'watch-status' });
  const tools = el('div', { 'data-hook': 'watch-tools', hidden: '' });
  const ask = el('div', { class: 'ask', 'data-hook': 'watch-ask', hidden: '' });

  const mkEnv = (e: Event): Env => ({ eventType: e.type, fact: (t) => log(`watch: ${t}`), status: (t) => (status.textContent = t) });
  const ctxNow = (): AudioContext | null => raw ?? rig?.ctx ?? null;

  const tick = () => {
    const ctx = ctxNow();
    if (!ctx) return;
    for (const line of watcher.feed(performance.now(), ctx.state, ctx.currentTime)) log(`watch: ${line}`);
    live.textContent = [
      `Watched context: ${ctx.state}${watcher.isFrozen ? '  (CLOCK FROZEN)' : ''}`,
      `Clock (currentTime): ${fmtNum(ctx.currentTime)}`,
      `audioSession: ${sessionType()}`,
      `Page: ${document.visibilityState}`,
      `Clock frozen after return: ${afterReturn}`,
      `App sound system replaced by the app: ${rig ? rig.synth.rebuilds : 0} time(s)`,
    ].join('\n');
  };
  // The scenario from the owner's iPad: the page is hidden, comes back, the context says 'running' and the clock is stuck.
  // Check it every time, by itself: read the clock over 400 ms a moment after the page is shown.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !ctxNow()) return;
    const ctx = ctxNow()!;
    const t0 = ctx.currentTime;
    const rebuilds0 = rig?.synth.rebuilds ?? 0;
    const w0 = performance.now();
    setTimeout(() => {
      const ctx2 = ctxNow();
      if (!ctx2) return;
      // If the app replaced its context meanwhile, the reading is of the new one: say so.
      const same = ctx2 === ctx;
      const r = same
        ? frozenAfterReturn({ state: ctx2.state, from: t0, to: ctx2.currentTime, ms: performance.now() - w0 })
        : { answer: 'unknown' as const, text: 'the app replaced the context before the clock could be read' };
      afterReturn = `${r.answer} (${r.text})`;
      log(`watch: clock frozen after return: ${r.answer}; ${r.text}; app rebuilds ${rebuilds0} -> ${rig?.synth.rebuilds ?? 0}`);
      refresh();
    }, 450);
  });
  let lastSession = '';
  setInterval(() => {
    tick();
    const s = sessionType();
    if (lastSession && s !== lastSession && ctxNow()) log(`watch: audioSession changed ${lastSession} -> ${s}`);
    lastSession = s;
    if (ctxNow()) refresh();
  }, 500);

  const play = async (what: string, env: Env) => {
    if (!rig) return;
    await sleep(300);
    env.fact(`${what}: context '${rig.ctx.state}', clock ${fmtNum(rig.ctx.currentTime)}; playing a note`);
    playReal(rig, env);
    ask.hidden = false;
    ask.replaceChildren(
      el('p', { class: 'q' }, `Did you hear it? (${what})`),
      ...(['yes', 'no'] as const).map((a) => {
        const b = el('button', { type: 'button', class: `big ${a}`, 'data-hook': `watch-${a}` }, a === 'yes' ? 'Yes' : 'No');
        b.addEventListener('click', () => {
          log(`watch: RESULT ${what}: ${a === 'yes' ? 'HEARD' : 'NOT HEARD'}`);
          ask.hidden = true;
          refresh();
        });
        return b;
      }),
    );
  };

  /** One recovery button. The action's first step runs synchronously inside the tap. */
  const recovery = (id: string, label: string, help: string, action: (env: Env) => Promise<void>): HTMLElement => {
    const b = el('button', { type: 'button', class: 'big', 'data-hook': `watch-${id}` }, label);
    b.addEventListener('click', (e) => {
      const env = mkEnv(e);
      ask.hidden = true;
      status.textContent = `${label}...`;
      log(`watch: TRY ${label} (gesture ${e.type}; context '${ctxNow()?.state ?? 'none'}', clock ${fmtNum(ctxNow()?.currentTime)}, audioSession '${sessionType()}')`);
      action(env).then(
        async () => {
          status.textContent = 'Done. Listen.';
          await play(label, env);
        },
        (err) => {
          status.textContent = `That failed: ${noteError(`watch ${id}`, err)}`;
        },
      );
    });
    return el('div', { class: 'rec' }, b, el('p', { class: 'plain' }, help));
  };

  const timed = async (what: string, p: Promise<unknown>, env: Env) => {
    const r = await withTimeout(p.then(() => 'ok'), 2000).catch((e: unknown) => `rejected: ${noteError(what, e)}`);
    env.fact(`${what}: ${r === 'timeout' ? 'did not settle in 2 s' : r}`);
  };

  const start = el('button', { type: 'button', class: 'big play', 'data-hook': 'watch-start' }, 'Start watching');
  start.addEventListener('click', (e) => {
    const env = mkEnv(e);
    start.disabled = true;
    status.textContent = 'Starting the app sound...';
    watcher = new ClockWatcher(1500);
    try {
      rig = unlockSynth(env, 'watch', true, undefined, true);
    } catch (err) {
      status.textContent = `Could not start: ${noteError('watch start', err)}`;
      start.disabled = false;
      return;
    }
    tools.hidden = false;
    void (async () => {
      await waitRunning(rig!.ctx, 2000);
      await waitPiano(rig!, env, 8000);
      status.textContent = 'Watching. Use the app or leave this page and come back. When the sound stops, try the buttons below in order.';
      log('watch: started; the log now records every change');
    })().catch((err) => (status.textContent = `Could not start: ${noteError('watch start', err)}`));
  });

  tools.append(
    el('p', { class: 'q' }, 'Play a note any time to check. When it goes quiet, try these in order, and answer after each:'),
    recovery('note', 'Play a note', 'Just a note, with no repair, as a kid tapping an answer would.', async () => {}),
    recovery('resume', '1. Resume', 'Asks the sound system to continue.', async (env) => {
      await timed('resume()', Promise.resolve(rig!.ctx.resume()), env);
    }),
    recovery('suspend', '2. Suspend, then resume', 'Stops the sound system and starts it again.', async (env) => {
      await timed('suspend()', Promise.resolve(rig!.ctx.suspend()), env);
      await timed('resume()', Promise.resolve(rig!.ctx.resume()), env);
    }),
    recovery('session', '3. Reset the audio mode', "Sets the page's audio mode to 'auto' and back to 'playback', then resumes.", async (env) => {
      const s = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
      if (!s) return env.fact('audioSession not supported');
      s.type = 'auto';
      s.type = 'playback';
      env.fact(`audioSession now '${sessionType()}'`);
      await timed('resume()', Promise.resolve(rig!.ctx.resume()), env);
    }),
    recovery('newctx', '4. Build a new sound system', 'Makes a brand-new Web Audio context and plays a plain tone on it.', async (env) => {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error('no AudioContext');
      const old = raw;
      raw = new Ctor();
      raw.addEventListener('statechange', () => log(`watch: new context state -> ${raw?.state}`));
      watcher = new ClockWatcher(1500);
      if (old) void old.close().catch(() => {});
      await timed('resume() on the new context', Promise.resolve(raw.resume()), env);
      const t = raw.currentTime + 0.05;
      const osc = raw.createOscillator();
      const g = raw.createGain();
      g.gain.setValueAtTime(0.25, t);
      g.gain.linearRampToValueAtTime(0, t + 1);
      osc.connect(g).connect(raw.destination);
      osc.start(t);
      osc.stop(t + 1.05);
      env.fact(`new context '${raw.state}', plain tone started (the app's own engine is not used for this one)`);
    }),
    recovery('newsynth', '5. Build a new app sound engine', "Throws away the app's sound engine and makes a new one, as if the page had just started.", async (env) => {
      if (rig) closeRig(rig);
      if (raw) void raw.close().catch(() => {});
      raw = null;
      rig = unlockSynth(env, 'watch (new engine)', true, undefined, true);
      watcher = new ClockWatcher(1500);
      await waitRunning(rig.ctx, 2000);
      await waitPiano(rig, env, 8000);
    }),
  );

  return el(
    'section',
    { class: 'card', 'data-hook': 'watch-card' },
    el('h2', {}, 'Watch mode'),
    el('p', { class: 'plain' }, 'Use this when the sound has stopped working and a reload fixes it. It starts the game\'s sound, writes down every change with the time, and lets you try each repair without reloading. Copy results afterwards: the log goes with it.'),
    start,
    status,
    live,
    tools,
    ask,
    el('p', { class: 'plain' }, 'Everything it sees is in the Log at the bottom of the page.'),
  );
}
