// Sound check (sound-check.html): a page the owner opens on an iPad to find out why there is no sound.
// Numbered tests, a live readout, and a short report to paste back. Nothing is sent anywhere: no
// network calls except the page's own files and the piano samples, and results stay on screen.

import './sound-check.css';
import { SETUP_QUESTIONS, type Answer, type Setup, type StepResult, formatReport, parseSwVersion, patternNote, readMuted, summaryLines } from './pure';
import { type Env, type FollowUp, STEPS, type Step, diag, log, noteError, runStep, sessionType } from './steps';

const COMMIT = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'unknown';

type Child = Node | string | null | undefined | false;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k) e.append(k);
  return e;
}

const setup: Partial<Setup> = {};
const results: StepResult[] = STEPS.map((s) => ({ id: s.id, title: s.title, answer: null, error: '', facts: [] }));
let swVersion = 'checking...';
let swState = 'checking...';

// ---- live readout --------------------------------------------------------------------------------

function standalone(): string {
  const nav = navigator as unknown as { standalone?: boolean };
  const dm = typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches;
  return nav.standalone || dm ? 'home-screen app (standalone)' : 'Safari / browser tab';
}

function readSetting(): string {
  try {
    return readMuted(localStorage.getItem('nrp:v1:settings'));
  } catch (e) {
    return `cannot read (${String(e)})`;
  }
}

function readoutLines(): string[] {
  const nav = navigator as unknown as { userActivation?: { isActive: boolean; hasBeenActive: boolean }; audioSession?: unknown };
  const p = diag.probe;
  const s = diag.sampler;
  const gestures = Object.entries(diag.gestures).map(([k, n]) => `${k} x${n}`).join(', ') || 'none yet';
  return [
    `Build: ${COMMIT}`,
    `Service worker: ${swState}; version ${swVersion}`,
    `Device: ${navigator.userAgent}`,
    `Platform: ${navigator.platform}; touch points: ${navigator.maxTouchPoints}`,
    `Opened as: ${standalone()}`,
    `Page visible: ${document.visibilityState}; left and returned ${diag.hideShow} time(s)`,
    `User activation: ${nav.userActivation ? `active now ${nav.userActivation.isActive}, ever ${nav.userActivation.hasBeenActive}` : 'not reported'}`,
    `audioSession: ${nav.audioSession ? `supported, type '${sessionType()}'` : 'not supported'}`,
    `App's saved setting: ${readSetting()}`,
    `Last test context (${p?.label ?? 'none'}): now '${p?.ctx.state ?? 'n/a'}'`,
    `  state at creation '${p?.created ?? 'n/a'}', after resume '${p?.afterResume ?? 'n/a'}' (resume ${p?.resume ?? 'n/a'})`,
    `  clock advanced: ${p?.advanced ?? 'n/a'}; base latency ${p?.baseLatency ?? 'n/a'}; output latency ${p?.outputLatency ?? 'n/a'}; sample rate ${p?.sampleRate ?? 'n/a'}`,
    `Piano samples: manifest ${s.manifest}; fetched ok ${s.ok}, failed ${s.failed}; decoded ${s.decoded}${s.errors.length ? `; errors: ${s.errors.join('; ')}` : ''}`,
    `Gesture events seen: ${gestures}; last: ${diag.lastGesture}`,
    `Errors: ${diag.errors.length ? diag.errors.join(' | ') : 'none'}`,
  ];
}

const reportText = () => formatReport({ commit: COMMIT, when: new Date().toISOString(), setup, results, readout: readoutLines(), log: diag.lines });

// ---- page ----------------------------------------------------------------------------------------

const readoutEl = el('pre', { class: 'readout', 'data-hook': 'readout' });
const logEl = el('pre', { class: 'readout log', 'data-hook': 'log' });
const summaryEl = el('div', { class: 'summary', 'data-hook': 'summary' });
const reportEl = el('textarea', { class: 'report', readonly: '', rows: '12', 'data-hook': 'report', 'aria-label': 'Results text' });
const copyStatus = el('p', { class: 'copy-status', 'data-hook': 'copy-status', role: 'status' });

