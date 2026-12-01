import { describe, expect, it } from 'vitest';
import { parseTune, validateTune } from '../src/core/tune';
import { ENGRAVING_CASES } from '../dev/engraving-cases';

describe('engraving gallery cases', () => {
  it.each(ENGRAVING_CASES.map((c) => [c.id, c.text] as const))('%s is a valid tune', (id, text) => {
    const tune = parseTune(id, text);
    expect(validateTune(tune)).toEqual([]);
  });
  it('has unique ids', () => {
    expect(new Set(ENGRAVING_CASES.map((c) => c.id)).size).toBe(ENGRAVING_CASES.length);
  });
});
