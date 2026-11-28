// The inline pre-bundle theme script (src/ui/themeBootScript.ts) must agree with themes.ts.
import { describe, expect, it } from 'vitest';
import { SETTINGS_KEY } from '../src/core/storage';
import { DEFAULT_THEME, THEMES } from '../src/core/themes';
import { themeBootScript } from '../src/ui/themeBootScript';

function run(saved: string | null | 'throw') {
  const props: Record<string, string> = {};
  const meta = { content: '#fff8ec' };
  const html = {
    dataset: {} as Record<string, string>,
    style: {
      colorScheme: '',
      backgroundColor: '',
      setProperty: (k: string, v: string) => (props[k] = v),
    },
  };
  const localStorage = {
    getItem: (k: string) => {
      if (saved === 'throw') throw new Error('blocked');
      return k === SETTINGS_KEY ? saved : null;
    },
  };
  const document = { documentElement: html, querySelector: () => meta };
  new Function('document', 'localStorage', themeBootScript())(document, localStorage);
  return {
    id: html.dataset.theme,
    props,
    scheme: html.style.colorScheme,
    bgInline: html.style.backgroundColor,
    meta: meta.content,
  };
}

describe('themeBootScript', () => {
  it.each(THEMES.map((t) => [t.id, t] as const))('matches themes.ts for %s', (id, t) => {
    const r = run(JSON.stringify({ theme: id }));
    expect(r.id).toBe(id);
    expect(r.props['--bg']).toBe(t.colors.bg);
    expect(r.props['--sky']).toBe(t.colors.sky);
    expect(r.meta).toBe(t.colors.bg);
    expect(r.bgInline).toBe(t.colors.bg);
    expect(r.scheme).toBe(t.dark ? 'dark' : 'light');
  });

  it.each([
    null,
    '{bad json',
    JSON.stringify({ theme: 'nope' }),
    JSON.stringify({ theme: '__proto__' }),
    'throw' as const,
  ])('falls back silently to the default for %s', (saved) => {
    expect(run(saved).id).toBe(DEFAULT_THEME);
  });
});
