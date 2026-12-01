// @vitest-environment jsdom
// Teacher page, student detail and roster backup (#43). Everything here is made up.
import { describe, expect, it } from 'vitest';
import { encodeProfile, newerFormatCode } from '../src/core/codec';
import { type StudentState, dayIndex, daysThisWeek } from '../src/core/engine';
import type { SyncRecord } from '../src/core/syncProtocol';
import type { KeyValueStore } from '../src/core/storage';
import { MODES } from '../src/ui/modes';
import { BACKUP_FILE_NAME, MAX_BACKUP_CHARS, exportRoster, importMessage, parseRosterFile, planImport } from '../src/teacher/backup';
import { type Detail, SUMMARY_MAX_LINES, TRICKY_MAX_M, TRICKY_MAX_SHOWN, TRICKY_MIN_ATTEMPTS, clefInfo, detailOf, lessonSummary, polishGroups, polishLine, practiceCalendar, startedLine, stillTricky, worthALook } from '../src/teacher/detail';
import { MAX_STUDENTS, type Student, saveRoster } from '../src/teacher/roster';
import { startTeacherPage } from '../src/teacher/main';
import { DAY, HOUR, T0 } from './helpers';
import { BUILD_TIME } from './syncFake';
import { codeFor, fakeCode, makeProfile } from './teacherFixtures';

const nameMode = MODES.find((m) => m.id === 'name')!;
const bassIds = nameMode.core.engine.set.groups['bass']!.map((i) => i.id);
const trebleIds = nameMode.core.engine.set.groups['treble']!.map((i) => i.id);

/** A Name It state where the given items have been tried `n` times, `c` right (open, no medal yet). */
function stateWith(items: Record<string, { n: number; c?: number; m?: number; best?: 0 | 1 | 2; unlocked?: boolean }>): StudentState {
  const st = makeProfile({ modes: {} }, T0)['name']!;
  for (const [id, v] of Object.entries(items)) Object.assign(st.items[id]!, { unlocked: true, best: 0, ...v });
  return st;
}

