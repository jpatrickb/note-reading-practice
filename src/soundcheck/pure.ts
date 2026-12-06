// Pure helpers for the sound-check page (sound-check.html): no DOM, no audio, so they are unit-tested.

export type Answer = 'yes' | 'no' | 'skipped' | null;

export interface StepResult {
  id: number;
  title: string;
  answer: Answer;
  /** Error text if the step threw (shown and copied). */
  error: string;
  /** Facts the step recorded while it ran (state, played-with, ...). */
  facts: string[];
}

/** The three "tell us first" choices. */
export interface Setup {
  silent: string;
  volume: string;
  bluetooth: string;
  tabMute: string;
  autoplay: string;
  otherTabs: string;
}

export const SETUP_QUESTIONS: { key: keyof Setup; question: string; choices: string[] }[] = [
  { key: 'silent', question: 'Is silent mode (mute) on?', choices: ['Off', 'On', "Don't know"] },
  { key: 'volume', question: 'Is the iPad volume turned up?', choices: ['Loud', 'Quiet', "Don't know"] },
  { key: 'bluetooth', question: 'Is Bluetooth sound (headphones, speaker) connected?', choices: ['No', 'Yes', "Don't know"] },
];

/** Safari-tab checks the owner makes by hand (settings the page cannot read), with plain-word steps. */
export const SAFARI_QUESTIONS: { key: keyof Setup; question: string; how: string; choices: string[] }[] = [
  {
    key: 'tabMute',
    question: 'Is this Safari tab muted?',
    how: 'Look at the address bar at the top. A speaker with a slash through it means the tab is muted: tap it once to turn the sound on. No speaker at all is normal.',
    choices: ['No speaker icon', 'Speaker with slash (muted)', 'Speaker (sound on)'],
  },
  {
    key: 'autoplay',
    question: 'What is Auto-Play set to for this website?',
    how: 'Tap the "aA" button in the address bar, then Website Settings, then Auto-Play. You can also open the Settings app, then Safari, then Settings for Websites, then Auto-Play. Tell us which line is ticked. Choose Allow All Auto-Play, reload this page, and try again.',
    choices: ['Allow All Auto-Play', 'Stop Media with Sound', 'Never Auto-Play', "Don't know"],
  },
  {
    key: 'otherTabs',
    question: 'Is another tab or app playing sound or video?',
    how: 'Tap the two-squares button to see all tabs and close the ones that play video or music. Also close music or video apps, then come back here.',
    choices: ['No', 'Yes', "Don't know"],
  },
];

/** A 16-bit mono WAV of a sine beep with short fades (no click). */
export function beepWav(freq = 440, seconds = 1, rate = 22050): Uint8Array {
  const n = Math.round(rate * seconds);
  const bytes = new Uint8Array(44 + n * 2);
  const v = new DataView(bytes.buffer);
  const tag = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  tag(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  tag(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, 'data');
  v.setUint32(40, n * 2, true);
  const fade = Math.max(1, Math.min(Math.round(rate * 0.02), n >> 1));
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / fade, (n - 1 - i) / fade);
    v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 0.5 * env * 32767), true);
  }
  return bytes;
}

export function wavDataUri(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x2000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

/** Only `muted` from the app's saved settings JSON: true / false, or a word for "nothing usable". */
export function readMuted(raw: string | null): 'muted' | 'not muted' | 'no saved settings' | 'unreadable' {
  if (raw === null) return 'no saved settings';
  try {
    const v = (JSON.parse(raw) as { muted?: unknown } | null)?.muted;
    if (v === true) return 'muted';
    if (v === false) return 'not muted';
    return 'no saved settings';
  } catch {
    return 'unreadable';
  }
}

/** The version string inside a generated sw.js (`const VERSION = "abc";`), or null. */
export function parseSwVersion(text: string): string | null {
  return /const VERSION = "([^"]+)"/.exec(text)?.[1] ?? null;
}

