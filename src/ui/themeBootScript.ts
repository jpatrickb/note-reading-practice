// The tiny inline script that paints the saved theme before the bundle loads (issue #21), so a
// returning kid on a dark theme never sees a flash of the default one. It carries only each theme's
// background, sky and dark flag, generated from themes.ts (so they can't drift; tests/theme-boot.test.ts
// runs it against every theme). bootTheme (theme.ts) stays the source of truth and re-applies everything.
//
// No CSP today (public/_headers has none). If one is ever added, this inline script needs a
// 'sha256-...' hash (or nonce) in script-src; the hash is of the exact text this function returns.

import { SETTINGS_KEY } from '../core/storage';
import { DEFAULT_THEME, THEMES } from '../core/themes';

export function themeBootScript(): string {
  const table: Record<string, [string, string, number]> = {};
  for (const t of THEMES) table[t.id] = [t.colors.bg, t.colors.sky, t.dark ? 1 : 0];
  return (
    `(function(){var T=${JSON.stringify(table)},id=${JSON.stringify(DEFAULT_THEME)};` +
    `try{var s=JSON.parse(localStorage.getItem(${JSON.stringify(SETTINGS_KEY)})).theme;if(T.hasOwnProperty(s))id=s}catch(e){}` +
    `var t=T[id],h=document.documentElement,m=document.querySelector('meta[name=theme-color]');` +
    `h.dataset.theme=id;h.style.backgroundColor=t[0];h.style.setProperty('--bg',t[0]);h.style.setProperty('--sky',t[1]);` +
    `h.style.colorScheme=t[2]?'dark':'light';if(m)m.content=t[0]})()`
  );
}
