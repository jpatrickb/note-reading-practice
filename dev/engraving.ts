// Dev-only gallery of staff engraving cases (issue #128). Nothing here ships (it is not in the build).
//
// Run:   npx vite --port 4196     then open   http://localhost:4196/dev/engraving.html
// Query: ?w=390   draw each tune in a column this wide (default 1180)
//        ?cursor=3  reading cursor on event 3 of every tune
//        ?dim=1   dim the first half of every tune
import '../src/styles.css';
import { parseTune } from '../src/core/tune';
import { mountStaffSequence } from '../src/render/staffSequence';
import { tuneStaff } from '../src/render/tuneStaff';
import { bootTheme } from '../src/ui/theme';
import { ENGRAVING_CASES } from './engraving-cases';

bootTheme();
const params = new URLSearchParams(location.search);
const width = Number(params.get('w') ?? 1180);
const cursor = params.get('cursor') === null ? undefined : Number(params.get('cursor'));
const app = document.getElementById('app')!;
app.style.width = `${width}px`;

for (const c of ENGRAVING_CASES) {
  const tune = parseTune(c.id, c.text);
  const { events, options } = tuneStaff(tune);
  const dim = params.get('dim') ? events.map((_, i) => i < events.length / 2) : undefined;
  const sec = document.createElement('section');
  sec.dataset.case = c.id;
  sec.style.cssText = 'margin: 0 0 14px; padding: 6px 8px; background: var(--card, #fff); border-radius: 12px;';
  const h = document.createElement('h2');
  h.textContent = c.title;
  h.style.cssText = 'font: 700 14px sans-serif; margin: 0';
  const p = document.createElement('p');
  p.textContent = c.look;
  p.style.cssText = 'font: 12px sans-serif; margin: 0 0 2px; opacity: 0.7';
  const scale = 1.1; // CSS px per viewBox unit (songs on a phone use 1.1)
  const m = mountStaffSequence(events, tune.clef, { ...options, cursor, dim, maxWidth: Math.floor((width - 40) / scale), minScale: scale }, c.title);
  sec.append(h, p, m.el);
  app.append(sec);
}