/** The sample (from manifest.samples) nearest `midi`. */
export function nearestSample<T extends { midi: number }>(samples: readonly T[], midi: number): T | null {
  let best: T | null = null;
  for (const s of samples) if (!best || Math.abs(s.midi - midi) < Math.abs(best.midi - midi)) best = s;
  return best;
}

export const answerWord = (a: Answer): string => (a === 'yes' ? 'HEARD' : a === 'no' ? 'NOT HEARD' : a === 'skipped' ? 'skipped' : 'not tried');

/** One line per test for the big summary / photo. */
export function summaryLines(results: readonly StepResult[]): string[] {
  return results.map((r) => `${r.id}. ${r.title}: ${answerWord(r.answer)}${r.error ? ' (error)' : ''}`);
}

/** Which tests were heard and which not (facts only, no diagnosis). */
export function patternNote(results: readonly StepResult[]): string {
  const heard = results.filter((r) => r.answer === 'yes').map((r) => r.id);
  const not = results.filter((r) => r.answer === 'no').map((r) => r.id);
  if (heard.length === 0 && not.length === 0) return 'No tests answered yet.';
  return `Heard: ${heard.join(', ') || 'none'}. Not heard: ${not.join(', ') || 'none'}.`;
}

export interface ReportInput {
  commit: string;
  /** "Safari tab" or "home-screen app (standalone)". */
  mode: string;
  when: string;
  setup: Partial<Record<keyof Setup, string>>;
  results: readonly StepResult[];
  /** "Label: value" lines of the live readout. */
  readout: readonly string[];
  log: readonly string[];
}

/** The short text the owner pastes to us. */
export function formatReport(r: ReportInput): string {
  const set = [...SETUP_QUESTIONS, ...SAFARI_QUESTIONS].map((q) => `${q.question} ${r.setup[q.key] ?? 'not answered'}`);
  const tests = r.results.flatMap((t) => [`${t.id}. ${t.title}: ${answerWord(t.answer)}`, ...(t.error ? [`   error: ${t.error}`] : []), ...t.facts.map((f) => `   ${f}`)]);
  return [
    `Note Reader sound check (build ${r.commit}, ${r.when})`,
    `Opened as: ${r.mode}`,
    ...set,
    '',
    ...tests,
    '',
    patternNote(r.results),
    ...r.results.flatMap((t) => returnCaseLine(t) ?? []),
    '',
    ...r.readout,
    '',
    'Log (latest):',
    ...r.log.slice(-80),
  ].join('\n');
}

/** A number without float noise, or "n/a". */
export const fmtNum = (n: number | undefined | null, digits = 3): string => (typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n * 10 ** digits) / 10 ** digits) : 'n/a');

export interface ParsedReport {
  build: string;
  mode: 'safari' | 'standalone' | 'unknown';
  tests: Map<number, string>;
}

/** Read back a pasted report (from formatReport): which way it was opened and each test's answer. */
export function parseReport(text: string): ParsedReport | null {
  const first = /^Note Reader sound check \(build ([^,)]+)/m.exec(text);
  if (!first) return null;
  const opened = /^Opened as: (.*)$/m.exec(text)?.[1] ?? '';
  const tests = new Map<number, string>();
  for (const m of text.matchAll(/^(\d+)\. .*: (NOT HEARD|HEARD|skipped|not tried)(?: \(error\))?$/gm)) tests.set(Number(m[1]), m[2]! + (m[0].endsWith('(error)') ? ' (error)' : ''));
  return { build: first[1]!, mode: /standalone|home-screen/.test(opened) ? 'standalone' : /Safari|browser/.test(opened) ? 'safari' : 'unknown', tests };
}

export const modeName = (m: ParsedReport['mode']): string => (m === 'standalone' ? 'Home-screen icon' : m === 'safari' ? 'Safari tab' : 'Unknown');