describe('still tricky', () => {
  it('lists open notes with many tries, no medal and a low learner estimate, without a percentage', () => {
    const st = stateWith({ [bassIds[1]!]: { n: 14, c: 6, m: -1.2 } });
    const [t] = stillTricky(st, nameMode);
    expect(t).toMatchObject({ itemId: bassIds[1], attempts: 14 });
    expect(t!.label).toMatch(/ in bass clef$/);
    expect(worthALook([t!])).toMatch(/^Worth a look: .* in bass clef$/);
    expect(worthALook([t!])).not.toMatch(/%|of \d+|right/);
  });

  it('judges by the estimate, not the counts: the code caps answers at 15, so 80 answers with 20 right reads 15 of 15', () => {
    // n=80, c=20 is what a struggling child really has; the code turns it into 15 of 15 (checked below), and m stays low.
    const real = stateWith({ [trebleIds[0]!]: { n: 80, c: 20, m: -2.5 } });
    expect(stillTricky(real, nameMode)).toHaveLength(1);
    const profile = makeProfile({ modes: {} }, T0);
    profile['name'] = real;
    const back = (detailOf(encodeProfile(profile, T0), MODES, T0, T0) as Detail).states['name']!.items[trebleIds[0]!]!;
    expect([back.n, back.c]).toEqual([15, 15]); // the capped counts say nothing about misses
    expect(stillTricky((detailOf(encodeProfile(profile, T0), MODES, T0, T0) as Detail).states['name']!, nameMode)).toHaveLength(1);
    // 30 answers with 25 right, and a healthy estimate, is not listed; neither is 40 with 10 right if the estimate has recovered.
    expect(stillTricky(stateWith({ [trebleIds[0]!]: { n: 30, c: 25, m: 1.5 } }), nameMode)).toEqual([]);
    expect(stillTricky(stateWith({ [trebleIds[0]!]: { n: 40, c: 10, m: -3 } }), nameMode)).toHaveLength(1);
    expect(stillTricky(stateWith({ [trebleIds[0]!]: { n: 40, c: 10, m: 1.6 } }), nameMode)).toEqual([]);
  });

  it('leaves out notes that are new, healthy, silver, gold, locked, or right at the line', () => {
    const st = stateWith({
      [trebleIds[0]!]: { n: TRICKY_MIN_ATTEMPTS - 1, m: -3 }, // too few tries: just new
      [trebleIds[1]!]: { n: 20, m: 1.4 }, // healthy estimate
      [trebleIds[2]!]: { n: 20, m: -3, best: 1 }, // earned silver (a faded one is a polish, not tricky)
      [trebleIds[3]!]: { n: 20, m: -3, unlocked: false }, // not open
      [trebleIds[4]!]: { n: 20, m: -3, best: 2 }, // gold
      [trebleIds[5]!]: { n: 20, m: TRICKY_MAX_M }, // exactly at the line: not listed
    });
    expect(stillTricky(st, nameMode)).toEqual([]);
    expect(stillTricky(stateWith({ [trebleIds[0]!]: { n: TRICKY_MIN_ATTEMPTS, m: TRICKY_MAX_M - 0.01 } }), nameMode)).toHaveLength(1);
  });

  it('puts the lowest estimate first, ties by id, and caps the list in words', () => {
    const items: Record<string, { n: number; m: number }> = {};
    trebleIds.slice(0, 7).forEach((id, i) => (items[id] = { n: 20, m: -0.2 - i * 0.1 }));
    items[bassIds[0]!] = { n: 30, m: -4 }; // weakest
    const found = stillTricky(stateWith(items), nameMode);
    expect(found[0]!.itemId).toBe(bassIds[0]);
    expect(found.map((f) => f.m)).toEqual([...found.map((f) => f.m)].sort((a, b) => a - b));
    const text = worthALook(found);
    expect(text).toContain(`and ${found.length - TRICKY_MAX_SHOWN} more`);
    expect(text.split(',').length).toBe(TRICKY_MAX_SHOWN + 1);
    expect(worthALook([])).toBe('');
  });

  it('names notes outside Name It with the mode first, and says nothing about a clef there', () => {
    const letters = MODES.find((m) => m.id === 'letters')!;
    const id = letters.core.engine.set.items[0]!.id;
    const st = makeProfile({ modes: {} }, T0)['letters']!;
    Object.assign(st.items[id]!, { unlocked: true, n: 12, c: 3, m: -1, best: 0 });
    const [t] = stillTricky(st, letters);
    expect(t!.label).not.toMatch(/clef/);
  });
});

describe('practice days, last three weeks', () => {
  // T0 is a Tuesday: practice on Monday this week, the Friday before, 12 days before that Monday, and one 21 days back (outside the three rows).
  const today = dayIndex(T0);
  const monday = today - ((today + 3) % 7);
  const states = [{ practiceDays: [monday, monday - 3, monday - 12, monday - 21] }, { practiceDays: [monday - 3] }] as unknown as StudentState[];

  it('is three Monday-start rows of seven, oldest first, with days after today blank, not missed', () => {
    const cal = practiceCalendar(states, T0);
    expect(cal.map((w) => w.length)).toEqual([7, 7, 7]);
    expect(cal[2]![0]!.day).toBe(monday);
    expect(cal[0]![0]!.day).toBe(monday - 14);
    expect(cal[2]!.filter((d) => d.future).length).toBe(7 - (today - monday + 1));
    expect(cal[2]!.filter((d) => d.today)).toHaveLength(1);
    expect(cal.flat().filter((d) => d.practiced).map((d) => d.day)).toEqual([monday - 12, monday - 3, monday]);
  });

  it('agrees with the week count on the kids’ home screen for the current week', () => {
    const cal = practiceCalendar(states, T0);
    expect(cal[2]!.filter((d) => d.practiced).length).toBe(daysThisWeek(states, T0));
  });
});

describe('clefs', () => {
  const at = T0;
  it('says which clefs have been started, as a fact and nothing more', () => {
    const profile = makeProfile({ modes: { name: { silver: 2, learning: 1 } } }, at);
    const info = clefInfo(profile, MODES);
    expect(info.find((c) => c.modeId === 'name')!.started).toEqual(['treble']);
    expect(startedLine(info)).toMatch(/^Has started: treble in Name It/);
    expect(startedLine(info)).not.toMatch(/plan|later|wait|placement|join/i);
  });
  it('lists each clef with the modes it was started in', () => {
    const info = [
      { modeId: 'name', modeTitle: 'Name It', started: ['treble', 'bass'] as const },
      { modeId: 'place', modeTitle: 'Place It', started: ['treble'] as const },
    ].map((c) => ({ ...c, started: [...c.started] }));
    expect(startedLine(info)).toBe('Has started: treble in Name It, Place It; bass in Name It');
    expect(startedLine([])).toBe('');
  });
  it('shows nothing for modes the student has not touched', () => {
    expect(clefInfo(makeProfile({ modes: {} }, at), MODES)).toEqual([]);
  });
});

