import { describe, expect, it } from 'vitest';
import { ECHO, ECHO_RANGE, RUNG_STEPS, echoLabel, foundWords, keysFrom, missText, offByWords, playPlan } from '../src/core/echo';
import { noteId } from '../src/core/music';
import { planEvents } from '../src/ui/echo';
import { pianoKeys } from '../src/ui/piano';

const items = ECHO.items;
const keyIds = new Set(pianoKeys(ECHO_RANGE.low, ECHO_RANGE.high).filter((k) => !k.black).map((k) => k.id));

describe('Echo items', () => {
  it('every reference is a natural in octave 4 and every target a white key on the shared keyboard', () => {
    for (const i of items) {
      expect(i.reference.octave).toBe(4);
      expect(i.reference.acc).toBeUndefined();
      expect(keyIds.has(noteId(i.target)), i.id).toBe(true);
      expect(keysFrom(i.reference, i.target)).toBe(RUNG_STEPS[i.rung]);
    }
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

  it('each rung has five different answers, and the first three items differ', () => {
    for (const rung of Object.keys(RUNG_STEPS)) {
      const answers = items.filter((i) => i.rung === rung).map((i) => noteId(i.target));
      expect(new Set(answers).size).toBe(5);
    }
    expect(new Set(ECHO.groups.echo!.slice(0, 3).map((i) => noteId(i.target))).size).toBe(3);
  });
});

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
