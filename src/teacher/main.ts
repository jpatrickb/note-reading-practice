// The teacher page (#42): a roster kept on this device, and a calm one-screen overview of who practiced
// and what they newly mastered. Read-only: it never writes to the server (see api.ts).
//
// Privacy: names live only in this browser's localStorage. They are never sent, logged, or put in a
// URL; the server knows only the secret sync codes. Everything from the server is untrusted and is
// shown as text (no HTML is ever built from it).
//
// Hooks for #43 (student detail, roster backup): `studentActions` is where a row's "open" action goes,
// and must call `markSeen(id)` (opening a student counts as looking); `[data-hook="roster-tools"]` is
// where export and import go.

import '../styles.css';
import './teacher.css';
import { MODES } from '../ui/modes';
import { h, clear } from '../ui/dom';
import { type Limits, type LookupResult, type ApiDeps, freshLimits, loadBatch, loadLimits, lookupOne } from './api';
import { type ModeLite, type NewItem, type SortKey, type Summary, type Unreadable, lastLabel, mergeSeen, newSince, sortRows, summarize } from './overview';
import { MAX_NAME_CHARS, TEACHER_KEYS, type Student, addStudent, clearEverything, deleteBackup, mergeByCode, recoverBackup, loadRoster, loadSeen, removeStudent, renameStudent, saveRoster, saveSeen } from './roster';
import type { SyncRecord } from '../core/syncProtocol';

type EntryState = 'loading' | 'ok' | 'notfound' | 'newer' | 'broken' | 'waiting';
interface Entry {
  state: EntryState;
  summary?: Summary;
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

  /** Save what has been seen, keeping what another tab saved in between (levels only go up). */
  const persistSeen = () => {
    const disk = loadSeen(o.store);
    for (const s of students) if (disk[s.id]) seen[s.id] = mergeSeen(seen[s.id], disk[s.id]!);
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
    entries.set(s.id, { state: 'ok', summary: sum, news: newSince(seen[s.id], sum.snapshot, modes) });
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
    void onAdd(nameInput.value, codeInput.value).then((ok) => {
      if (ok) {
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
  o.host.append(header, noticeEl, backupBox, list, form, tools, privacyBox);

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
    if (students.length > 0) {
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
    const li = h('li', { class: 't-row', 'data-testid': 'student-row', 'data-state': e.state });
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