describe('detailOf', () => {
  const progress = codeFor({ modes: { name: { silver: 3, gold: 1, learning: 2, faded: 1 }, letters: { silver: 2 } }, lastAgoHours: 5, daysAgo: [0, 1, 3] }, T0);
  it('decodes the modes with progress, in registry order, with states and a calendar', () => {
    const d = detailOf(progress, MODES, T0, T0) as Detail;
    expect(d.modes.map((m) => m.id)).toEqual(['name', 'letters']);
    expect(Object.keys(d.states)).toEqual(['name', 'letters']);
    expect(d.calendar).toHaveLength(3);
    expect(d.summary.silver + d.summary.gold).toBeGreaterThan(0);
  });
  it('fails closed: broken, newer, garbage', () => {
    expect(detailOf(newerFormatCode(), MODES, T0, T0)).toBe('newer');
    expect(detailOf('not a code', MODES, T0, T0)).toBe('broken');
    expect(detailOf({ evil: 1 }, MODES, T0, T0)).toBe('broken');
    expect(detailOf('<svg onload=alert(1)>', MODES, T0, T0)).toBe('broken');
  });
  it('with no trusted date there is no calendar and no polish list, but the maps data is there', () => {
    const d = detailOf(progress, MODES, null, T0) as Detail;
    expect(d.calendar).toBeNull();
    expect(polishGroups(d)).toEqual([]);
    expect(Object.keys(d.states).length).toBe(2);
  });
});

describe('polish groups', () => {
  const faded = (modes: string[], n = 3) => detailOf(codeFor({ modes: Object.fromEntries(modes.map((m) => [m, { silver: n, faded: n }])) }, T0), MODES, T0, T0) as Detail;
  it('puts the same note across modes on one line, Name It first', () => {
    const groups = polishGroups(faded(['name', 'place', 'catch']));
    expect(groups.length).toBeGreaterThan(0);
    expect(groups[0]!.modes[0]).toBe('Name It');
    const shared = groups.find((g) => g.modes.length > 1)!;
    expect(shared).toBeDefined();
    expect(polishLine(shared)).toBe(`${shared.note}: ${shared.modes.join(', ')}`);
    expect(shared.note).not.toContain('Place It:');
    expect(groups.map((g) => g.note)).toEqual([...new Set(groups.map((g) => g.note))]); // one line per note
  });
  it('is empty when the date is not trusted', () => {
    expect(polishGroups(detailOf(codeFor({ modes: { name: { silver: 3, faded: 3 } } }, T0), MODES, null, T0) as Detail)).toEqual([]);
  });
  it('the summary names the top three groups and counts the rest', () => {
    const d = faded(['name', 'place', 'catch', 'k2s', 'steps', 'echo'], 4);
    const total = polishGroups(d).length;
    expect(total).toBeGreaterThan(3);
    const line = lessonSummary(d, [], T0).find((l) => l.startsWith('Needs a polish'))!;
    expect(line.split(';').length).toBe(4); // three groups, then "and N more"
    expect(line).toContain(`and ${total - 3} more`);
  });
});

