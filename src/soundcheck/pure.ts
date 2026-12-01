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
}

export const SETUP_QUESTIONS: { key: keyof Setup; question: string; choices: string[] }[] = [
  { key: 'silent', question: 'Is silent mode (mute) on?', choices: ['Off', 'On', "Don't know"] },
  { key: 'volume', question: 'Is the iPad volume turned up?', choices: ['Loud', 'Quiet', "Don't know"] },
  { key: 'bluetooth', question: 'Is Bluetooth sound (headphones, speaker) connected?', choices: ['No', 'Yes', "Don't know"] },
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
  when: string;
  setup: Partial<Record<keyof Setup, string>>;
  results: readonly StepResult[];
  /** "Label: value" lines of the live readout. */
  readout: readonly string[];
  log: readonly string[];
}

/** The short text the owner pastes to us. */
export function formatReport(r: ReportInput): string {
  const set = SETUP_QUESTIONS.map((q) => `${q.question} ${r.setup[q.key] ?? 'not answered'}`);
  const tests = r.results.flatMap((t) => [`${t.id}. ${t.title}: ${answerWord(t.answer)}`, ...(t.error ? [`   error: ${t.error}`] : []), ...t.facts.map((f) => `   ${f}`)]);
  return [
    `Note Reader sound check (build ${r.commit}, ${r.when})`,
    ...set,
    '',
    ...tests,
    '',
    patternNote(r.results),
    '',
    ...r.readout,
    '',
    'Log (latest):',
    ...r.log.slice(-40),
  ].join('\n');
}

/** A number without float noise, or "n/a". */
export const fmtNum = (n: number | undefined | null, digits = 3): string => (typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n * 10 ** digits) / 10 ** digits) : 'n/a');
