// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { letterAnswer, letterItem } from '../src/core/letters';
import { letterInput } from '../src/ui/letterMath';

const target = (id: string) => letterAnswer(letterItem(id));
const click = (el: HTMLElement, sel: string) => el.querySelector<HTMLElement>(sel)!.click();
const key = (k: string) => new KeyboardEvent('keydown', { key: k });
const mods = (el: HTMLElement) => el.querySelector<HTMLElement>(".apad__mods");

describe('Letter Math answer input', () => {
  it('a plain question is the plain A-G pad: no sharp/flat, bare-letter answers, # does nothing', () => {
    const got = vi.fn();
    const input = letterInput(got, target);
    input.ask!('lm:after:C');
    expect(input.el.querySelector(".apad__mods")).toBeNull();
    expect(input.fromKey(key('#'))).toBeUndefined();
    click(input.el, '.pad [data-answer="D"]');
    expect(got).toHaveBeenCalledWith('D');
  });

  it('an enharmonic question shows sharp/flat and answers a bare spelled name (never the 12-key keyboard)', () => {
    const got = vi.fn();
    const input = letterInput(got, target);
    input.ask!('lm:enh:C#');
    expect(mods(input.el)).not.toBeNull();
    expect(input.el.querySelector('.piano')).toBeNull();
    click(input.el, '[data-modifier="flat"]');
    click(input.el, '.pad [data-answer="D"]');
    expect(got).toHaveBeenLastCalledWith('Db');
    expect(input.fromKey(key('-'))).toBe('handled'); // laptop: - then the letter
    expect(input.fromKey(key('d'))).toEqual({ answer: 'Db' });
  });

  it('modifiers go away again on the next plain question; ? is a null answer', () => {
    const got = vi.fn();
    const input = letterInput(got, target);
    input.ask!('lm:enh:C#');
    input.ask!('lm:after:G');
    expect(input.el.querySelector(".apad__mods")).toBeNull();
    click(input.el, '[data-answer="?"]');
    expect(got).toHaveBeenCalledWith(null);
  });
});