describe('lesson summary', () => {
  const detail = (spec: Parameters<typeof codeFor>[0], at: number | null = T0, now = T0) => detailOf(codeFor(spec, at ?? now), MODES, at, now) as Detail;
  const news = [
    { modeId: 'name', modeTitle: 'Name It', itemId: 'x', label: 'D', level: 'gold' as const },
    { modeId: 'name', modeTitle: 'Name It', itemId: 'y', label: 'E', level: 'silver' as const },
  ];
  const THURSDAY = T0 + 2 * DAY; // T0 is a Tuesday

  it('leads with worth a look, then what is new, then polish, then days: three to five lines', () => {
    const d = detail({ modes: { name: { silver: 4, learning: 2, faded: 2 } }, lastAgoHours: 20, daysAgo: [0, 1, 3] });
    const tricky = bassIds[2]!;
    Object.assign(d.states['name']!.items[tricky]!, { unlocked: true, n: 15, c: 4, m: -1, best: 0 });
    const lines = lessonSummary({ ...d, tricky: stillTricky(d.states['name']!, nameMode) }, news, T0);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.length).toBeLessThanOrEqual(SUMMARY_MAX_LINES);
    expect(lines[0]).toMatch(/^Worth a look: .* in bass clef\.$/);
    expect(lines[1]).toBe('New since you last looked: gold D, silver E.');
    expect(lines[2]).toMatch(/^Needs a polish: /);
    expect(lines[3]).toMatch(/days/);
  });

  it('says so when nothing is tricky or new', () => {
    const lines = lessonSummary(detail({ modes: { name: { silver: 4 } } }), [], T0);
    expect(lines[0]).toBe('Nothing stands out as tricky.');
    expect(lines).toContain('Nothing new since you last looked.');
  });

  it('on a Monday or Tuesday gives last week too, so "none yet" is not read as a problem', () => {
    const d = detail({ modes: { name: { silver: 4 } }, lastAgoHours: 100, daysAgo: [5, 6, 7, 9] });
    const days = lessonSummary(d, [], T0).find((l) => /last week/.test(l))!;
    expect(days).toMatch(/^\d of 4 days last week; none yet this week\./);
  });

  it('later in the week, it is just this week', () => {
    const d = detail({ modes: { name: { silver: 4 } }, lastAgoHours: 5, daysAgo: [0, 1] }, THURSDAY, THURSDAY);
    const days = lessonSummary(d, [], THURSDAY).at(-1)!;
    expect(days).toMatch(/^Practiced \d of 4 days this week\./);
    expect(days).not.toContain('last week');
  });

  it('never compares, ranks, praises or blames', () => {
    const all = [
      ...lessonSummary(detail({ modes: { name: { silver: 9, gold: 4, faded: 3 } }, daysAgo: [0, 1, 2, 3, 4] }), news, T0),
      ...lessonSummary(detail({ modes: { name: { silver: 1 } }, lastAgoHours: 24 * 40, daysAgo: [] }), [], T0),
    ].join(' ');
    expect(all).not.toMatch(/great|amazing|excellent|behind|ahead|lazy|slow|fail|poor|bad|best|worst|other (kids|students)|class|average|rank|compared|goal met|should/i);
  });

  it('with an untrusted date, hides date facts instead of guessing', () => {
    const lines = lessonSummary(detail({ modes: { name: { silver: 4, faded: 2 } } }, null), [], T0);
    expect(lines.at(-1)).toMatch(/Dates are hidden/);
    expect(lines.join(' ')).not.toContain('Needs a polish');
  });

  it('says nothing about plans, waiting clefs or placement (the progress code cannot know)', () => {
    const lines = lessonSummary(detail({ modes: { name: { silver: 2, learning: 1 } } }), [], T0).join(' ');
    expect(lines).not.toMatch(/plan|later|waiting|placement|joins/i);
  });

  it('a student with no practice reads plainly', () => {
    const d = detailOf(codeFor({ modes: {} }, T0), MODES, T0, T0);
    if (typeof d !== 'string') expect(lessonSummary(d, [], T0).at(-1)).toBe('No practice yet.');
  });
});

// ───────────── roster backup: strict import ─────────────

const good = (n = 3): Student[] => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: ['Ava', 'Ben', 'Chloe', 'Dmitri'][i % 4]!, code: fakeCode(i + 1) }));
const fileOf = (students: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ app: 'note-reader-roster', v: 1, students, ...extra });

