// The teacher page (#42): a roster kept on this device, and a calm one-screen overview of who practiced
// and what they newly mastered. Read-only: it never writes to the server (see api.ts).
//
// Privacy: names live only in this browser's localStorage. They are never sent, logged, or put in a
// URL; the server knows only the secret sync codes. Everything from the server is untrusted and is
// shown as text (no HTML is ever built from it).
//
// Student detail (#43) is a view inside this page: no route, no history entry, no name anywhere outside
// the page body. Opening a student counts as looking (`markSeen`). `[data-hook="roster-tools"]` holds the
// roster backup (download a file; pick a file to merge): the file never leaves the device. Nothing new is
// stored by the detail view or the import, so "Remove everyone" already forgets everything.

import '../styles.css';
import './teacher.css';
import { MODES } from '../ui/modes';
import { h, clear } from '../ui/dom';
import { type Limits, type LookupResult, type ApiDeps, freshLimits, loadBatch, loadLimits, lookupOne } from './api';
import { type Detail, POLISH_LINES, detailOf, lessonSummary, polishGroups, polishLine, startedLine } from './detail';
import { BACKUP_FILE_NAME, type ImportPlan, exportRoster, importMessage, parseRosterFile, planImport, MAX_BACKUP_CHARS } from './backup';
import { type ModeLite, type NewItem, type SortKey, type Summary, type Unreadable, lastLabel, mergeSeen, newSince, sortRows, summarize } from './overview';
import { MAX_NAME_CHARS, TEACHER_KEYS, type Student, addStudent, clearEverything, deleteBackup, mergeByCode, recoverBackup, loadRoster, loadSeen, removeStudent, renameStudent, saveRoster, saveSeen } from './roster';
import type { SyncRecord } from '../core/syncProtocol';

type EntryState = 'loading' | 'ok' | 'notfound' | 'newer' | 'broken' | 'waiting';
interface Entry {
  state: EntryState;
  summary?: Summary;
  /** The raw progress and the server time it was read at, kept to draw the detail (never stored or sent). */
  progress?: unknown;
  at?: number | null;
  news: NewItem[];
}

export interface TeacherOptions {
  host: HTMLElement;
  store: Storage;
  fetch: typeof fetch;
  now(): number;
  modes?: readonly ModeLite[];
  buildTime?: number;
  /** Where `storage` events come from (default: the window): another tab changing the list. */
  win?: Pick<Window, 'addEventListener'>;
}

const MAX_NEW_SHOWN = 3;
const minutes = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));

