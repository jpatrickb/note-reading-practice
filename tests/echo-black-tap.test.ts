// @vitest-environment jsdom
// Echo's black keys once a black target is open (#163): a black key answers on its SECOND tap. The first is silent (so black keys
// cannot be auditioned), the pick is forgotten by anything else the child does (and after 3 s), a stutter on the same key is
// ignored, and all of it is identical on every question. Black keys before any black target is open are still just a tip.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Synth } from '../src/audio/synth';
import { ECHO, echoItem } from '../src/core/echo';
import { DOUBLE_TAP_MS, PICK_MS, echoInput } from '../src/ui/echo';

interface Fake {
  muted: boolean;
  notes: number[];
  note(hz: number): void;
}
const fakeSynth = (): Fake => ({ muted: false, notes: [], note(hz) { this.notes.push(hz); } });

function setup(blackOpen: boolean, itemId = 'echo:stepUp:C') {
  const synth = fakeSynth();
  const answers: (string | null)[] = [];
  let replays = 0;
  const input = echoInput(synth as unknown as Synth, (a) => answers.push(a), () => replays++, () => 'D4', () => blackOpen);
  document.body.append(input.el);
  input.show(echoItem(itemId));
  input.setEnabled(true);
  const key = (id: string) => input.el.querySelector<HTMLButtonElement>(`[data-note="${id}"]`)!;
  /** A tap whose input event is stamped `ts` (default: now on the faked clock); the handler runs NOW, however late that is. */
  const tap = (id: string, ts: number = performance.now()) => {
    const e = new MouseEvent('click', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'timeStamp', { value: ts });
    key(id).dispatchEvent(e);
  };
  const tip = () => input.el.querySelector('[data-testid="echo-tip"]')!.textContent;
  const ringed = () => [...input.el.querySelectorAll('.echo__picked')].map((b) => (b as HTMLElement).dataset.note);
  return { input, synth, answers, replays: () => replays, tap, tip, ringed, key };
}

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] }));
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('Echo black keys: second tap answers', () => {
  it('before any black target is open a black key is the white-key tip, never an answer (and it sounds, as before)', () => {
    const t = setup(false);
    t.tap('F#4');
    expect(t.tip()).toContain('white key');
    expect(t.answers).toEqual([]);
    expect(t.synth.notes).toHaveLength(1);
    t.tap('F#4');
    expect(t.answers).toEqual([]);
  });

  it('the first tap is silent and only rings the key; the second answers and sounds', () => {
    const t = setup(true);
    t.tap('F#4');
    expect(t.synth.notes).toEqual([]);
    expect(t.answers).toEqual([]);
    expect(t.ringed()).toEqual(['F#4']);
    expect(t.tip()).toBe('Tap the black key again to answer.');
    vi.advanceTimersByTime(DOUBLE_TAP_MS + 1);
    t.tap('F#4');
    expect(t.answers).toEqual(['F#4']);
    expect(t.synth.notes).toHaveLength(1);
    expect(t.ringed()).toEqual([]);
  });

  it('the same on every question: the same behaviour for any reference and item', () => {
    for (const item of ECHO.items.slice(0, 12)) {
      const t = setup(true, item.id);
      t.tap('C#4');
      expect(t.answers).toEqual([]);
      expect(t.synth.notes).toEqual([]);
      vi.advanceTimersByTime(DOUBLE_TAP_MS + 1);
      t.tap('C#4');
      expect(t.answers).toEqual(['C#4']);
      document.body.innerHTML = '';
    }
  });

  it('a stutter (the same black key again within 400 ms) is ignored, keeps the pick and makes no noise', () => {
    const t = setup(true);
    t.tap('A#3');
    vi.advanceTimersByTime(DOUBLE_TAP_MS - 50);
    t.tap('A#3');
    t.tap('A#3');
    expect(t.answers).toEqual([]);
    expect(t.synth.notes).toEqual([]);
    expect(t.ringed()).toEqual(['A#3']);
    expect(t.tip()).toBe('Tap the black key again to answer.');
    vi.advanceTimersByTime(100);
    t.tap('A#3');
    expect(t.answers).toEqual(['A#3']);
  });

  it('another black key moves the pick (silently); a white key drops it and answers; "?" drops it and answers', () => {
    const t = setup(true);
    t.tap('A#3');
    vi.advanceTimersByTime(500);
    t.tap('C#4');
    expect(t.ringed()).toEqual(['C#4']);
    expect(t.answers).toEqual([]);
    vi.advanceTimersByTime(500);
    t.tap('A#3'); // not the picked key: only moves the pick again
    expect(t.answers).toEqual([]);
    t.tap('E4');
    expect(t.answers).toEqual(['E4']);
    expect(t.ringed()).toEqual([]);
    const u = setup(true);
    u.tap('A#3');
    u.input.el.querySelector<HTMLButtonElement>('[data-answer="?"]')!.click();
    expect(u.answers).toEqual([null]);
    expect(u.ringed()).toEqual([]);
  });
});