function refresh(): void {
  const text = readoutLines().join('\n');
  if (readoutEl.textContent !== text) readoutEl.textContent = text;
  const lg = diag.lines.slice(-60).join('\n');
  if (logEl.textContent !== lg) logEl.textContent = lg;
  summaryEl.replaceChildren(
    ...summaryLines(results).map((line, i) => el('p', { class: `sum ${results[i]!.answer ?? 'none'}` }, line)),
    el('p', { class: 'sum-note' }, patternNote(results)),
    el('p', { class: 'sum-note' }, SETUP_QUESTIONS.map((q) => `${q.question} ${setup[q.key] ?? '?'}`).join('  |  ')),
    el('p', { class: 'sum-note' }, `Build ${COMMIT}`),
  );
}

function setupSection(): HTMLElement {
  const sec = el('section', { class: 'card' }, el('h2', {}, 'First, tell us'));
  for (const q of SETUP_QUESTIONS) {
    const row = el('div', { class: 'choices', role: 'group', 'aria-label': q.question });
    for (const c of q.choices) {
      const b = el('button', { type: 'button', class: 'choice', 'aria-pressed': 'false', 'data-hook': `setup-${q.key}` }, c);
      b.addEventListener('click', () => {
        setup[q.key] = c;
        for (const x of row.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
        refresh();
      });
      row.append(b);
    }
    sec.append(el('p', { class: 'q' }, q.question), row);
  }
  return sec;
}

function stepCard(step: Step, result: StepResult): HTMLElement {
  const status = el('p', { class: 'status', role: 'status', 'data-hook': 'status' });
  const errorEl = el('p', { class: 'error', 'data-hook': 'error' });
  const play = el('button', { type: 'button', class: 'big play', 'data-hook': `play-${step.id}` }, `Play test ${step.id}`);
  const ask = el('div', { class: 'ask', hidden: '', 'data-hook': `ask-${step.id}` });
  const follow = el('div', { class: 'ask', hidden: '', 'data-hook': `follow-${step.id}` });
  const card = el('section', { class: 'card step', 'data-step': String(step.id) });
  const badge = el('span', { class: 'badge' }, 'not tried');
  card.append(
    el('h2', {}, el('span', { class: 'num' }, String(step.id)), step.title, badge),
    el('p', { class: 'plain' }, step.plain),
    play,
    status,
    follow,
    ask,
    errorEl,
  );

  const mkEnv = (e: Event): Env => ({
    eventType: e.type,
    fact: (t) => {
      result.facts.push(t);
      log(`test ${step.id}: ${t}`);
    },
    status: (t) => (status.textContent = t),
  });
  const setAnswer = (a: Answer) => {
    result.answer = a;
    badge.textContent = a === 'yes' ? 'HEARD' : a === 'no' ? 'NOT HEARD' : a === 'skipped' ? 'skipped' : 'not tried';
    badge.className = `badge ${a ?? ''}`;
    ask.hidden = true;
    follow.hidden = true;
    status.textContent = a === 'skipped' ? 'Skipped.' : 'Answer saved. You can play it again.';
    play.disabled = false;
    refresh();
  };
  const showAsk = () => {
    status.textContent = '';
    ask.hidden = false;
    ask.replaceChildren(
      el('p', { class: 'q' }, 'Did you hear it?'),
      ...(['yes', 'no'] as const).map((a) => {
        const b = el('button', { type: 'button', class: `big ${a}`, 'data-hook': `${a}-${step.id}` }, a === 'yes' ? 'Yes' : 'No');
        b.addEventListener('click', () => setAnswer(a));
        return b;
      }),
    );
  };
  const guard = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      result.error = noteError(`test ${step.id}`, e);
      errorEl.textContent = `Something went wrong: ${result.error}`;
    }
  };
  const showFollow = (f: FollowUp) => {
    status.textContent = '';
    follow.hidden = false;
    const go = el('button', { type: 'button', class: 'big', 'data-hook': `follow-go-${step.id}` }, f.label) as HTMLButtonElement;
    const skip = el('button', { type: 'button', class: 'small', 'data-hook': `skip-${step.id}` }, 'Skip this one');
    const tick = setInterval(() => {
      go.disabled = f.ready ? !f.ready() : false;
      refresh();
    }, 300);
    go.disabled = f.ready ? !f.ready() : false;
    const done = () => clearInterval(tick);
    go.addEventListener('click', (e) => {
      done();
      follow.hidden = true;
      go.disabled = true;
      status.textContent = 'Playing... listen.';
      void guard(() => f.run(mkEnv(e))).then(showAsk);
    });
    skip.addEventListener('click', () => {
      done();
      setAnswer('skipped');
    });
    follow.replaceChildren(el('p', { class: 'q' }, f.text), go, skip);
  };

  play.addEventListener('click', (e) => {
    result.error = '';
    result.facts = [];
    errorEl.textContent = '';
    ask.hidden = true;
    follow.hidden = true;
    play.disabled = true;
    status.textContent = 'Playing... listen.';
    diag.lastGesture = `${e.type} (test ${step.id})`;
    // The audio setup must start synchronously inside this tap: runStep is called here, not after an await.
    let started: Promise<FollowUp | void>;
    try {
      started = runStep(step, mkEnv(e));
    } catch (err) {
      started = Promise.reject(err);
    }
    void started.then(
      (f) => {
        play.disabled = false;
        if (f) showFollow(f);
        else showAsk();
        refresh();
      },
      (err) => {
        result.error = noteError(`test ${step.id}`, err);
        errorEl.textContent = `Something went wrong: ${result.error}`;
        play.disabled = false;
        showAsk();
        refresh();
      },
    );
  });
  return card;
}