export function startTeacherPage(o: TeacherOptions): void {
  const modes = o.modes ?? MODES;
  const deps: ApiDeps = { fetch: o.fetch, now: o.now, store: o.store, buildTime: o.buildTime };
  const loaded = loadRoster(o.store);
  let students: Student[] = loaded.students;
  let backup = loaded.backup;
  let backupMsg = '';
  const unreadable = { dropped: loaded.dropped, corrupt: loaded.corrupt };
  const seen = loadSeen(o.store);
  const limits: Limits = loadLimits(o.store, o.now());
  const entries = new Map<string, Entry>();
  let datesDoubtful = false;
  let sort: SortKey = 'name';
  let busy = false;
  let notice: { tone: 'info' | 'warn'; text: string } | null = null;
  let formMessage = '';
  let editing: { id: string; mode: 'menu' | 'rename' | 'remove' } | null = null;
  const expanded = new Set<string>();
  const allNew = new Set<string>();
  let wiping = false;
  let openId: string | null = null;
  let openNews: NewItem[] = [];
  let pushedEntry = false;
  let pending: { plan: ImportPlan } | null = null;
  let toolsMsg = '';

  /** Save what has been seen, keeping what another tab saved in between (levels only go up). */
  const persistSeen = () => {
    // What another tab saved is kept: for every student on this list AND on the list as it is on disk now
    // (a student another tab just added has a first-look baseline there that this tab does not know yet).
    const disk = loadSeen(o.store);
    const onDisk = loadRoster(o.store);
    const ids = new Set([...students, ...(onDisk.corrupt ? [] : onDisk.students)].map((x) => x.id));
    for (const id of ids) if (disk[id]) seen[id] = mergeSeen(seen[id], disk[id]!);
    saveSeen(o.store, seen);
  };
  /** Change the list: re-read it first, so students another tab added are kept (merged by code), then save. */
  function update(fn: (current: Student[]) => Student[]): void {
    const fresh = loadRoster(o.store);
    students = fn(fresh.corrupt ? students : fresh.students);
    save();
  }
  const save = () => {
    if (!saveRoster(o.store, students)) notice = { tone: 'warn', text: 'This browser would not save the list (storage may be full or blocked). Changes will be lost when you close the page.' };
  };

  // ───────────── data ─────────────

  /** Take one server answer for a student into the page. */
  function apply(s: Student, record: SyncRecord | null, at: number | null): void {
    if (!record) {
      entries.set(s.id, { state: 'notfound', news: [] });
      return;
    }
    const sum = summarize(record.progress, modes, at, o.now());
    if (typeof sum === 'string') {
      entries.set(s.id, { state: sum as Unreadable, news: [] });
      return;
    }
    // The first look is the baseline: nothing counts as "new" until the teacher has seen this student once.
    if (!seen[s.id]) {
      seen[s.id] = sum.snapshot;
      persistSeen();
    }
    entries.set(s.id, { state: 'ok', summary: sum, progress: record.progress, at, news: newSince(seen[s.id], sum.snapshot, modes) });
  }

  /** Mark what the teacher has now seen for a student (only ever from her own action: "Got it", opening a student). */
  function markSeen(id: string): void {
    const e = entries.get(id);
    if (!e?.summary) return;
    seen[id] = mergeSeen(seen[id], e.summary.snapshot);
    persistSeen();
    e.news = [];
    paint();
  }

  const timeNote = (stopped: { kind: 'limited'; retryAt: number } | { kind: string }): string =>
    'retryAt' in stopped ? `The server asked us to wait. Try Refresh again in about ${minutes(stopped.retryAt - o.now())} minute${minutes(stopped.retryAt - o.now()) === 1 ? '' : 's'}.` : '';

  async function refresh(opts: { only?: Student[] } = {}): Promise<void> {
    if (busy) {
      for (const s of opts.only ?? []) if (!entries.has(s.id)) entries.set(s.id, { state: 'waiting', news: [] });
      return;
    }
    const targets = opts.only ?? students.filter((s) => entries.get(s.id)?.state !== 'notfound');
    if (targets.length === 0) return;
    busy = true;
    notice = null;
    for (const s of targets) if (!entries.has(s.id) || entries.get(s.id)!.state === 'notfound') entries.set(s.id, { state: 'loading', news: [] });
    paint();
    const res = await loadBatch(targets.map((s) => s.code), deps, limits);
    const trusted = res.serverTime;
    if (res.found.size > 0) datesDoubtful = trusted === null;
    for (const s of targets) {
      if (res.found.has(s.code)) apply(s, res.found.get(s.code)!, trusted);
      else if (entries.get(s.id)?.state === 'loading') entries.set(s.id, { state: 'waiting', news: [] });
    }
    if (res.stopped?.kind === 'limited') notice = { tone: 'info', text: timeNote(res.stopped) };
    else if (res.stopped?.kind === 'offline') notice = { tone: 'info', text: 'You seem to be offline. Your list is safe; press Refresh when you are back online.' };
    else if (res.stopped) notice = { tone: 'info', text: 'The progress service is not answering right now. Please try Refresh in a little while.' };
    busy = false;
    paint();
  }

  const lookupMessage = (r: LookupResult): string => {
    switch (r.kind) {
      case 'unknown':
        return 'We could not find that code. Check the words and numbers, and that sync is turned on for that device.';
      case 'offline':
        return 'You seem to be offline. Try again when you are back online.';
      case 'limited':
        return `Too many lookups just now. Please wait about ${minutes(r.retryAt - o.now())} minute${minutes(r.retryAt - o.now()) === 1 ? '' : 's'} and try again.`;
      case 'unavailable':
        return 'The progress service is not answering right now. Please try again in a little while.';
      default:
        return 'Something went wrong looking up that code. Please try again.';
    }
  };

  async function onAdd(name: string, code: string): Promise<boolean> {
    // Check the form before asking the server (a typo costs the server nothing).
    const draft = addStudent(students, name, code);
    if (!draft.result.ok) {
      formMessage = { name: 'Please type the student’s name.', code: 'That does not look like a sync code. It is words and two numbers, like plum-tiger-river-kite-42.', duplicate: 'That student is already in your list.', full: 'Your list is full.' }[draft.result.reason];
      paint();
      return false;
    }
    const student = draft.result.student;
    busy = true;
    formMessage = 'Checking the code…';
    paint();
    const found = await lookupOne(student.code, deps, limits);
    busy = false;
    if (found.kind !== 'found') {
      formMessage = lookupMessage(found);
      paint();
      return false;
    }
    update((cur) => mergeByCode(cur, [student]));
    formMessage = '';
    datesDoubtful = found.serverTime === null;
    apply(student, found.record, found.serverTime);
    paint();
    return true;
  }

  // ───────────── drawing ─────────────

  const form = h('form', { class: 'add card', 'data-testid': 'add-form', novalidate: true });
  const nameInput = h('input', { class: 't-input', id: 'student-name', type: 'text', maxlength: MAX_NAME_CHARS, autocomplete: 'off', 'data-testid': 'student-name', placeholder: 'Name (only you see this)' });
  const codeInput = h('input', { class: 't-input t-code', id: 'student-code', type: 'text', maxlength: 80, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'data-testid': 'student-code', placeholder: 'plum-tiger-river-kite-42' });
  const addButton = h('button', { class: 'primary', type: 'submit', 'data-testid': 'add-student' }, 'Add student');
  const formStatus = h('p', { class: 't-form-msg', role: 'status', 'data-testid': 'form-message' });
  form.append(
    h('h2', {}, 'Add a student'),
    h('div', { class: 'add-fields' }, h('label', { for: 'student-name' }, 'Name', nameInput), h('label', { for: 'student-code' }, 'Sync code', codeInput), addButton),
    formStatus,
  );
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (busy) return;
    const [name, code] = [nameInput.value, codeInput.value];
    void onAdd(name, code).then((ok) => {
      // Clear the form only if she has not started typing the next student while the server was answering.
      if (ok && nameInput.value === name && codeInput.value === code) {
        nameInput.value = '';
        codeInput.value = '';
        nameInput.focus();
      }
    });
  });

  const header = h('header', { class: 't-head' });
  const noticeEl = h('p', { class: 't-notice', role: 'status', 'data-testid': 'notice' });
  const list = h('div', { class: 't-list', 'data-testid': 'roster' });
  const tools = h('div', { class: 't-tools', 'data-hook': 'roster-tools' });
  o.host.classList.add('teacher');
  const backupBox = h('section', { class: 't-backup', 'data-testid': 'backup' });
  const privacyBox = h('section', { class: 't-privacy', 'data-testid': 'privacy' });
  const detailBox = h('section', { class: 't-detail', 'data-testid': 'detail', 'aria-label': 'Student detail', hidden: true });
  detailBox.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') closeDetail();
  });
  o.host.append(header, noticeEl, backupBox, detailBox, list, form, tools, privacyBox);

  /** The unreadable-list notice: always says what could not be read, and offers to recover or delete the kept copy. */
  function paintBackup(): void {
    clear(backupBox);
    backupBox.hidden = !backup && !backupMsg && !unreadable.corrupt && unreadable.dropped === 0;
    if (backupBox.hidden) return;
    const said = unreadable.corrupt
      ? 'Your saved student list could not be read, so it started empty.'
      : unreadable.dropped > 0
        ? `${unreadable.dropped} saved ${unreadable.dropped === 1 ? 'entry' : 'entries'} could not be read and ${unreadable.dropped === 1 ? 'was' : 'were'} left out.`
        : '';
    backupBox.append(h('h2', {}, 'Some saved students could not be read'));
    if (said) backupBox.append(h('p', {}, said));
    if (backup) {
      backupBox.append(
        h('p', {}, 'A copy is kept on this device so nothing is lost. It contains names and codes, so delete it when you no longer need it.'),
        h(
          'div',
          { class: 'row' },
          h('button', { class: 'secondary t-small', type: 'button', 'data-testid': 'recover', onClick: recover }, 'Try to recover'),
          h(
            'button',
            {
              class: 'secondary t-small danger',
              type: 'button',
              'data-testid': 'delete-backup',
              onClick: () => {
                deleteBackup(o.store);
                backup = false;
                unreadable.dropped = 0;
                unreadable.corrupt = false;
                backupMsg = 'The copy was deleted.';
                paint();
              },
            },
            'Delete the copy',
          ),
        ),
      );
    }
    if (backupMsg) backupBox.append(h('p', { role: 'status', 'data-testid': 'backup-message' }, backupMsg));
  }

  function recover(): void {
    const r = recoverBackup(o.store, students);
    const before = new Set(students.map((x) => x.code));
    if (r.recovered > 0) {
      update(() => r.students);
      void refresh({ only: students.filter((x) => !before.has(x.code)) });
    }
    if (r.recovered > 0 && r.unreadable === 0) {
      deleteBackup(o.store);
      backup = false;
      unreadable.dropped = 0;
      unreadable.corrupt = false;
      backupMsg = `Recovered ${r.recovered} ${r.recovered === 1 ? 'student' : 'students'}; the copy was deleted.`;
    } else if (r.recovered > 0) {
      backupMsg = `Recovered ${r.recovered}; ${r.unreadable} could not be read. The copy is kept.`;
    } else {
      backupMsg = 'Nothing more could be recovered. The copy is kept until you delete it.';
    }
    paint();
  }

  function paintPrivacy(): void {
    clear(privacyBox);
    privacyBox.append(
      h('h2', {}, 'Privacy'),
      h('p', {}, 'Names stay on this device. They are saved only in this browser and are never sent anywhere. The server only knows each student’s secret code.'),
      h('p', {}, 'A code is sent only to look up that student’s progress, and never appears in a web address. This page only reads: it can never change a student’s progress.'),
      h('p', {}, 'On a shared or borrowed computer, remove the list when you are done: anyone who opens this page in the same browser can see your students’ names and progress.'),
      wiping
        ? h(
            'div',
            { class: 't-wipe', role: 'alert' },
            h('span', { class: 't-confirm' }, 'This deletes your whole student list and everything this page saved in this browser, and cannot be undone. The students’ own progress is not touched.'),
            h(
              'button',
              {
                class: 'secondary t-small danger',
                type: 'button',
                'data-testid': 'wipe-confirm',
                onClick: () => {
                  clearEverything(o.store);
                  students = [];
                  for (const k of Object.keys(seen)) delete seen[k];
                  Object.assign(limits, freshLimits());
                  entries.clear();
                  expanded.clear();
                  allNew.clear();
                  editing = null;
                  wiping = false;
                  openId = null;
                  openNews = [];
                  leaveEntry();
                  pending = null;
                  toolsMsg = '';
                  backup = false;
                  backupMsg = '';
                  unreadable.dropped = 0;
                  unreadable.corrupt = false;
                  formMessage = '';
                  notice = { tone: 'info', text: 'Everything was removed from this device.' };
                  paint();
                },
              },
              'Remove everyone and forget this device',
            ),
            h('button', { class: 'secondary t-small', type: 'button', onClick: () => ((wiping = false), paintPrivacy()) }, 'Keep'),
          )
        : h('button', { class: 'secondary t-small', type: 'button', 'data-testid': 'wipe', onClick: () => ((wiping = true), paintPrivacy()) }, 'Remove everyone and forget this device'),
    );
  }

  // Another tab changed the list or what was seen: take it in (never a blind overwrite).
  function fromStorage(): void {
    const fresh = loadRoster(o.store);
    const before = new Set(students.map((x) => x.code));
    if (!fresh.corrupt) students = fresh.students;
    backup = fresh.backup;
    const disk = loadSeen(o.store);
    for (const id of Object.keys(seen)) if (!students.some((x) => x.id === id)) delete seen[id];
    for (const x of students) if (disk[x.id]) seen[x.id] = mergeSeen(seen[x.id], disk[x.id]!);
    for (const x of students) {
      const e = entries.get(x.id);
      if (e?.summary) e.news = newSince(seen[x.id], e.summary.snapshot, modes);
    }
    const added = students.filter((x) => !before.has(x.code));
    paint();
    if (added.length > 0) void refresh({ only: added });
  }
  const win = o.win ?? (typeof window === 'undefined' ? undefined : window);
  win?.addEventListener('storage', (ev) => {
    const e = ev as StorageEvent;
    if (e.storageArea && e.storageArea !== o.store) return;
    if (e.key === null || TEACHER_KEYS.includes(e.key)) fromStorage();
  });

  function paint(): void {
    paintBackup();
    paintPrivacy();
    if (openId !== null && !students.some((x) => x.id === openId)) openId = null;
    const detailing = openId !== null;
    // Header: title and controls.
    clear(header);
    const sortSel = h('select', { class: 't-select', id: 'sort', 'aria-label': 'Sort students by', 'data-testid': 'sort' }, h('option', { value: 'name' }, 'Name'), h('option', { value: 'last' }, 'Last practiced, longest ago first'));
    sortSel.value = sort;
    sortSel.addEventListener('change', () => {
      sort = sortSel.value === 'last' ? 'last' : 'name';
      paint();
    });
    header.append(
      h('div', {}, h('h1', {}, 'Teacher view'), h('p', { class: 'muted' }, 'Who practiced, and what is new, from the progress your students sync. Nothing here compares students.')),
    );
    if (students.length > 0 && !detailing) {
      header.append(
        h(
          'div',
          { class: 't-controls' },
          h('label', { class: 't-sort', for: 'sort' }, 'Sort by', sortSel),
          h('button', { class: 'secondary', type: 'button', 'data-testid': 'refresh', disabled: busy, onClick: () => void refresh() }, busy ? 'Refreshing…' : 'Refresh'),
        ),
      );
    }
    noticeEl.textContent = datesDoubtful && !notice ? 'The server’s clock looks off, so dates are hidden. Medals are still shown.' : (notice?.text ?? '');
    noticeEl.dataset.tone = notice?.tone ?? (datesDoubtful ? 'warn' : '');
    noticeEl.hidden = !noticeEl.textContent;
    formStatus.textContent = formMessage;
    addButton.disabled = busy;

    list.hidden = form.hidden = tools.hidden = detailing;
    detailBox.hidden = !detailing;
    paintTools();
    clear(detailBox);
    if (detailing) {
      paintDetail(students.find((x) => x.id === openId)!);
      return;
    }
    clear(list);
    if (students.length === 0) {
      list.append(emptyState());
      return;
    }
    const rows = sortRows(
      students.map((student) => ({ student, last: entries.get(student.id)?.summary?.last })),
      sort,
    );
    const ul = h('ul', { class: 't-rows' });
    ul.append(h('li', { class: 't-row t-colhead', 'aria-hidden': 'true' }, ...['Student', 'Last practiced', 'This week', 'Silver and gold', 'New since you last looked', 'Needs a polish', ''].map((t) => h('span', {}, t))));
    for (const { student } of rows) ul.append(row(student));
    list.append(
      ul,
      h('p', { class: 'muted t-foot', 'data-testid': 'days-note' }, 'Days are the practice days each student’s device recorded, counted in weeks that start on Monday by this computer’s date. Near midnight, or if this computer is in another time zone, a day can fall in a different week than on the child’s screen.'),
    );
  }

  // ───────────── student detail ─────────────

  function openStudent(id: string): void {
    const e = entries.get(id);
    openNews = e ? [...e.news] : [];
    openId = id;
    markSeen(id);
    // A neutral history entry (no name or id in it), so the browser's Back button returns to the list.
    try {
      history.pushState({ nrpTeacher: 'detail' }, '');
      pushedEntry = true;
    } catch {
      pushedEntry = false;
    }
    paint();
    window.scrollTo?.(0, 0);
    detailBox.querySelector<HTMLElement>('h2')?.focus();
  }

  /** Back to the list. If the browser's Back button did not already do it, take our history entry off. */
  function closeDetail(): void {
    const id = openId;
    if (id === null) return;
    openId = null;
    openNews = [];
    paint();
    list.querySelector<HTMLElement>(`[data-id="${id}"] [data-testid="open"]`)?.focus();
    leaveEntry();
  }
  function leaveEntry(): void {
    if (!pushedEntry) return;
    pushedEntry = false;
    try {
      history.back();
    } catch {
      // Nothing to go back to.
    }
  }
  // The browser's Back button (or an iPad swipe) while a student is open: show the list, stay on the page.
  if (typeof window !== 'undefined') {
    window.addEventListener('popstate', () => {
      pushedEntry = false;
      if (openId !== null) closeDetail();
    });
  }

  function calendarTable(d: Detail): HTMLElement {
    const fmt = (day: number) => new Date(day * 86_400_000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return h(
      'table',
      { class: 't-cal', 'data-testid': 'calendar' },
      h('caption', {}, 'Practice days, last 3 weeks'),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Week of'), ...weekdays.map((w) => h('th', { scope: 'col' }, w)))),
      h(
        'tbody',
        {},
        ...d.calendar!.map((week) =>
          h(
            'tr',
            {},
            h('th', { scope: 'row' }, fmt(week[0]!.day)),
            ...week.map((c) =>
              h(
                'td',
                { class: `${c.practiced ? 'on' : ''}${c.today ? ' today' : ''}`, 'data-practiced': String(c.practiced) },
                c.future ? null : h('span', { class: 'day-mark', 'aria-hidden': 'true' }),
                c.future ? null : h('span', { class: 'sr' }, `${fmt(c.day)}: ${c.practiced ? 'practiced' : 'no practice'}`),
              ),
            ),
          ),
        ),
      ),
    );
  }

  function paintDetail(s: Student): void {
    const e = entries.get(s.id);
    const back = h('button', { class: 'secondary', type: 'button', 'data-testid': 'back', onClick: closeDetail }, 'Back to the list');
    const print = h('button', { class: 'secondary', type: 'button', 'data-testid': 'print', onClick: () => window.print() }, 'Print this page');
    detailBox.append(h('div', { class: 't-detail-bar' }, back, print));
    detailBox.append(h('h2', { tabindex: '-1', 'data-testid': 'detail-name' }, s.name), h('p', { class: 'muted' }, 'Read-only: nothing here changes the student’s progress.'));
    const det = e?.state === 'ok' ? detailOf(e.progress, modes, e.at ?? null, o.now()) : null;
    if (!det || typeof det === 'string') {
      const state = typeof det === 'string' ? det : (e?.state ?? 'waiting');
      const text: Record<string, string> = {
        notfound: 'Not found. Check the code on the child’s device, or that sync is still on.',
        newer: 'Saved by a newer version of the game; this page cannot read it yet.',
        broken: 'This progress could not be read.',
      };
      detailBox.append(h('p', { class: 'card', role: 'status', 'data-testid': 'detail-status' }, text[state] ?? 'Not loaded yet. Go back and press Refresh.'));
      return;
    }
    const now = o.now();
    detailBox.append(
      h('section', { class: 'card t-lesson', 'data-testid': 'lesson-summary' }, h('h3', {}, 'Before the lesson'), h('ul', {}, ...lessonSummary(det, openNews, now).map((t) => h('li', {}, t)))),
    );
    const cols = h('div', { class: 't-detail-cols' });
    const left = h('div', { class: 't-detail-col' });
    left.append(
      h(
        'section',
        { class: 'card' },
        h('h3', {}, 'Practice days'),
        det.calendar ? calendarTable(det) : h('p', { class: 'muted' }, 'Dates are hidden because the server’s clock looks off.'),
        h('p', { class: 'muted' }, 'Any practice in any mode counts. Weeks start on Monday.'),
      ),
    );
    const right = h('div', { class: 't-detail-col' });
    const more = (n: number) => (n > 12 ? h('li', { class: 'muted' }, `and ${n - 12} more`) : null);
    right.append(
      h(
        'section',
        { class: 'card', 'data-testid': 'tricky' },
        h('h3', {}, 'Worth a look'),
        det.tricky.length === 0
          ? h('p', { class: 'muted' }, 'Nothing stands out. Notes appear here after many tries without a silver yet, when they are still being missed.')
          : h('ul', {}, ...det.tricky.slice(0, 12).map((t) => h('li', {}, t.label)), more(det.tricky.length)),
      ),
    );
    const polish = polishGroups(det);
    right.append(
      h(
        'section',
        { class: 'card', 'data-testid': 'polish' },
        h('h3', {}, 'Needs a polish'),
        det.at === null
          ? h('p', { class: 'muted' }, 'Unknown, because dates are hidden.')
          : polish.length === 0
            ? h('p', { class: 'muted' }, 'Nothing has faded.')
            : h('ul', {}, ...polish.slice(0, POLISH_LINES).map((g) => h('li', {}, polishLine(g))), polish.length > POLISH_LINES ? h('li', { class: 'muted' }, `and ${polish.length - POLISH_LINES} more`) : null),
      ),
    );
    right.append(h('section', { class: 'card', 'data-testid': 'clefs' }, h('h3', {}, 'Clefs'), h('p', {}, startedLine(det.clefs) || 'No clef practice yet.')));
    cols.append(left, right);
    detailBox.append(cols);
    // The mode maps (the same maps the kids see in My progress).
    const maps = h('div', { class: 't-maps', 'data-testid': 'maps' });
    const mapNow = det.at ?? 0; // no trusted date: nothing is drawn as faded
    for (const m of det.modes) {
      const draw = (m as { renderMap?: (st: unknown, now: number, opts?: { legend?: boolean }) => HTMLElement }).renderMap;
      let map: HTMLElement | null;
      try {
        map = draw ? draw.call(m, det.states[m.id], mapNow, { legend: true }) : null;
      } catch {
        map = null;
      }
      maps.append(h('section', { class: 'card t-map', 'data-testid': 'mode-map', 'data-mode': m.id }, h('h3', {}, m.title), map ?? h('p', { class: 'muted' }, 'This map could not be drawn.')));
    }
    detailBox.append(h('h3', { class: 't-maps-title' }, 'Every mode'), maps);
  }

  // ───────────── roster backup ─────────────

  function download(text: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = h('a', { href: url, download: BACKUP_FILE_NAME });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function onPick(file: File | undefined): Promise<void> {
    pending = null;
    if (!file) return;
    if (file.size > MAX_BACKUP_CHARS * 4) {
      toolsMsg = importMessage({ ok: false, reason: 'big' });
      return paint();
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      toolsMsg = importMessage({ ok: false, reason: 'json' });
      return paint();
    }
    const parsed = parseRosterFile(text);
    if (!parsed.ok) {
      toolsMsg = importMessage(parsed);
      return paint();
    }
    const fresh = loadRoster(o.store);
    const plan = planImport(fresh.corrupt ? students : fresh.students, parsed.students);
    if (plan.add.length === 0) {
      toolsMsg = plan.noRoom > 0 ? 'Your list is full, so nothing could be added.' : 'Everyone in that backup is already in your list. Nothing changed.';
      return paint();
    }
    pending = { plan };
    toolsMsg = '';
    paint();
  }

  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, 'data-testid': 'import-file', tabindex: '-1' });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    void onPick(file).finally(() => (fileInput.value = ''));
  });

  function paintTools(): void {
    clear(tools);
    const plan = pending?.plan;
    tools.append(
      h('h2', {}, 'Backup and move to another device'),
      h('p', { 'data-testid': 'roster-tools-note' }, 'The backup file contains your students’ names and their secret sync codes. Keep it private: do not share it or put it anywhere others can open it. It is only saved to, and read from, this device.'),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            class: 'secondary',
            type: 'button',
            'data-testid': 'export',
            disabled: students.length === 0,
            onClick: () => {
              download(exportRoster(students));
              toolsMsg = `Saved ${students.length} ${students.length === 1 ? 'student' : 'students'} to ${BACKUP_FILE_NAME}. Keep it private.`;
              paint();
            },
          },
          'Save a backup',
        ),
        h('button', { class: 'secondary', type: 'button', 'data-testid': 'import', onClick: () => fileInput.click() }, 'Add students from a backup'),
        fileInput,
      ),
    );
    if (plan) {
      const n = plan.add.length;
      tools.append(
        h(
          'div',
          { class: 't-wipe', role: 'alert', 'data-testid': 'import-confirm' },
          h(
            'span',
            { class: 't-confirm' },
            `That backup has ${n} ${n === 1 ? 'student' : 'students'} who ${n === 1 ? 'is' : 'are'} not in your list yet. ${plan.already > 0 ? `${plan.already} already ${plan.already === 1 ? 'is' : 'are'} in your list and will stay exactly as ${plan.already === 1 ? 'is' : 'they are'}. ` : ''}${plan.noRoom > 0 ? `${plan.noRoom} will be left out because the list holds at most 200. ` : ''}Add them?`,
          ),
          h(
            'button',
            {
              class: 'primary t-small',
              type: 'button',
              'data-testid': 'import-yes',
              onClick: () => {
                const add = plan.add;
                pending = null;
                update((cur) => mergeByCode(cur, add));
                toolsMsg = `Added ${add.length} ${add.length === 1 ? 'student' : 'students'}.`;
                paint();
                void refresh({ only: students.filter((x) => add.some((a) => a.code === x.code)) });
              },
            },
            `Add ${n}`,
          ),
          h('button', { class: 'secondary t-small', type: 'button', 'data-testid': 'import-no', onClick: () => ((pending = null), (toolsMsg = 'Nothing was added.'), paint()) }, 'Cancel'),
        ),
      );
    }
    tools.append(h('p', { role: 'status', 'data-testid': 'tools-message' }, toolsMsg));
  }

  function emptyState(): HTMLElement {
    return h(
      'section',
      { class: 'card t-empty', 'data-testid': 'empty' },
      h('h2', {}, 'Add your first student'),
      h('p', {}, 'Each student’s progress shows up here once you add the code from their device.'),
      h('ol', {}, h('li', {}, 'On the child’s device, open Note Reader, then Save, and turn on sync.'), h('li', {}, 'Copy the sync code it shows.'), h('li', {}, 'Paste it below with the child’s name, and press Add student.')),
    );
  }

  const cell = (label: string, ...kids: (Node | string | null)[]) => h('div', { class: label === 'Silver and gold' ? 't-cell t-nowrap' : 't-cell' }, h('span', { class: 'k' }, label), ...kids);

  function medals(silver: number, gold: number): HTMLElement {
    return h(
      'span',
      { class: 't-medals' },
      h('span', { class: 'medal silver', 'aria-label': `${silver} silver` }, h('i', { 'aria-hidden': 'true' }), String(silver)),
      h('span', { class: 'medal gold', 'aria-label': `${gold} gold` }, h('i', { 'aria-hidden': 'true' }), String(gold)),
    );
  }

  function weekDots(days: number | null, goal: number): HTMLElement {
    if (days === null) return h('span', { class: 'muted' }, 'Unknown');
    return h(
      'span',
      { class: 't-week', title: `${days} of ${goal} days this week` },
      h('span', { class: 'dots', 'aria-hidden': 'true' }, ...Array.from({ length: goal }, (_, i) => h('i', { class: i < days ? 'on' : '' }))),
      h('span', {}, `${days} of ${goal} days`),
    );
  }

  function newList(items: NewItem[], id: string): HTMLElement {
    const shown = allNew.has(id) ? items : items.slice(0, MAX_NEW_SHOWN);
    return h(
      'div',
      { class: 't-new', 'data-testid': 'new' },
      h(
        'ul',
        {},
        ...shown.map((n) => h('li', {}, h('b', { class: n.level }, n.level === 'gold' ? 'Gold' : 'Silver'), ` ${n.label}`)),
        items.length > MAX_NEW_SHOWN ? h('li', { class: 'more' }, h('button', { class: 'link-btn t-small', type: 'button', 'data-testid': 'new-more', 'aria-expanded': String(allNew.has(id)), onClick: () => (allNew.has(id) ? allNew.delete(id) : allNew.add(id), paint()) }, allNew.has(id) ? 'Show fewer' : `and ${items.length - MAX_NEW_SHOWN} more`)) : null,
      ),
      h('button', { class: 'secondary t-small', type: 'button', 'data-testid': 'got-it', 'aria-label': 'Got it, I have seen what is new', onClick: () => markSeen(id) }, 'Got it'),
    );
  }

  function row(s: Student): HTMLElement {
    const e = entries.get(s.id) ?? { state: 'loading' as EntryState, news: [] };
    const sum = e.summary;
    const li = h('li', { class: 't-row', 'data-testid': 'student-row', 'data-state': e.state, 'data-id': s.id });
    li.append(h('div', { class: 't-name' }, h('strong', { 'data-testid': 'student-name-text' }, s.name)));
    if (sum) {
      li.append(
        cell('Last practiced', h('span', {}, lastLabel(sum.last, o.now()))),
        cell('This week', weekDots(sum.daysThisWeek, sum.goal)),
        cell(
          'Silver and gold',
          medals(sum.silver, sum.gold),
          h('button', { class: 'link-btn t-small', type: 'button', 'aria-expanded': String(expanded.has(s.id)), 'data-testid': 'by-mode', onClick: () => (expanded.has(s.id) ? expanded.delete(s.id) : expanded.add(s.id), paint()) }, expanded.has(s.id) ? 'Hide modes' : 'By mode'),
        ),
        cell('New since you last looked', e.news.length > 0 ? newList(e.news, s.id) : h('span', { class: 'muted' }, 'Nothing new')),
        cell('Needs a polish', h('span', {}, sum.polish === null ? 'Unknown' : sum.polish === 0 ? 'None' : `${sum.polish} ${sum.polish === 1 ? 'note' : 'notes'}`)),
      );
    } else {
      const text: Record<EntryState, string> = {
        loading: 'Loading…',
        ok: '',
        notfound: 'Not found. Check the code on the child’s device, or that sync is still on.',
        newer: 'Saved by a newer version of the game; this page cannot read it yet.',
        broken: 'This progress could not be read.',
        waiting: 'Not loaded yet. Press Refresh.',
      };
      li.append(h('div', { class: 't-cell t-wide', 'data-testid': 'row-status' }, text[e.state]));
    }
    li.append(actions(s, e));
    if (sum && expanded.has(s.id)) {
      li.append(
        h(
          'div',
          { class: 't-modes', 'data-testid': 'modes' },
          sum.modes.length === 0
            ? h('p', { class: 'muted' }, 'No practice yet.')
            : h('ul', {}, ...sum.modes.map((m) => h('li', {}, h('span', {}, m.title), medals(m.silver, m.gold), h('span', { class: 'muted' }, m.polish ? `${m.polish} to polish` : '')))),
        ),
      );
    }
    return li;
  }

  function actions(s: Student, e: Entry): HTMLElement {
    const box = h('div', { class: 't-actions' });
    if (editing?.id === s.id && editing.mode === 'rename') {
      const input = h('input', { class: 't-input', type: 'text', maxlength: MAX_NAME_CHARS, value: s.name, 'aria-label': `New name for ${s.name}`, 'data-testid': 'rename-input' });
      input.value = s.name;
      const done = () => {
        update((cur) => renameStudent(cur, s.id, input.value));
        editing = null;
        paint();
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') done();
        if (ev.key === 'Escape') {
          editing = null;
          paint();
        }
      });
      box.append(input, h('button', { class: 'primary t-small', type: 'button', onClick: done, 'data-testid': 'rename-save' }, 'Save'), h('button', { class: 'secondary t-small', type: 'button', onClick: () => ((editing = null), paint()) }, 'Cancel'));
      queueMicrotask(() => input.focus());
    } else if (editing?.id === s.id && editing.mode === 'remove') {
      box.append(
        h('span', { class: 't-confirm' }, 'Remove from your list?'),
        h(
          'button',
          {
            class: 'secondary t-small danger',
            type: 'button',
            'data-testid': 'remove-confirm',
            onClick: () => {
              update((cur) => removeStudent(cur, s.id));
              delete seen[s.id];
              entries.delete(s.id);
              persistSeen();
              editing = null;
              paint();
            },
          },
          'Remove',
        ),
        h('button', { class: 'secondary t-small', type: 'button', onClick: () => ((editing = null), paint()) }, 'Keep'),
      );
    } else if (editing?.id === s.id) {
      box.append(
        h('button', { class: 'link-btn t-small', type: 'button', 'data-testid': 'rename', 'aria-label': `Rename ${s.name}`, onClick: () => ((editing = { id: s.id, mode: 'rename' }), paint()) }, 'Rename'),
        h('button', { class: 'link-btn t-small danger', type: 'button', 'data-testid': 'remove', 'aria-label': `Remove ${s.name}`, onClick: () => ((editing = { id: s.id, mode: 'remove' }), paint()) }, 'Remove'),
        h('button', { class: 'link-btn t-small', type: 'button', 'aria-label': 'Close', onClick: () => ((editing = null), paint()) }, 'Close'),
      );
    } else {
      if (e.state !== 'loading' && e.state !== 'waiting') box.append(h('button', { class: 'secondary t-small', type: 'button', 'data-testid': 'open', 'aria-label': `Open ${s.name}`, onClick: () => openStudent(s.id) }, 'Open'));
      if (e.state === 'notfound') box.append(h('button', { class: 'secondary t-small', type: 'button', 'data-testid': 'look-again', onClick: () => void refresh({ only: [s] }) }, 'Look again'));
      box.append(h('button', { class: 'link-btn t-small', type: 'button', 'data-testid': 'edit', 'aria-label': `Edit ${s.name}`, onClick: () => ((editing = { id: s.id, mode: 'menu' }), paint()) }, 'Edit'));
    }
    return box;
  }

  paint();
  void refresh();
}

startTeacherPageIfBrowser();

function startTeacherPageIfBrowser(): void {
  const host = typeof document === 'undefined' ? null : document.getElementById('app');
  if (!host || host.dataset.teacher === 'off') return;
  let store: Storage;
  try {
    store = localStorage;
  } catch {
    host.textContent = 'This browser is blocking storage, so the teacher page cannot keep your list. Please allow site data and reload.';
    return;
  }
  startTeacherPage({ host, store, fetch: (...a) => fetch(...a), now: () => Date.now() });
}