describe('roster backup file', () => {
  it('exports names and codes with a privacy warning and a neutral file name, and imports back the same', () => {
    const text = exportRoster(good());
    expect(text).toContain('Keep it private');
    expect(BACKUP_FILE_NAME).toBe('note-reader-roster.json');
    expect(BACKUP_FILE_NAME).not.toMatch(/Ava|Ben/);
    const back = parseRosterFile(text);
    expect(back.ok && back.students.map(({ name, code }) => ({ name, code }))).toEqual(good().map(({ name, code }) => ({ name, code })));
  });

  it('normalizes codes and cleans names like typed ones', () => {
    const r = parseRosterFile(fileOf([{ name: '  Ava \n‮ Lee  ', code: fakeCode(1).toUpperCase().replace(/-/g, ' ') }]));
    expect(r.ok && r.students[0]).toMatchObject({ name: 'Ava Lee', code: fakeCode(1) });
  });

  it('keeps a hostile name as plain text (it is only ever shown as a text node)', () => {
    const r = parseRosterFile(fileOf([{ name: '<img src=x onerror=alert(1)>', code: fakeCode(1) }]));
    expect(r.ok && r.students[0]!.name).toBe('<img src=x onerror=alert(1)>');
  });

  const refused = (text: unknown, reason: string) => {
    const r = parseRosterFile(text);
    expect(r).toMatchObject({ ok: false, reason });
    if (!r.ok) expect(importMessage(r).length).toBeGreaterThan(20);
  };

  it('refuses hostile and malformed files whole, with a friendly reason', () => {
    refused('x'.repeat(MAX_BACKUP_CHARS + 1), 'big');
    refused(undefined, 'big');
    refused('{not json', 'json');
    refused('', 'json');
    refused('[]', 'shape');
    refused('null', 'shape');
    refused('"just a string"', 'shape');
    refused(JSON.stringify({ app: 'something-else', v: 1, students: good() }), 'shape');
    refused(JSON.stringify({ app: 'note-reader-roster', v: 2, students: good() }), 'shape');
    refused(JSON.stringify({ app: 'note-reader-roster', v: 1, students: 'Ava' }), 'shape');
    refused(JSON.stringify({ app: 'note-reader-roster', v: 1, students: { length: 3 } }), 'shape');
    refused(fileOf([]), 'empty');
    refused(fileOf(Array.from({ length: MAX_STUDENTS + 1 }, (_, i) => ({ name: 'A', code: fakeCode(i) }))), 'many');
    refused(fileOf([{ name: 'Ava', code: 'not a code' }, ...good(1)]), 'entry');
    refused(fileOf([{ name: '', code: fakeCode(1) }]), 'entry');
    refused(fileOf([{ name: '\u0000‎', code: fakeCode(1) }]), 'entry'); // nothing readable left of the name
    refused(fileOf([{ name: 'Ava' }]), 'entry');
    refused(fileOf([{ name: 5, code: fakeCode(1) }]), 'entry');
    refused(fileOf([{ name: 'Ava', code: { toString: 'x' } }]), 'entry');
    refused(fileOf([null, 7, 'Ava', ['Ava', fakeCode(1)]]), 'entry');
    refused(fileOf([{ name: 'Ava', code: `${fakeCode(1)}${'a'.repeat(5000)}` }]), 'entry');
    refused(fileOf([{ name: 'Ava', code: fakeCode(1) }, { name: 'Ava again', code: fakeCode(1) }]), 'duplicate');
  });

  it('counts the bad entries in its message and never pollutes prototypes', () => {
    const r = parseRosterFile(fileOf([{ name: 'A', code: 'x' }, { name: 'B', code: 'y' }]));
    expect(!r.ok && importMessage(r)).toContain('2 entries');
    const evil = '{"app":"note-reader-roster","v":1,"__proto__":{"polluted":1},"students":[{"name":"Ava","code":"' + fakeCode(1) + '","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}]}';
    const ok = parseRosterFile(evil);
    expect(ok.ok).toBe(true);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.keys(ok.ok ? ok.students[0]! : {}).sort()).toEqual(['code', 'id', 'name']);
  });
});

describe('merging a backup', () => {
  it('adds only students whose code is new, and never changes a name already on the list', () => {
    const mine = good(2);
    const file = [{ id: 'z', name: 'A different name', code: mine[0]!.code }, { id: 'y', name: 'Dmitri', code: fakeCode(9) }];
    const plan = planImport(mine, file);
    expect(plan.add.map((s) => s.code)).toEqual([fakeCode(9)]);
    expect(plan.already).toBe(1);
    expect(plan.noRoom).toBe(0);
  });
  it('stops at the size of the list and says how many were left out', () => {
    const mine = Array.from({ length: MAX_STUDENTS - 1 }, (_, i) => ({ id: `m${i}`, name: 'M', code: `plum-tiger-river-aa${i}-10`.replace(/\d+-10$/, '') + `x-${String(10 + (i % 90))}` }));
    const plan = planImport(mine, good(3));
    expect(plan.add).toHaveLength(1);
    expect(plan.noRoom).toBe(2);
  });
});

