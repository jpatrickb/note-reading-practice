import { describe, expect, it } from 'vitest';
import { ECHO, ECHO_RANGE, ORIGINAL_COUNT, RUNG_SEMITONES, RUNG_STEPS, WIDE_REFERENCES, blackKeysOpen, echoLabel, foundWords, isBlackItem, keysFrom, missText, offByWords, playPlan, missPlan, comparePlan, planSeconds, TAPPED_KEY_LEAD_BEATS, ECHO_BPM, stageOf } from '../src/core/echo';
import { midi, noteId, parseNote } from '../src/core/music';
import { echoEngine } from '../src/core/echo';
import { planEvents } from '../src/ui/echo';
import { pianoKeys } from '../src/ui/piano';

const items = ECHO.items;
const keyIds = new Set(pianoKeys(ECHO_RANGE.low, ECHO_RANGE.high).filter((k) => !k.black).map((k) => k.id));
const allKeyIds = new Set(pianoKeys(ECHO_RANGE.low, ECHO_RANGE.high).map((k) => k.id));

describe('Echo items', () => {
  it('every reference is a natural, and every target is on the shared keyboard (white, except the black-key rungs)', () => {
    for (const i of items) {
      expect(i.reference.acc).toBeUndefined();
      expect(stageOf(i) >= 3 ? [3, 4, 5].includes(i.reference.octave) : i.reference.octave === 4, i.id).toBe(true);
      expect(allKeyIds.has(noteId(i.target)), i.id).toBe(true);
      const semis = RUNG_SEMITONES[i.rung];
      if (semis === undefined) {
        expect(keyIds.has(noteId(i.target)), i.id).toBe(true);
        expect(keysFrom(i.reference, i.target)).toBe(RUNG_STEPS[i.rung]);
      } else {
        expect(isBlackItem(i), i.id).toBe(true);
        expect(midi(i.target) - midi(i.reference), i.id).toBe(semis);
      }
    }
    expect(items.filter(isBlackItem)).toHaveLength(8);
    expect(items.filter((i) => !isBlackItem(i)).every((i) => keyIds.has(noteId(i.target)))).toBe(true);
  });

  it('the later rungs: threes and fives keys, black half steps, then wider references; none opens early', () => {
    const rungs = (stage: number) => [...new Set(items.filter((i) => stageOf(i) === stage).map((i) => i.rung))];
    expect(items).toHaveLength(ORIGINAL_COUNT + 68);
    expect(rungs(1)).toEqual(['fourthUp', 'fourthDown', 'sixthUp', 'sixthDown']);
    expect(rungs(2)).toEqual(['halfUp', 'halfDown']);
    expect(items.filter((i) => stageOf(i) === 3).every((i) => !['fourthUp', 'halfUp'].includes(i.rung))).toBe(true);
    expect(new Set(items.filter((i) => stageOf(i) === 3).map((i) => `${i.reference.letter}${i.reference.octave === 4 ? '' : i.reference.octave}`))).toEqual(new Set(WIDE_REFERENCES));
    // the first five of the lane are still the original ones, and the later stages are closed to a new student
    const s = ECHO.groups.echo!.slice(0, 5).map((i) => stageOf(i));
    expect(s).toEqual([0, 0, 0, 0, 0]);
  });

  it('black keys are answers only once a black-key target is open', () => {
    const state = echoEngineStudent();
    expect(blackKeysOpen(state)).toBe(false);
    state.items['echo:halfUp:C']!.unlocked = true;
    expect(blackKeysOpen(state)).toBe(true);
  });

  it('a later stage opens only when every earlier item is silver', () => {
    const state = echoEngineStudent();
    const first = ECHO.get('echo:fourthUp:C');
    expect(ECHO.canUnlock!(first, state)).toBe(false);
    for (const i of items.filter((x) => stageOf(x) === 0)) Object.assign(state.items[i.id]!, { unlocked: true, best: 1, n: 9, c: 9, m: 4, s: 720, last: Date.now(), rt: 1500 });
    expect(ECHO.canUnlock!(first, state)).toBe(true);
    expect(ECHO.canUnlock!(ECHO.get('echo:halfUp:C'), state)).toBe(false);
    for (const i of items.filter((x) => stageOf(x) === 1)) Object.assign(state.items[i.id]!, { unlocked: true, best: 1, n: 9, c: 9, m: 4, s: 720, last: Date.now(), rt: 1500 });
    expect(ECHO.canUnlock!(ECHO.get('echo:halfUp:C'), state)).toBe(true);
    expect(ECHO.canUnlock!(ECHO.get('echo:stepUp:E'), state)).toBe(false);
  });

  it('every question plan starts with the reference, then the second note (D3)', () => {
    for (const i of items) {
      const plan = playPlan(i);
      expect(plan.map((p) => p.role)).toEqual(['reference', 'target']);
      expect(plan[0]!.note).toEqual(i.reference);
      expect(plan[1]!.beat).toBeGreaterThan(plan[0]!.beat + plan[0]!.beats - 0.01);
      expect(playPlan(i, 1.2)[0]!.beat).toBe(1.2);
      const ev = planEvents(i);
      expect(ev).toHaveLength(2);
      expect(ev[0]!.beat).toBeLessThan(ev[1]!.beat);
    }
  });

  it('each of the first eight rungs has five different answers (ten with the wider references), and the first three items differ', () => {
    for (const rung of Object.keys(RUNG_STEPS).slice(0, 8)) {
      const answers = items.filter((i) => i.rung === rung && stageOf(i) === 0).map((i) => noteId(i.target));
      expect(new Set(answers).size).toBe(5);
      expect(new Set(items.filter((i) => i.rung === rung).map((i) => noteId(i.target))).size).toBe(10);
    }
    for (const rung of ['fourthUp', 'fourthDown', 'sixthUp', 'sixthDown']) expect(new Set(items.filter((i) => i.rung === rung).map((i) => noteId(i.target))).size).toBe(5);
    expect(new Set(items.filter((i) => stageOf(i) === 2).map((i) => noteId(i.target))).size).toBe(5); // C♯ D♯ F♯ G♯ A♯
    expect(new Set(ECHO.groups.echo!.slice(0, 3).map((i) => noteId(i.target))).size).toBe(3);
  });
});

