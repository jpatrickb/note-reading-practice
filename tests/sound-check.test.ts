import { describe, expect, it } from 'vitest';
import { ClockWatcher, frozenAfterReturn, returnCase, returnCaseLine, type StepResult, SAFARI_QUESTIONS, modeName, parseReport, sideBySide, answerWord, beepWav, fmtNum, formatReport, nearestSample, parseSwVersion, patternNote, readMuted, summaryLines, wavDataUri } from '../src/soundcheck/pure';

const R = (id: number, answer: StepResult['answer'], extra: Partial<StepResult> = {}): StepResult => ({ id, title: `T${id}`, answer, error: '', facts: [], ...extra });

describe('beepWav', () => {
  it('is a valid 16-bit mono PCM WAV of the right length, fading in and out', () => {
    const b = beepWav(440, 1, 8000);
    const v = new DataView(b.buffer);
    expect(String.fromCharCode(...b.subarray(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...b.subarray(8, 16))).toBe('WAVEfmt ');
    expect(v.getUint32(24, true)).toBe(8000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(16000);
    expect(b.length).toBe(44 + 16000);
    expect(v.getUint32(4, true)).toBe(b.length - 8);
    expect(v.getInt16(44, true)).toBe(0);
    let peak = 0;
    for (let i = 0; i < 8000; i++) peak = Math.max(peak, Math.abs(v.getInt16(44 + i * 2, true)));
    expect(peak).toBeGreaterThan(10000); // audible
    expect(peak).toBeLessThan(16500); // half scale at most
    expect(Math.abs(v.getInt16(44 + 7999 * 2, true))).toBeLessThan(200);
  });

  it('makes a data URI that decodes back to the same bytes', () => {
    const b = beepWav(440, 0.1, 8000);
    const uri = wavDataUri(b);
    expect(uri.startsWith('data:audio/wav;base64,')).toBe(true);
    expect([...Buffer.from(uri.split(',')[1]!, 'base64')]).toEqual([...b]);
  });
});

describe('readMuted', () => {
  it('reads only the muted flag', () => {
    expect(readMuted('{"clefs":["treble"],"muted":true,"x":1}')).toBe('muted');
    expect(readMuted('{"muted":false}')).toBe('not muted');
  });
  it('says so when there is nothing usable', () => {
    expect(readMuted(null)).toBe('no saved settings');
    expect(readMuted('{}')).toBe('no saved settings');
    expect(readMuted('null')).toBe('no saved settings');
    expect(readMuted('{"muted":"yes"}')).toBe('no saved settings');
    expect(readMuted('{oops')).toBe('unreadable');
  });
});

describe('parseSwVersion / nearestSample / fmtNum', () => {
  it('finds the version in a generated worker', () => {
    expect(parseSwVersion('x\nconst VERSION = "a1b2c3";\nconst PRECACHE = []')).toBe('a1b2c3');
    expect(parseSwVersion('const VERSION = self.__SW_VERSION__;')).toBeNull();
  });
  it('picks the nearest sample, the first on a tie', () => {
    const s = [{ midi: 57 }, { midi: 60 }, { midi: 63 }];
    expect(nearestSample(s, 61)?.midi).toBe(60);
    expect(nearestSample(s, 100)?.midi).toBe(63);
    expect(nearestSample(s, 58.5)?.midi).toBe(57);
    expect(nearestSample([], 60)).toBeNull();
  });
  it('formats numbers', () => {
    expect(fmtNum(0.0213333, 3)).toBe('0.021');
    expect(fmtNum(NaN)).toBe('n/a');
    expect(fmtNum(undefined)).toBe('n/a');
  });
});

describe('summary and report', () => {
  const results = [R(1, 'yes'), R(2, 'no', { error: 'boom', facts: ['state suspended'] }), R(3, null), R(4, 'skipped')];
  it('writes plain words per test', () => {
    expect(answerWord('yes')).toBe('HEARD');
    expect(summaryLines(results)).toEqual(['1. T1: HEARD', '2. T2: NOT HEARD (error)', '3. T3: not tried', '4. T4: skipped']);
    expect(patternNote(results)).toBe('Heard: 1. Not heard: 2.');
    expect(patternNote([R(1, null)])).toBe('No tests answered yet.');
  });
  it('puts the setup answers first, then tests with errors and facts, readout and log', () => {
    const text = formatReport({ commit: 'abc1234', mode: 'Safari tab (browser)', when: 'NOW', setup: { silent: 'Off', volume: 'Loud' }, results, readout: ['Device: iPad'], log: Array.from({ length: 120 }, (_, i) => `l${i}`) });
    const lines = text.split('\n');
    expect(lines[0]).toBe('Note Reader sound check (build abc1234, NOW)');
    expect(lines[1]).toBe('Opened as: Safari tab (browser)');
    expect(lines[2]).toBe('Is silent mode (mute) on? Off');
    expect(lines[4]).toContain('Bluetooth');
    expect(lines[4]).toContain('not answered');
    expect(text).toContain('Is this Safari tab muted? not answered');
    expect(text).toContain('What is Auto-Play set to for this website? not answered');
    expect(text).toContain('   error: boom');
    expect(text).toContain('   state suspended');
    expect(text).toContain('Device: iPad');
    expect(text).toContain('l119');
    expect(text).not.toContain('l39\n');
    expect(text).toContain('l40');
  });
});

describe('comparing pasted results', () => {
  const mk = (mode: string, results: StepResult[]) => formatReport({ commit: 'abc1234', mode, when: 'NOW', setup: {}, results, readout: ['Opened as: ' + mode], log: [] });
  it('reads a pasted report back: build, how it was opened, each answer', () => {
    const p = parseReport(mk('home-screen app (standalone)', [R(1, 'yes'), R(2, 'no', { error: 'x' }), R(3, null)]))!;
    expect(p.build).toBe('abc1234');
    expect(p.mode).toBe('standalone');
    expect([...p.tests]).toEqual([[1, 'HEARD'], [2, 'NOT HEARD'], [3, 'not tried']]);
    expect(parseReport(mk('Safari tab (browser)', []))!.mode).toBe('safari');
    expect(modeName('safari')).toBe('Safari tab');
  });
  it('rejects text that is not a report', () => {
    expect(parseReport('hello')).toBeNull();
  });
  it('lines up the answers and marks the ones that differ', () => {
    const rows = sideBySide(new Map([[1, 'HEARD'], [2, 'NOT HEARD']]), new Map([[1, 'HEARD'], [2, 'HEARD']]), [1, 2, 3]);
    expect(rows.map((r) => r.differs)).toEqual([false, true, false]);
    expect(rows[2]).toEqual({ id: 3, mine: 'not tried', theirs: 'not tried', differs: false });
  });
  it('gives plain steps for each Safari setting', () => {
    expect(SAFARI_QUESTIONS.map((q) => q.key)).toEqual(['tabMute', 'autoplay', 'otherTabs']);
    expect(SAFARI_QUESTIONS.find((q) => q.key === 'autoplay')!.choices).toEqual(expect.arrayContaining(['Stop Media with Sound', 'Never Auto-Play']));
    for (const q of SAFARI_QUESTIONS) expect(q.how.length).toBeGreaterThan(40);
  });
});

describe('ClockWatcher', () => {
  it('says nothing while the clock moves', () => {
    const w = new ClockWatcher(1500);
    expect([0, 500, 1000, 1500, 2000, 2500].flatMap((t) => w.feed(t, 'running', t / 1000))).toEqual([]);
  });
  it('reports a clock that is stuck while running, once, and when it moves again', () => {
    const w = new ClockWatcher(1500);
    w.feed(0, 'running', 1);
    w.feed(500, 'running', 1);
    w.feed(1000, 'running', 1);
    expect(w.feed(1500, 'running', 1)).toEqual([expect.stringContaining('FROZEN')]);
    expect(w.isFrozen).toBe(true);
    expect(w.feed(2000, 'running', 1)).toEqual([]); // once
    expect(w.feed(2500, 'running', 1.5)).toEqual([expect.stringContaining('moving again')]);
    expect(w.isFrozen).toBe(false);
  });
  it('does not call a suspended or interrupted context frozen, and starts counting when it runs', () => {
    const w = new ClockWatcher(1500);
    expect(w.feed(0, 'suspended', 0)).toEqual([]);
    expect(w.feed(5000, 'suspended', 0)).toEqual([]);
    expect(w.feed(5500, 'interrupted', 0)).toEqual(['poll saw context state suspended -> interrupted']);
    expect(w.feed(9000, 'running', 0)).toEqual(['poll saw context state interrupted -> running']);
    expect(w.feed(10000, 'running', 0)).toEqual([]); // only 1 s since it started running
    expect(w.feed(10600, 'running', 0)[0]).toContain('FROZEN');
  });
});

describe('frozenAfterReturn (the owner\'s iPad case)', () => {
  it('yes when a running clock stayed put, no when it moved, unknown otherwise', () => {
    expect(frozenAfterReturn({ state: 'running', from: 14.429, to: 14.429, ms: 400 }).answer).toBe('yes');
    expect(frozenAfterReturn({ state: 'running', from: 14.429, to: 14.8, ms: 400 }).answer).toBe('no');
    expect(frozenAfterReturn({ state: 'running', from: 1, to: 1.02, ms: 400 }).answer).toBe('no');
    expect(frozenAfterReturn({ state: 'running', from: 1, to: 1.019, ms: 400 }).answer).toBe('yes');
    expect(frozenAfterReturn({ state: 'suspended', from: 1, to: 1, ms: 400 }).answer).toBe('unknown');
    expect(frozenAfterReturn({ state: 'running', from: 1, to: 1, ms: 100 }).answer).toBe('unknown');
    expect(frozenAfterReturn({ state: 'running', from: 14.429, to: 14.429, ms: 400 }).text).toContain('STUCK');
  });
});

describe('test 10 outcome: the three cases are told apart', () => {
  const facts = (frozen: string, rebuilt: string) => [`RETURN CHECK: frozen=${frozen}; rebuilt=${rebuilt} (gesture click)`];
  const res = (frozen: string, rebuilt: string, answer: 'yes' | 'no') => ({ id: 10, title: 't', answer, error: '', facts: facts(frozen, rebuilt) });
  it('froze and fixed / froze and not fixed / did not freeze / unknown', () => {
    expect(returnCase('yes', true, 'yes')).toBe('froze and fixed');
    expect(returnCase('yes', true, 'no')).toBe('froze and not fixed');
    expect(returnCase('yes', false, 'yes')).toBe('froze and not fixed');
    expect(returnCase('yes', false, 'no')).toBe('froze and not fixed');
    expect(returnCase('no', false, 'yes')).toBe("didn't freeze");
    expect(returnCase('no', true, 'no')).toBe("didn't freeze");
    expect(returnCase('unknown', true, 'yes')).toBe('unknown');
  });
  it('the line in the copied text names the case; nothing until answered', () => {
    expect(returnCaseLine(res('yes', 'yes', 'yes'))).toContain('FROZE AND FIXED');
    expect(returnCaseLine(res('yes', 'no', 'no'))).toContain('FROZE AND NOT FIXED');
    expect(returnCaseLine(res('no', 'no', 'yes'))).toContain("DIDN'T FREEZE");
    expect(returnCaseLine({ ...res('yes', 'yes', 'yes'), answer: null })).toBeNull();
    expect(returnCaseLine({ id: 10, title: 't', answer: 'yes', error: '', facts: [] })).toBeNull();
  });
});
