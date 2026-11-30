// The new menu's scenery (#136): every row's ground in every theme keeps the edges that touch it readable, every
// theme has its own scenery, and every game and category has its own icon.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { THEMES, blend, contrast, deltaE } from '../src/core/themes';
import { GAME_ICONS, GROUP_ICONS, GROUP_TITLES, HILLS, ORNAMENTS, ORNAMENT_SPOTS } from '../src/ui/menuArt';
import { MODE_GROUPS } from '../src/ui/mode';
import { MODES } from '../src/ui/modes';

// The five rows blend the ground toward the page (menuNew.css: --mix per row).
const MIXES = [70, 78, 86, 93, 100];
const css = readFileSync(new URL('../src/ui/menuNew.css', import.meta.url), 'utf8');

describe('the rows of scenery', () => {
  it('uses the same five blends as the stylesheet', () => {
    const declared = [...css.matchAll(/\.nm-row:nth-child\((\d)\) \{ --mix: (\d+)%; \}/g)].map((m) => Number(m[2]));
    expect(declared).toEqual(MIXES);
    expect(HILLS.length).toBe(5);
  });

  for (const theme of THEMES) {
    describe(theme.name, () => {
      for (const mix of MIXES) {
        const ground = blend(theme.colors.land, theme.colors.bg, mix / 100);
        it(`ground at ${mix}%: outline, focus ring, sign and card edges all read`, () => {
          expect(contrast(theme.colors.primary, ground), 'start-here outline').toBeGreaterThanOrEqual(3);
          expect(contrast(theme.colors.ink, ground), 'focus ring').toBeGreaterThanOrEqual(3);
          expect(contrast(theme.colors.selected, ground), 'category sign').toBeGreaterThanOrEqual(3);
          expect(deltaE(theme.colors.card, ground), 'game card against the ground').toBeGreaterThanOrEqual(12);
        });
      }
      it('has its own scenery to stand on the hills', () => {
        expect(ORNAMENTS[theme.id]?.length).toBeGreaterThanOrEqual(3);
      });
    });
  }

  it('has a spot for scenery on every row, two per row', () => {
    expect(ORNAMENT_SPOTS.length).toBeGreaterThanOrEqual(5);
    for (const spots of ORNAMENT_SPOTS) expect(spots.length).toBe(2);
  });
});

describe('icons and signs', () => {
  it('every registered game has its own icon, and none shares another game icon', () => {
    for (const m of MODES) expect(GAME_ICONS[m.id], `${m.id} has no menu icon`).toBeTruthy();
    const paths = [...MODES.map((m) => m.id), 'songs', 'compose'].map((id) => GAME_ICONS[id]);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('has the five category signs, each with an icon and a short title', () => {
    expect(MODE_GROUPS.map((g) => GROUP_TITLES[g.id])).toEqual(['Read notes', 'Find keys', 'Letters and chords', 'Listen', 'Make music']);
    const paths = MODE_GROUPS.map((g) => GROUP_ICONS[g.id]);
    expect(paths.every(Boolean)).toBe(true);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