/** The two answers per test, plus whether they differ (the interesting rows). */
export function sideBySide(mine: ReadonlyMap<number, string>, theirs: ReadonlyMap<number, string>, ids: readonly number[]): { id: number; mine: string; theirs: string; differs: boolean }[] {
  return ids.map((id) => {
    const a = mine.get(id) ?? 'not tried';
    const b = theirs.get(id) ?? 'not tried';
    return { id, mine: a, theirs: b, differs: a !== b };
  });
}

/** Watches one context's state and clock from polls and says what changed (pure: the page feeds it). */
export class ClockWatcher {
  private lastTime = NaN;
  private lastMove = 0;
  private frozen = false;
  private lastState = '';

  constructor(private readonly frozenAfterMs = 1500) {}

  /** Call every poll; returns log lines for anything that changed. */
  feed(nowMs: number, state: string, time: number): string[] {
    const out: string[] = [];
    if (state !== this.lastState) {
      if (this.lastState) out.push(`poll saw context state ${this.lastState} -> ${state}`);
      this.lastState = state;
      this.lastMove = nowMs; // judge the clock only from when it is running
    }
    if (time !== this.lastTime) {
      this.lastTime = time;
      this.lastMove = nowMs;
      if (this.frozen) {
        this.frozen = false;
        out.push(`clock moving again (currentTime ${fmtNum(time)})`);
      }
    } else if (state === 'running' && !this.frozen && nowMs - this.lastMove >= this.frozenAfterMs) {
      this.frozen = true;
      out.push(`FROZEN: state is running but currentTime has stayed ${fmtNum(time)} for ${fmtNum((nowMs - this.lastMove) / 1000, 1)} s`);
    }
    return out;
  }

  get isFrozen(): boolean {
    return this.frozen;
  }
}

/** One reading of the audio clock, `ms` of real time apart, with the context state at the end. */
export interface ClockReading {
  state: string;
  from: number;
  to: number;
  ms: number;
}

/**
 * "Clock frozen after return": yes when a running context's clock did not move over a real interval (with a source
 * playing), no when it did, unknown when the context was not running (nothing to say) or the reading was too short.
 */
export function frozenAfterReturn(r: ClockReading): { answer: 'yes' | 'no' | 'unknown'; text: string } {
  if (r.state !== 'running') return { answer: 'unknown', text: `context was '${r.state}', not running` };
  if (r.ms < 200) return { answer: 'unknown', text: `reading too short (${Math.round(r.ms)} ms)` };
  const moved = r.to - r.from >= 0.02;
  return {
    answer: moved ? 'no' : 'yes',
    text: `clock ${fmtNum(r.from)} -> ${fmtNum(r.to)} over ${Math.round(r.ms)} ms (${moved ? 'moving' : 'STUCK'})`,
  };
}

export type ReturnCase = 'froze and fixed' | 'froze and not fixed' | "didn't freeze" | 'unknown';

/**
 * Test 10 after the page returned: what the clock did before the tap, whether the app replaced its context in the tap,
 * and whether the note was heard. The three outcomes the owner needs to tell apart.
 */
export function returnCase(frozen: 'yes' | 'no' | 'unknown', rebuilt: boolean, heard: Answer): ReturnCase {
  if (frozen === 'unknown') return 'unknown';
  if (frozen === 'no') return "didn't freeze";
  return rebuilt && heard === 'yes' ? 'froze and fixed' : 'froze and not fixed';
}

/** The one line for test 10 in the copied text, from the facts the step wrote and the answer; null until all are there. */
export function returnCaseLine(r: StepResult): string | null {
  const m = /RETURN CHECK: frozen=(yes|no|unknown); rebuilt=(yes|no)/.exec(r.facts.join('\n'));
  if (!m || r.answer === null || r.answer === 'skipped') return null;
  const c = returnCase(m[1] as 'yes' | 'no' | 'unknown', m[2] === 'yes', r.answer);
  return `Test ${r.id} outcome: ${c.toUpperCase()} (clock frozen after return: ${m[1]}; app rebuilt: ${m[2]}; ${answerWord(r.answer)})`;
}