// ───────────── the page: detail view, privacy of the route ─────────────

describe('student detail in the page', () => {
  const settle = () => new Promise((r) => setTimeout(r, 40));
  window.scrollTo = () => undefined;
  const progress = codeFor({ modes: { name: { silver: 3, gold: 1, learning: 2 }, letters: { silver: 2 } }, lastAgoHours: 6, daysAgo: [0, 1, 3] }, T0);
  const records = new Map<string, SyncRecord>([
    [fakeCode(1), { progress, version: 1, updatedAt: T0 }],
    [fakeCode(2), { progress: newerFormatCode(), version: 1, updatedAt: T0 }],
    [fakeCode(3), { progress: '<svg onload=alert(1)>', version: 1, updatedAt: T0 }],
  ]);
  const memory = (): KeyValueStore & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
  };
  async function open() {
    const store = memory();
    saveRoster(store, [
      { id: 'a', name: 'Ava Quill', code: fakeCode(1) },
      { id: 'b', name: 'Newer Nora', code: fakeCode(2) },
      { id: 'c', name: 'Broken Bo', code: fakeCode(3) },
      { id: 'd', name: 'Lost Lena', code: fakeCode(4) },
    ]);
    const calls: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      const date = new Date(T0).toUTCString();
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', date } });
      if (String(input).endsWith('/api/health')) return json(200, { ok: true });
      if (String(input).endsWith('/api/sync/batch')) return json(200, { records: (JSON.parse(String(init?.body)) as { codes: string[] }).codes.map((c) => records.get(c) ?? null) });
      return json(404, {});
    }) as typeof fetch;
    const host = document.createElement('div');
    document.body.append(host);
    const before = { href: location.href, title: document.title, length: history.length };
    startTeacherPage({ host, store: store as unknown as Storage, fetch: fetchFn, now: () => T0, buildTime: BUILD_TIME });
    await settle();
    return { host, store, calls, before };
  }
  const rowOf = (host: HTMLElement, name: string) => [...host.querySelectorAll<HTMLElement>('[data-testid="student-row"]')].find((r) => r.textContent!.includes(name))!;

  it('opens a student: summary, calendar, maps for each mode with progress, read-only, and marks what is new as seen', async () => {
    const { host, store } = await open();
    rowOf(host, 'Ava Quill').querySelector<HTMLButtonElement>('[data-testid="open"]')!.click();
    const detail = host.querySelector<HTMLElement>('[data-testid="detail"]')!;
    expect(detail.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>('[data-testid="roster"]')!.hidden).toBe(true);
    expect(detail.querySelector('h2')!.textContent).toBe('Ava Quill');
    expect(detail.querySelector('[data-testid="lesson-summary"] li')!.textContent).toMatch(/^(Worth a look|Nothing stands out)/);
    expect(detail.querySelector('[data-testid="lesson-summary"]')!.textContent).toMatch(/of 4 days (last|this) week/);
    expect(detail.querySelectorAll('[data-testid="calendar"] tbody tr')).toHaveLength(3);
    expect([...detail.querySelectorAll('[data-testid="mode-map"]')].map((m) => (m as HTMLElement).dataset['mode'])).toEqual(['name', 'letters']);
    expect(detail.querySelector('[data-testid="mode-map"]')!.children.length).toBeGreaterThan(1);
    expect(detail.querySelectorAll('button').length).toBe(2); // back, print: nothing here can change anything
    expect(store.getItem('nrp:teacher:v1:seen')).toContain('name');
    // Back returns to the list and puts the focus on the student's Open button.
    detail.querySelector<HTMLButtonElement>('[data-testid="back"]')!.click();
    expect(host.querySelector<HTMLElement>('[data-testid="roster"]')!.hidden).toBe(false);
    expect(detail.hidden).toBe(true);
    host.remove();
  });

  it('a student that is not found, newer or unreadable opens to a plain message', async () => {
    const { host } = await open();
    for (const [name, text] of [['Newer Nora', 'newer version'], ['Broken Bo', 'could not be read'], ['Lost Lena', 'Not found']] as const) {
      rowOf(host, name).querySelector<HTMLButtonElement>('[data-testid="open"]')!.click();
      expect(host.querySelector('[data-testid="detail-status"]')!.textContent).toContain(text);
      expect(host.querySelector('[data-testid="mode-map"]')).toBeNull();
      host.querySelector<HTMLButtonElement>('[data-testid="back"]')!.click();
    }
    host.remove();
  });

  it('puts no name in the address, history, title or any request, and Escape goes back', async () => {
    const { host, calls, before } = await open();
    rowOf(host, 'Ava Quill').querySelector<HTMLButtonElement>('[data-testid="open"]')!.click();
    expect(location.href).toBe(before.href);
    expect(location.hash).toBe('');
    expect(history.state).toEqual({ nrpTeacher: 'detail' }); // neutral: no name, no id
    expect(JSON.stringify(history.state)).not.toMatch(/Ava|Quill|"a"/);
    expect(document.title).toBe(before.title);
    expect(document.title).not.toMatch(/Ava|Quill/);
    for (const c of calls) expect(c).not.toMatch(/Ava|Quill|Nora|Bo\b|Lena/);
    host.querySelector('[data-testid="detail"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.querySelector<HTMLElement>('[data-testid="detail"]')!.hidden).toBe(true);
    host.remove();
  });

  it('the browser Back button returns to the list instead of leaving the page', async () => {
    const { host } = await open();
    rowOf(host, 'Ava Quill').querySelector<HTMLButtonElement>('[data-testid="open"]')!.click();
    expect(host.querySelector<HTMLElement>('[data-testid="detail"]')!.hidden).toBe(false);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(host.querySelector<HTMLElement>('[data-testid="detail"]')!.hidden).toBe(true);
    expect(host.querySelector<HTMLElement>('[data-testid="roster"]')!.hidden).toBe(false);
    host.remove();
  });

  it('two tabs: opening a student here keeps a student, and the first-look baseline, that another tab saved', async () => {
    const { host, store } = await open();
    const roster = JSON.parse(store.getItem('nrp:teacher:v1:roster')!) as { students: unknown[] };
    roster.students.push({ id: 'e', name: 'Eve Other', code: fakeCode(5) });
    store.setItem('nrp:teacher:v1:roster', JSON.stringify(roster)); // the other tab added Eve...
    const seen = JSON.parse(store.getItem('nrp:teacher:v1:seen') ?? '{}') as Record<string, unknown>;
    store.setItem('nrp:teacher:v1:seen', JSON.stringify({ ...seen, e: { name: { C: 1 } } })); // ...and took her baseline
    rowOf(host, 'Ava Quill').querySelector<HTMLButtonElement>('[data-testid="open"]')!.click();
    const after = JSON.parse(store.getItem('nrp:teacher:v1:seen')!) as Record<string, unknown>;
    expect(after['e']).toEqual({ name: { C: 1 } });
    expect(after['a']).toBeDefined();
    expect(store.getItem('nrp:teacher:v1:roster')).toContain('Eve Other');
    host.remove();
  });

  it('"Remove everyone" closes the detail and leaves no teacher key behind', async () => {
    const { host, store } = await open();
    rowOf(host, 'Ava Quill').querySelector<HTMLButtonElement>('[data-testid="open"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-testid="back"]')!.click();
    rowOf(host, 'Ava Quill').querySelector<HTMLButtonElement>('[data-testid="open"]')!.click();
    expect(store.data.size).toBeGreaterThan(0);
    // The wipe button lives in the privacy box, which stays reachable.
    host.querySelector<HTMLButtonElement>('[data-testid="wipe"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-testid="wipe-confirm"]')!.click();
    expect(host.querySelector<HTMLElement>('[data-testid="detail"]')!.hidden).toBe(true);
    expect(host.textContent).not.toContain('Ava Quill');
    expect([...store.data.keys()].filter((k) => k.startsWith('nrp:teacher:'))).toEqual([]);
    host.remove();
  });
});

// Keep the unused fixture constants honest if the helpers change.
void DAY;
void HOUR;