describe('Echo black keys: the pick is forgotten', () => {
  const picked = () => {
    const t = setup(true);
    t.tap('F#4');
    vi.advanceTimersByTime(DOUBLE_TAP_MS + 1);
    expect(t.ringed()).toEqual(['F#4']);
    return t;
  };
  const gone = (t: ReturnType<typeof setup>) => {
    expect(t.ringed()).toEqual([]);
    expect(t.tip()).toBe('');
    t.tap('F#4'); // a single tap afterwards only picks again
    expect(t.answers).toEqual([]);
  };

  it('after about 3 seconds', () => {
    const t = picked();
    vi.advanceTimersByTime(PICK_MS - 1000);
    expect(t.ringed()).toEqual(['F#4']);
    vi.advanceTimersByTime(1100);
    gone(t);
  });
  it('on "Hear it again"', () => {
    const t = picked();
    t.input.el.querySelector<HTMLButtonElement>('[data-testid="echo-replay"]')!.click();
    expect(t.replays()).toBe(1);
    gone(t);
  });
  it('on the R key (replay)', () => {
    const t = picked();
    t.input.fromKey(new KeyboardEvent('keydown', { key: 'r' }));
    gone(t);
  });
  it('when the sound goes off and comes back', () => {
    const t = picked();
    t.synth.muted = true;
    document.dispatchEvent(new MouseEvent('click'));
    t.synth.muted = false;
    document.dispatchEvent(new MouseEvent('click'));
    gone(t);
  });
  it('on resize and orientation change', () => {
    const t = picked();
    window.dispatchEvent(new Event('resize'));
    gone(t);
    const u = picked();
    window.dispatchEvent(new Event('orientationchange'));
    gone(u);
  });
  it('when the page is hidden', () => {
    const t = picked();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    gone(t);
  });
  it('on the next question', () => {
    const t = picked();
    t.input.show(echoItem('echo:skipUp:C'));
    expect(t.ringed()).toEqual([]);
    t.tap('F#4');
    expect(t.answers).toEqual([]);
  });
  it('when the answer is in (hint time)', () => {
    const t = picked();
    t.input.setEnabled(false);
    t.input.setEnabled(true);
    t.tap('F#4');
    expect(t.answers).toEqual([]);
  });
  it('with the sound off a black key does nothing, picked or not', () => {
    const t = setup(true);
    t.synth.muted = true;
    t.tap('F#4');
    expect(t.ringed()).toEqual([]);
    expect(t.answers).toEqual([]);
  });
});

describe('Echo black keys: slow devices (handlers that run late)', () => {
  it('a quick double tap whose handlers both run 700 ms late is still a stutter: the gap is the events\' own', () => {
    const t = setup(true);
    const t0 = performance.now();
    vi.advanceTimersByTime(700); // the first handler only runs now
    t.tap('A#3', t0);
    vi.advanceTimersByTime(300); // and the second handler runs even later, 1 s after the first tap happened
    t.tap('A#3', t0 + 120); // but the finger touched it 120 ms after the first
    expect(t.answers).toEqual([]);
    expect(t.ringed()).toEqual(['A#3']);
    expect(t.synth.notes).toEqual([]);
  });

  it('a deliberate second tap whose handler runs at once is an answer, however fast the handlers are', () => {
    const t = setup(true);
    const t0 = performance.now();
    t.tap('A#3', t0);
    t.tap('A#3', t0 + DOUBLE_TAP_MS + 10); // handler time is the same instant for both
    expect(t.answers).toEqual(['A#3']);
  });

  it('the forgetting clock starts once the ring is painted, not when the finger lands', () => {
    const t = setup(true);
    t.tap('F#4');
    vi.advanceTimersByTime(PICK_MS - 100); // two frames of paint delay at most (~32 ms with the fake rAF)
    expect(t.ringed()).toEqual(['F#4']);
    vi.advanceTimersByTime(300);
    expect(t.ringed()).toEqual([]);
  });

  it('a second tap that comes after the pick expired only picks again; it never scores', () => {
    const t = setup(true);
    const t0 = performance.now();
    t.tap('F#4', t0);
    vi.advanceTimersByTime(PICK_MS * 3); // the timer fired and the pick is gone
    t.tap('F#4', t0 + PICK_MS * 3);
    expect(t.answers).toEqual([]);
    expect(t.ringed()).toEqual(['F#4']);
    // and if the timer was late (the handler still saw the pick), an event stamped too late is not an answer either
    const u = setup(true);
    const u0 = performance.now();
    u.tap('F#4', u0);
    u.tap('F#4', u0 + PICK_MS + 1);
    expect(u.answers).toEqual([]);
  });

  it('every question: the same rules, with delayed handlers', () => {
    for (const item of ECHO.items.slice(0, 8)) {
      const t = setup(true, item.id);
      const t0 = performance.now();
      vi.advanceTimersByTime(900);
      t.tap('D#4', t0);
      t.tap('D#4', t0 + 80);
      expect(t.answers).toEqual([]);
      t.tap('D#4', t0 + 600);
      expect(t.answers, `${item.id} ringed ${t.ringed()} tip ${t.tip()}`).toEqual(['D#4']);
      document.body.innerHTML = '';
    }
  });
});
