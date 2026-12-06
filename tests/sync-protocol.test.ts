import { describe, expect, it } from 'vitest';
import { MAX_PROGRESS_CHARS, isProgressShape, isSyncCode } from '../src/core/syncProtocol';
import { GOLDEN_CODES } from './fixtures/codes';

describe('isSyncCode', () => {
  it('accepts three lowercase words and two digits', () => {
    for (const code of ['purple-tiger-river-42', 'ox-ox-ox-00', 'strawberry-butterfly-mountain-99']) expect(isSyncCode(code)).toBe(true);
  });

  it('also accepts four and five words, so codes can get longer without a server change', () => {
    expect(isSyncCode('purple-tiger-river-lamp-42')).toBe(true);
    expect(isSyncCode('purple-tiger-river-lamp-cloud-42')).toBe(true);
    expect(isSyncCode('strawberry-butterfly-mountain-strawberry-butterfly-99')).toBe(true);
    expect(isSyncCode('purple-tiger-river-lamp-cloud-moon-42')).toBe(false); // six words
  });

  it.each([
    '',
    'purple-tiger-river',
    'purple-tiger-river-4',
    'purple-tiger-river-420',
    'purple-tiger-42',
    'purple-42',
    'Purple-tiger-river-42',
    'purple tiger river 42',
    'purple-tiger-river-42\n',
    ' purple-tiger-river-42',
    'purple-tiger-river-4a',
    'purple_tiger_river_42',
    'p-tiger-river-42',
    'purple-tiger-river-42-extra',
    `${'a'.repeat(13)}-tiger-river-42`,
    'tïger-tiger-river-42',
  ])('rejects %j', (code) => expect(isSyncCode(code)).toBe(false));

  it('rejects things that are not strings', () => {
    for (const v of [undefined, null, 42, ['purple-tiger-river-42'], { toString: () => 'purple-tiger-river-42' }]) expect(isSyncCode(v)).toBe(false);
  });
});

describe('isProgressShape', () => {
  it('accepts real progress codes', () => {
    for (const g of Object.values(GOLDEN_CODES)) expect(isProgressShape(g.code)).toBe(true);
    expect(MAX_PROGRESS_CHARS).toBe(8000);
  });

  it('rejects empty, oversized, off-alphabet and non-string values', () => {
    expect(isProgressShape('')).toBe(false);
    expect(isProgressShape('A'.repeat(MAX_PROGRESS_CHARS))).toBe(true);
    expect(isProgressShape('A'.repeat(MAX_PROGRESS_CHARS + 1))).toBe(false);
    for (const bad of ['has space', 'pad==', 'plus+slash/', 'line\nbreak', '<script>', 'AAAA\u0000']) expect(isProgressShape(bad)).toBe(false);
    for (const v of [undefined, null, 7, ['AAAA']]) expect(isProgressShape(v)).toBe(false);
  });
});
