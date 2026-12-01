// The inline load-recovery script (#174). Its behavior is covered end to end in e2e/load-recovery.spec.ts;
// here we check it can be inlined safely and that index.html puts it ahead of everything that can fail.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RETRY_PARAM, loadRecoveryScript } from '../src/ui/loadRecoveryScript';

describe('loadRecoveryScript', () => {
  const js = loadRecoveryScript();

  it('is valid script text that can sit inside <script>', () => {
    expect(() => new Function(js)).not.toThrow();
    expect(js).not.toMatch(/<\/script/i);
  });

  it('guards the retry by the URL (never storage) and never touches saved data', () => {
    expect(js).toContain(`/[?&]${RETRY_PARAM}=/`);
    expect(js).not.toMatch(/localStorage|sessionStorage|indexedDB|caches\./);
  });

  it('has a placeholder in index.html ahead of everything else that can fail', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html.indexOf('<!--load-recovery-->')).toBeGreaterThan(-1);
    expect(html.indexOf('<!--load-recovery-->')).toBeLessThan(html.indexOf('<!--theme-boot-->'));
  });
});
