// Timing of the sync stuffing check on the largest progress code (not part of CI: wall-clock is noisy).
// Run: npx vitest run --config tests/measure/vitest.config.ts sync-cpu
// Workers' free limit is 10 ms of CPU a request. Last measured (node): decode + re-encode median 2.2 ms, p95 3.4 ms.
import { it } from 'vitest';
import { decodeProfileSections, encodeProfile } from '../../src/core/codec';
import { dayIndex } from '../../src/core/engine';
import { CORE_MODES } from '../../src/core/modes';
import { DAY, T0, seededRng } from '../helpers';

const NOW = T0 + 50 * DAY;

it('decode + re-encode of the worst-case code', () => {
  const profile = Object.fromEntries(
    CORE_MODES.map((m, k) => {
      const rng = seededRng(40 + k);
      const s = m.engine.newStudent();
      s.rtBaseline = 2340;
      for (const id in s.items) {
        const n = 5 + Math.floor(rng() * 200);
        s.items[id] = { unlocked: true, m: rng() * 12 - 6, s: 2 + rng() * 3000, n, c: Math.floor(n * (0.6 + rng() * 0.4)), last: NOW - Math.floor(rng() * 400 * DAY), rt: 400 + Math.floor(rng() * 8000), best: 0, silverDay: -1 };
      }
      s.practiceDays.push(dayIndex(NOW));
      return [m.id, s];
    }),
  );
  const code = encodeProfile(profile as never, NOW);
  const times: number[] = [];
  for (let i = 0; i < 80; i++) {
    const a = performance.now();
    const d = decodeProfileSections(code, NOW);
    encodeProfile(Object.fromEntries(d.present.map((id) => [id, d.profile[id]])), NOW);
    times.push(performance.now() - a);
  }
  times.sort((x, y) => x - y);
  console.log(`code ${code.length} chars: median ${times[40]!.toFixed(2)} ms, p95 ${times[76]!.toFixed(2)} ms`);
});