function echoEngineStudent() {
  return echoEngine.newStudent();
}

describe('Echo wrong answers', () => {
  const item = ECHO.get('echo:skipUp:C'); // C4 -> E4
  it('counts white keys too high or low', () => {
    expect(offByWords(item, 'G4')).toBe('2 white keys too high');
    expect(offByWords(item, 'D4')).toBe('1 white key too low');
  });
  it('explains where the second note was, and the direction when it was wrong', () => {
    const t = missText(item, 'A3');
    expect(t).toContain('too low');
    expect(t).toContain('a skip up from C');
    expect(t).toContain('higher sounds are to the right');
    expect(missText(item, 'F4')).not.toContain('are to the right');
  });
  it('words every distance', () => {
    expect(foundWords(ECHO.get('echo:stepDown:G'))).toBe('a step down from G');
    expect(foundWords(ECHO.get('echo:octaveUp:C'))).toContain('an octave');
    expect(foundWords(ECHO.get('echo:fifthUp:C'))).toContain('a leap of four keys');
    expect(echoLabel('echo:stepUp:C')).toContain('D4');
  });
});

describe('Echo black keys and new leaps: words', () => {
  it('a half step is a half step, and a black answer is counted in half steps', () => {
    const c = ECHO.get('echo:halfUp:C'); // C4 -> C#4
    expect(foundWords(c)).toBe('a half step up from C');
    expect(echoLabel(c.id)).toContain('C#4');
    expect(offByWords(c, 'D4')).toBe('1 half step too high');
    expect(offByWords(c, 'A#3')).toBe('3 half steps too low');
    expect(offByWords(ECHO.get('echo:skipUp:C'), 'D#4')).toBe('1 half step too low'); // black tapped for a white target: half steps
    const t = missText(ECHO.get('echo:halfDown:D'), 'D#4');
    expect(t).toContain('the C♯ key');
    expect(t).toContain('lower than the D');
    expect(missText(c, 'D4')).not.toContain('are to the right'); // right direction
  });
  it('words the new leaps', () => {
    expect(foundWords(ECHO.get('echo:fourthUp:C'))).toBe('a leap of three keys up from C');
    expect(foundWords(ECHO.get('echo:sixthDown:D'))).toBe('a leap of five keys down from D');
    expect(parseNote(noteIdOf('echo:sixthUp:F'))).toEqual({ letter: 'D', octave: 5 });
  });
});
const noteIdOf = (id: string) => noteId(ECHO.get(id).target);

describe('the replay after a miss (#171, shortened)', () => {
  const item = ECHO.get('echo:skipUp:C'); // C4 -> E4
  const mine = parseNote('D4');
  it('the automatic replay is only the reference then the right note, with the question\'s gap', () => {
    const plan = missPlan(item);
    expect(plan.map((p) => p.role)).toEqual(['reference', 'target']);
    expect(plan.map((p) => noteId(p.note))).toEqual(['C4', 'E4']);
    const q = playPlan(item);
    expect(plan[1]!.beat - plan[0]!.beat).toBe(q[1]!.beat - q[0]!.beat);
    expect(missPlan(item, 1)[0]!.beat).toBe(1);
  });
  it('the automatic replay ends about 3 s after the tap (lead included), not 9.9 s', () => {
    const s = planSeconds(missPlan(item, TAPPED_KEY_LEAD_BEATS));
    expect(s).toBeGreaterThan(2);
    expect(s).toBeLessThan(3.2);
  });
  it('"Hear it again" compares: reference + right, a pause, reference + yours, in order, about 5 s, at the question\'s tempo', () => {
    const plan = comparePlan(item, mine);
    expect(plan.map((p) => p.role)).toEqual(['reference', 'target', 'reference', 'yours']);
    expect(plan.map((p) => noteId(p.note))).toEqual(['C4', 'E4', 'C4', 'D4']);
    for (let i = 1; i < plan.length; i++) expect(plan[i]!.beat).toBeGreaterThan(plan[i - 1]!.beat + plan[i - 1]!.beats - 0.01);
    const gap = (a: number) => plan[a + 1]!.beat - (plan[a]!.beat + plan[a]!.beats);
    expect(gap(1)).toBeGreaterThan(0); // a real pause between the pairs
    expect(plan[1]!.beat - plan[0]!.beat).toBeCloseTo(plan[3]!.beat - plan[2]!.beat, 9);
    const s = planSeconds(plan);
    expect(s).toBeGreaterThan(4);
    expect(s).toBeLessThan(6);
    expect(ECHO_BPM).toBe(80);
  });
  it('never sounds a second note without its reference first (D3)', () => {
    for (const i of items) {
      expect(comparePlan(i, i.target).map((p) => p.role)).toEqual(['reference', 'target', 'reference', 'yours']);
      expect(missPlan(i)[0]!.role).toBe('reference');
    }
  });
});