async function copyResults(): Promise<void> {
  const text = reportText();
  reportEl.value = text;
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch (e) {
    log(`clipboard API failed: ${String(e)}`);
  }
  if (!ok) {
    try {
      reportEl.select();
      reportEl.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
  }
  copyStatus.textContent = ok ? 'Copied. Paste it into your message to us.' : 'Could not copy by itself. Touch and hold the text box, choose Select All, then Copy.';
  refresh();
}

function resultsSection(): HTMLElement {
  const copy = el('button', { type: 'button', class: 'big copy', 'data-hook': 'copy' }, 'Copy results');
  copy.addEventListener('click', () => void copyResults());
  return el('section', { class: 'card' }, el('h2', {}, 'Results'), el('p', { class: 'plain' }, 'Take a photo of this box, or tap Copy and paste it to us.'), summaryEl, copy, copyStatus, reportEl);
}

function build(): void {
  const app = document.getElementById('app')!;
  app.append(
    el('h1', {}, 'Sound check'),
    el('p', { class: 'plain' }, 'Do the tests in order. Keep the iPad volume up. Nothing you do here is sent anywhere.'),
    setupSection(),
    ...STEPS.map((s, i) => stepCard(s, results[i]!)),
    resultsSection(),
    el('section', { class: 'card' }, el('h2', {}, 'What this device says'), readoutEl),
    el('section', { class: 'card' }, el('h2', {}, 'Log'), logEl),
    el('p', { class: 'foot' }, `Build ${COMMIT}`),
  );
}

function watch(): void {
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'click']) {
    document.addEventListener(
      type,
      () => {
        diag.gestures[type] = (diag.gestures[type] ?? 0) + 1;
        diag.lastGesture = type;
      },
      { capture: true },
    );
  }
  let hidden = false;
  document.addEventListener('visibilitychange', () => {
    log(`page ${document.visibilityState}`);
    if (document.visibilityState === 'hidden') hidden = true;
    else if (hidden) {
      hidden = false;
      diag.hideShow++;
    }
  });
  window.addEventListener('error', (e) => noteError('window error', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => noteError('unhandled rejection', e.reason));
}

async function lookAtServiceWorker(): Promise<void> {
  try {
    if (!('serviceWorker' in navigator)) {
      swState = 'not supported';
      swVersion = 'n/a';
      return;
    }
    const reg = await navigator.serviceWorker.getRegistration();
    swState = reg ? `registered, ${reg.active ? 'active' : 'no active worker'}, ${navigator.serviceWorker.controller ? 'controls this page' : 'not controlling this page'}` : 'none registered';
    const res = await fetch(new URL('sw.js', document.baseURI).href, { cache: 'no-store' });
    swVersion = res.ok ? (parseSwVersion(await res.text()) ?? 'not found in sw.js') : `HTTP ${res.status}`;
  } catch (e) {
    swVersion = `cannot read (${String(e)})`;
  }
}

try {
  watch();
  build();
  refresh();
  setInterval(refresh, 1000);
  void lookAtServiceWorker().then(refresh);
  log(`sound check started, build ${COMMIT}`);
} catch (e) {
  const text = noteError('start', e);
  document.getElementById('app')!.textContent = `The sound check could not start: ${text}`;
}
