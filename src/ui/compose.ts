// The compose sandbox screen (issue #53): tap notes you have mastered onto a staff, hear them play, keep a
// few tunes, and share one as a link a teacher can open. No scoring, no medals, no engine items. The logic
// is in src/core/compose.ts; this file is the screen. With `shared` it is a read-only player for a tune
// that came from a link.

import type { Synth, SequenceHandle } from '../audio/synth';
import type { StudentState } from '../core/engine';
import {
  COMPOSE_DURATIONS,
  COMPOSE_TEMPOS,
  type ComposeMeter,
  type Composition,
  type EditResult,
  MAX_BARS,
  MAX_SAVED,
  METERS,
  type SavedTune,
  type Store,
  addNote,
  deleteNote,
  deleteSaved,
  deleteSlot,
  listSlots,
  fromTune,
  layout,
  lockedHint,
  masteredPitches,
  newComposition,
  nudgeNote,
  readSaved,
  saveComposition,
  setMeter,
  setNoteBeats,
  shareFragment,
  toTune,
} from '../core/compose';
import { type Clef, type Note, frequency, noteAtPosition, noteId, parseNote, spokenName, staffPosition } from '../core/music';
import type { NoteValue } from '../core/staffLayout';
import { type Tune, autoChords, isRest, tuneEvents } from '../core/tune';
import { type MountedStaffSequence, mountStaffSequence } from '../render/staffSequence';
import { type StaffInput, createStaffInput } from '../render/staffInput';
import { el as svgEl } from '../render/geometry';
import { clear, h } from './dom';
import { icon } from './world/icons';
import './compose.css';

export interface ComposeOptions {
  name: StudentState | undefined;
  synth: Synth;
  store: Store;
  /** A tune from a link: shown in a read-only player. */
  shared?: Tune;
  onBack(): void;
}

const CLEFS: readonly Clef[] = ['treble', 'bass'];
const NAME_OF = (beats: number) => COMPOSE_DURATIONS.find((d) => d.beats === beats)?.name.toLowerCase() ?? `${beats} beats`;
const valueOf = (beats: number): NoteValue => (beats <= 1.5 ? 'quarter' : beats <= 3 ? 'half' : 'whole');

/** What the staff draws for a tune: its pitched notes, their lengths, bar lines and ties. */
interface View {
  notes: Note[];
  values: NoteValue[];
  ties: boolean[];
  bars: number[];
}

function viewOf(t: Tune, bars?: readonly number[]): View {
  const v: View = { notes: [], values: [], ties: [], bars: [] };
  const barLen = (t.meter[0] * 4) / t.meter[1];
  let at = 0;
  let end = t.pickup ?? barLen;
  for (const n of t.notes) {
    if (!isRest(n)) {
      v.notes.push(parseNote(n.pitch));
      v.values.push(valueOf(n.beats));
      v.ties.push(!!n.tie);
    }
    at += n.beats;
    if (Math.abs(at - end) < 1e-9) {
      end += barLen;
      if (v.notes.length && v.bars[v.bars.length - 1] !== v.notes.length - 1) v.bars.push(v.notes.length - 1);
    }
  }
  if (bars) v.bars = [...bars];
  return v;
}

/** Open notes shown at once on the input staff for a finger (a coarse pointer, or a window under 1000px). */
const FINGER_PER_PAGE = 6;
/** ...and with a mouse on a wide window. */
const PER_PAGE = 9;
const FINGER_QUERY = '(pointer: coarse), (max-width: 999px)';

export function renderCompose(o: ComposeOptions): HTMLElement {
  const root = h('main', { class: 'screen compose', 'data-testid': 'compose' });
  const mastered = (clef: Clef) => masteredPitches(o.name, clef);
  const usable = CLEFS.filter((c) => mastered(c).size > 0);

  const back = h('button', { class: 'icon-btn', 'aria-label': 'Back', onClick: () => o.onBack() }, icon('back'));
  const top = (extra: Node[] = []) => h('header', { class: 'topbar' }, back, h('h1', { class: 'title' }, 'Compose'), ...extra);

  if (o.shared) return sharedPlayer(root, top, o, o.shared);
  if (usable.length === 0) {
    root.append(
      top(),
      h(
        'section',
        { class: 'card compose__empty', 'data-testid': 'compose-empty' },
        h('h2', {}, 'Write your own music'),
        h('p', {}, 'You can compose with the notes you have learned. Earn a silver note in Name It, then come back!'),
        h('button', { class: 'primary', onClick: () => o.onBack() }, 'Back'),
      ),
    );
    return root;
  }

  // ───────────────────────── state ─────────────────────────
  let comp: Composition = newComposition(usable[0]!);
  let length = 1; // beats of the next note
  let selected: number | null = null;
  let savedId: string | undefined;
  let history: Composition[] = [];
  let handle: SequenceHandle | null = null;
  let chords = true;
  let panel: 'none' | 'tunes' | 'share' = 'none';
  const fingerQuery = window.matchMedia?.(FINGER_QUERY) ?? null;
  let input: StaffInput | null = null;
  let song: MountedStaffSequence | null = null;

  // ───────────────────────── pieces of the screen ─────────────────────────
  const hint = h('p', { class: 'compose__hint', role: 'status', 'aria-live': 'polite', 'data-testid': 'compose-hint' }, 'Tap a line or space to add a note.');
  const say = (text: string) => (hint.textContent = text);
  const how = h('p', { class: 'compose__how', 'data-testid': 'compose-how' }, 'Tap a line or space to add a note');
  const inputHost = h('div', { class: 'compose__input' });
  const songHost = h('div', { class: 'compose__song', 'data-testid': 'compose-song' });
  const tools = h('div', { class: 'compose__tools' });
  const actions = h('div', { class: 'compose__actions' });
  const panelHost = h('div', { class: 'compose__panel-host' });
  const tunesBtn = h('button', { class: 'secondary', 'data-testid': 'compose-tunes', onClick: () => openPanel(panel === 'tunes' ? 'none' : 'tunes') }, icon('note', 'btn-icon'), h('span', {}, 'My tunes'));
  root.append(top([tunesBtn]), h('div', { class: 'compose__work' }, h('div', { class: 'compose__left' }, how, inputHost), tools), songHost, hint, actions, panelHost);

  const stop = () => {
    handle?.stop();
    handle = null;
    song?.setCursor(selectedPiece());
    decorate();
    playBtn?.replaceChildren(icon('play', 'btn-icon'), h('span', {}, 'Play'));
    playBtn?.setAttribute('aria-pressed', 'false');
  };

  const laid = () => layout(comp);
  const selectedPiece = (): number | undefined => {
    if (selected === null) return undefined;
    const i = laid().pieces.findIndex((p) => p.source === selected);
    return i < 0 ? undefined : i;
  };

  /** Apply an edit: refuse with a friendly reason, or push undo history and redraw. */
  function apply(r: EditResult, then?: () => void): boolean {
    if (!r.ok) {
      say(r.reason);
      return false;
    }
    stop();
    history = [...history.slice(-49), comp];
    comp = r.comp;
    then?.();
    drawAll();
    return true;
  }

  // ───────────────────────── the input staff ─────────────────────────
  function buildInput() {
    const open = mastered(comp.clef);
    const positions = [...open].map((id) => staffPosition(parseNote(id), comp.clef));
    const low = Math.min(0, ...positions);
    const high = Math.max(8, ...positions);
    const idAt = (pos: number) => noteId(noteAtPosition(pos, comp.clef));
    input = createStaffInput({
      clef: comp.clef,
      lowPos: low,
      highPos: high,
      onAnswer: () => {},
      pick: {
        // Few ghosts at once for a finger (a touch screen, or any narrow window), so each is a target it can hit (#134).
        perPage: fingerQuery?.matches ? FINGER_PER_PAGE : PER_PAGE,
        isOpen: (pos) => open.has(idAt(pos)),
        onPick: (pos) => {
          const id = idAt(pos);
          const added = apply(addNote(comp, id, length, open), () => (selected = null));
          if (added) {
            say(`Added ${spokenName(parseNote(id))}, ${NAME_OF(length)}.`);
            o.synth.note(frequency(parseNote(id)));
          }
        },
        onClosed: (pos) => say(lockedHint(noteAtPosition(pos, comp.clef).letter)),
      },
    });
    input.el.dataset.testid = 'compose-input';
    inputHost.replaceChildren(input.el);
  }

  // ───────────────────────── the song staff ─────────────────────────
  function drawSong(cursor?: number) {
    const { pieces, bars } = laid();
    const events = pieces.map((p) => parseNote(p.pitch));
    const beats = pieces.map((p) => valueOf(p.beats));
    song = mountStaffSequence(events, comp.clef, { beats, bars, cursor }, 'Your tune, scrolls sideways');
    song.el.addEventListener('click', (e) => {
      const g = (e.target as Element).closest<SVGGElement>('.staff-seq__group');
      if (!g || handle) return;
      const piece = pieces[Number(g.dataset.index)];
      if (!piece) return;
      selected = selected === piece.source ? null : piece.source;
      say(selected === null ? 'Tap a line or space to add a note.' : `Selected ${spokenName(parseNote(piece.pitch))}, ${NAME_OF(comp.notes[piece.source]!.beats)}. Change it, move it or delete it.`);
      drawAll();
    });
    songHost.replaceChildren(h('p', { class: 'compose__caption' }, pieces.length === 0 ? 'Your tune will appear here.' : 'Your tune'), song.el);
    how.textContent = pieces.length === 0 ? 'Tap a line or space to add a note' : 'Keep adding notes, or tap one below to change it';
    root.classList.toggle('compose--first', pieces.length === 0);
    decorate();
    song.el.scrollLeft = song.el.scrollWidth;
  }

  /** Bigger tap targets over each note, and tie arcs between tied pieces. */
  function decorate() {
    const svg = song?.svg;
    if (!svg) return;
    const { pieces } = laid();
    const groups = [...svg.querySelectorAll<SVGGElement>('.staff-seq__group')];
    groups.forEach((g, i) => {
      let box: DOMRect | null;
      try {
        box = g.getBBox();
      } catch {
        box = null;
      }
      if (!box || !box.width) return;
      const scale = svg.getBoundingClientRect().width / Number(svg.viewBox.baseVal.width) || 1;
      const w = Math.max(box.width + 12, 44 / scale);
      const cx = box.x + box.width / 2;
      g.prepend(svgEl('rect', { x: cx - w / 2, y: -10, width: w, height: Number(svg.viewBox.baseVal.height) + Math.abs(svg.viewBox.baseVal.y) + 10, fill: 'transparent', class: 'staff-seq__hit', 'pointer-events': 'all' }));
      if (pieces[i]?.tie && groups[i + 1]) {
        const nb = groups[i + 1]!.getBBox();
        const y = box.y + box.height + 2;
        const x1 = cx;
        const x2 = nb.x + nb.width / 2;
        svg.append(svgEl('path', { d: `M${x1} ${y} Q${(x1 + x2) / 2} ${y + 14} ${x2} ${y}`, class: 'compose__tie', fill: 'none' }));
      }
    });
  }

  // ───────────────────────── tools and actions ─────────────────────────
  function seg(label: string, items: { key: string; text: string; on: boolean; disabled?: boolean; onClick(): void }[], testid: string) {
    return h(
      'div',
      { class: 'segmented compose__seg', role: 'group', 'aria-label': label, 'data-testid': testid },
      ...items.map((i) =>
        h('button', { class: `seg${i.on ? ' seg--on' : ''}`, 'aria-pressed': String(i.on), 'data-key': i.key, disabled: i.disabled ? '' : undefined, onClick: i.onClick }, i.text),
      ),
    );
  }

  function drawTools() {
    const sel = selected === null ? null : comp.notes[selected]!;
    const shown = sel ? sel.beats : length;
    tools.replaceChildren(
      h('div', { class: 'compose__row' }, h('span', { class: 'compose__label' }, 'Clef'), seg('Clef', CLEFS.map((c) => ({ key: c, text: c === 'treble' ? 'Treble' : 'Bass', on: comp.clef === c, disabled: !usable.includes(c), onClick: () => switchClef(c) })), 'compose-clef')),
      h(
        'div',
        { class: 'compose__row' },
        h('span', { class: 'compose__label' }, sel ? 'This note is' : 'New notes are'),
        seg('Note length', COMPOSE_DURATIONS.map((d) => ({ key: String(d.beats), text: d.name, on: shown === d.beats, onClick: () => chooseLength(d.beats) })), 'compose-length'),
      ),
      h(
        'div',
        { class: 'compose__row compose__edit', 'data-testid': 'compose-edit', hidden: sel ? undefined : '' },
        h('span', { class: 'compose__label' }, 'Selected note'),
        h('button', { class: 'secondary compose__btn', 'data-testid': 'compose-up', disabled: sel ? undefined : '', onClick: () => nudge(1) }, '▲', h('span', { class: 'vh' }, 'Higher')),
        h('button', { class: 'secondary compose__btn', 'data-testid': 'compose-down', disabled: sel ? undefined : '', onClick: () => nudge(-1) }, '▼', h('span', { class: 'vh' }, 'Lower')),
        h('button', { class: 'secondary compose__btn danger', 'data-testid': 'compose-delete', disabled: sel ? undefined : '', onClick: () => remove() }, 'Delete'),
      ),
    );
  }

  const playBtn = h('button', { class: 'primary compose__play', 'data-testid': 'compose-play', 'aria-pressed': 'false', onClick: () => togglePlay() }, icon('play', 'btn-icon'), h('span', {}, 'Play'));
  function drawActions() {
    const empty = comp.notes.length === 0;
    actions.replaceChildren(
      playBtn,
      h('button', { class: 'secondary', 'data-testid': 'compose-undo', disabled: history.length ? undefined : '', onClick: () => undo() }, 'Undo'),
      h('button', { class: 'secondary', 'data-testid': 'compose-clear', disabled: empty ? '' : undefined, onClick: () => apply({ ok: true, comp: { ...comp, notes: [] } }, () => ((selected = null), (savedId = undefined))) }, 'Clear'),
      seg('Beats per bar', METERS.map((m) => ({ key: m.join('/'), text: m.join('/'), on: comp.meter[0] === m[0], onClick: () => changeMeter(m) })), 'compose-meter'),
      seg('Speed', COMPOSE_TEMPOS.map((t) => ({ key: String(t.bpm), text: t.name, on: comp.bpm === t.bpm, onClick: () => ((comp = { ...comp, bpm: t.bpm }), drawActions()) })), 'compose-tempo'),
      h('button', { class: `secondary seg${chords ? ' seg--on' : ''}`, 'aria-pressed': String(chords), 'data-testid': 'compose-chords', onClick: () => ((chords = !chords), drawActions()) }, chords ? 'Chords on' : 'Chords off'),
      h('button', { class: 'secondary', 'data-testid': 'compose-save', disabled: empty ? '' : undefined, onClick: () => save() }, icon('save', 'btn-icon'), h('span', {}, 'Save')),
      h('button', { class: 'secondary', 'data-testid': 'compose-share', disabled: empty ? '' : undefined, onClick: () => openPanel(panel === 'share' ? 'none' : 'share') }, 'Share'),
    );
    actions.append(playBtn);
    actions.insertBefore(playBtn, actions.firstChild);
  }

  function drawAll() {
    if (selected !== null && selected >= comp.notes.length) selected = null;
    drawSong(selectedPiece());
    drawTools();
    drawActions();
    if (panel !== 'none') drawPanel();
  }

  // ───────────────────────── actions ─────────────────────────
  function switchClef(clef: Clef) {
    if (clef === comp.clef) return;
    stop();
    history = [...history.slice(-49), comp];
    comp = { ...newComposition(clef), meter: comp.meter, bpm: comp.bpm };
    selected = null;
    savedId = undefined;
    buildInput();
    say(`${clef === 'treble' ? 'Treble' : 'Bass'} clef. Tap a line or space to add a note.`);
    drawAll();
  }

  function chooseLength(beats: number) {
    if (selected !== null) {
      if (apply(setNoteBeats(comp, selected, beats))) say(`That note is now a ${NAME_OF(beats)} note.`);
    }
    length = beats;
    drawTools();
  }

  function nudge(dir: 1 | -1) {
    if (selected !== null) apply(nudgeNote(comp, selected, dir, mastered(comp.clef)));
  }

  function remove() {
    if (selected === null) return;
    apply(deleteNote(comp, selected), () => (selected = null));
    say('Note deleted. Undo brings it back.');
  }

  function undo() {
    const prev = history[history.length - 1];
    if (!prev) return;
    stop();
    history = history.slice(0, -1);
    const clefChanged = prev.clef !== comp.clef;
    comp = prev;
    selected = null;
    if (clefChanged) buildInput();
    say('Undone.');
    drawAll();
  }

  function changeMeter(m: ComposeMeter) {
    if (m[0] === comp.meter[0]) return;
    apply({ ok: true, comp: setMeter(comp, m) });
    say(`${m[0]} beats in every bar.`);
  }

  function togglePlay() {
    if (handle) return stop();
    const tune = toTune(comp);
    if (!tune) return say('Add a note first, then press Play.');
    o.synth.unlock();
    const withChords = chords ? { ...tune, chords: autoChords(tune) } : tune;
    const ev = tuneEvents(withChords, { accompaniment: chords });
    if (ev.errors.length) return say('Hmm, that tune will not play.');
    const { pieces } = laid();
    const pieceOfEvent = new Map<number, number>();
    ev.noteIndex.forEach((e, k) => {
      if (e >= 0 && k < pieces.length && !pieceOfEvent.has(e)) pieceOfEvent.set(e, k);
    });
    playBtn.replaceChildren(icon('close', 'btn-icon'), h('span', {}, 'Stop'));
    playBtn.setAttribute('aria-pressed', 'true');
    const mine = o.synth.playSequence(ev.events, {
      bpm: tune.bpm,
      onNote: (i) => {
        const k = pieceOfEvent.get(i);
        if (k !== undefined) {
          song?.setCursor(k);
          decorate();
        }
      },
    });
    handle = mine;
    void mine.done.then(() => {
      if (handle === mine) stop();
    });
  }

  function save() {
    const r = saveComposition(o.store, comp, savedId);
    if (!r.ok) return say(r.reason);
    savedId = r.id;
    say(`Saved in My tunes (${r.saved.length} of ${MAX_SAVED}).`);
    if (panel === 'tunes') drawPanel();
  }

  // ───────────────────────── panels: My tunes, Share ─────────────────────────
  function openPanel(next: 'none' | 'tunes' | 'share') {
    panel = next;
    drawPanel();
  }

  function drawPanel() {
    clear(panelHost);
    if (panel === 'none') return;
    const close = h('button', { class: 'secondary', onClick: () => openPanel('none') }, 'Close');
    if (panel === 'share') {
      const tune = toTune(comp);
      if (!tune) return openPanel('none');
      const url = `${location.origin}${location.pathname}${shareFragment(tune)}`;
      const status = h('span', { role: 'status', 'data-testid': 'compose-copied' });
      const field = h('input', { class: 'compose__link', readonly: '', value: url, 'aria-label': 'Link to your tune', 'data-testid': 'compose-link', onFocus: (e: Event) => (e.target as HTMLInputElement).select() });
      (field as HTMLInputElement).value = url;
      panelHost.append(
        h(
          'section',
          { class: 'card compose__panel', 'data-testid': 'compose-share-panel' },
          h('h2', {}, 'Share your tune'),
          h('p', {}, 'Anyone with this link can play your tune. It has no names or progress in it.'),
          field,
          h(
            'div',
            { class: 'compose__panel-row' },
            h(
              'button',
              {
                class: 'primary',
                'data-testid': 'compose-copy',
                onClick: () => {
                  (field as HTMLInputElement).select();
                  const done = () => (status.textContent = 'Link copied!');
                  const fail = () => (status.textContent = 'Press and hold the link to copy it.');
                  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, fail);
                  else fail();
                },
              },
              'Copy link',
            ),
            close,
            status,
          ),
        ),
      );
      return;
    }
    const slots = listSlots(o.store);
    panelHost.append(
      h(
        'section',
        { class: 'card compose__panel', 'data-testid': 'compose-tunes-panel' },
        h('h2', {}, `My tunes (${slots.length} of ${MAX_SAVED})`),
        slots.length === 0 ? h('p', {}, 'Nothing saved yet. Press Save to keep a tune here.') : false,
        h('ul', { class: 'compose__list' }, ...slots.map((sl, i) => (sl.tune ? tuneRow(sl.tune, i) : lockedRow(sl.index)))),
        close,
      ),
    );
  }

  /** An entry this version cannot open: shown so it can be deleted (two taps), never silently removed. */
  function lockedRow(index: number): HTMLElement {
    return h(
      'li',
      { class: 'compose__saved compose__saved--bad', 'data-testid': 'compose-unreadable' },
      h('span', { class: 'compose__saved-name' }, "Can't open this one (made in a newer version)"),
      deleteButton(() => deleteSlot(o.store, index)),
    );
  }

  function tuneRow(s: SavedTune, i: number): HTMLElement {
    const c = readSaved(s.id, s.text)!;
    return h(
      'li',
      { class: 'compose__saved', 'data-testid': 'compose-saved', 'data-id': s.id },
      h('span', { class: 'compose__saved-name' }, `Tune ${i + 1}`, h('small', {}, ` ${c.clef}, ${c.notes.length} ${c.notes.length === 1 ? 'note' : 'notes'}`)),
      h('button', { class: 'secondary', 'data-testid': 'compose-open', onClick: () => openSaved(s, c) }, 'Open'),
      deleteButton(() => {
        deleteSaved(o.store, s.id);
        if (savedId === s.id) savedId = undefined;
      }),
    );
  }

  function deleteButton(doDelete: () => void): HTMLElement {
    const b = h('button', { class: 'secondary danger', 'data-testid': 'compose-delete-saved' }, 'Delete');
    let armed = false;
    b.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        b.textContent = 'Sure?';
        return;
      }
      doDelete();
      drawPanel();
    });
    return b;
  }

  function openSaved(s: SavedTune, c: Composition) {
    stop();
    const clefChanged = c.clef !== comp.clef;
    comp = c;
    history = [];
    selected = null;
    savedId = s.id;
    if (clefChanged || !input) buildInput();
    panel = 'none';
    say('Opened. Tap a line or space to add more notes.');
    drawAll();
  }

  // Rotating a tablet or resizing the window changes the pages: rebuild the input staff for the new size.
  if (fingerQuery) {
    let was = fingerQuery.matches;
    fingerQuery.addEventListener?.('change', () => {
      if (!root.isConnected || fingerQuery.matches === was) return;
      was = fingerQuery.matches;
      buildInput();
    });
  }
  buildInput();
  drawAll();
  say(`Your tune can be up to ${MAX_BARS} bars.`);
  return root;
}

// ───────────────────────────── the read-only player (a tune from a link) ─────────────────────────────

function sharedPlayer(root: HTMLElement, top: (extra?: Node[]) => HTMLElement, o: ComposeOptions, tune: Tune): HTMLElement {
  let bpm = tune.bpm;
  let chords = true;
  let handle: SequenceHandle | null = null;
  const view = viewOf(tune);
  const hint = h('p', { class: 'compose__hint', role: 'status', 'aria-live': 'polite' }, 'Someone shared a tune with you. Press Play!');
  const song = mountStaffSequence(view.notes, tune.clef, { beats: view.values, bars: view.bars }, 'The shared tune, scrolls sideways');
  const playBtn = h('button', { class: 'primary compose__play', 'data-testid': 'compose-play', 'aria-pressed': 'false', onClick: () => toggle() }, icon('play', 'btn-icon'), h('span', {}, 'Play'));
  const actions = h('div', { class: 'compose__actions' });

  const setPlaying = (on: boolean) => {
    playBtn.replaceChildren(icon(on ? 'close' : 'play', 'btn-icon'), h('span', {}, on ? 'Stop' : 'Play'));
    playBtn.setAttribute('aria-pressed', String(on));
    if (!on) song.setCursor(undefined);
  };
  function toggle() {
    if (handle) {
      handle.stop();
      handle = null;
      return setPlaying(false);
    }
    o.synth.unlock();
    const t = { ...tune, bpm, ...(chords ? { chords: autoChords(tune) } : {}) };
    const ev = tuneEvents(chords ? t : { ...t, chords: undefined }, { accompaniment: chords });
    if (ev.errors.length) return;
    const eventOfNote = new Map<number, number>();
    let pitched = -1;
    tune.notes.forEach((n, k) => {
      if (isRest(n)) return;
      pitched++;
      const e = ev.noteIndex[k]!;
      if (!eventOfNote.has(e)) eventOfNote.set(e, pitched);
    });
    setPlaying(true);
    const mine = o.synth.playSequence(ev.events, { bpm, onNote: (i) => song.setCursor(eventOfNote.get(i)) });
    handle = mine;
    void mine.done.then(() => {
      if (handle === mine) {
        handle = null;
        setPlaying(false);
      }
    });
  }
  function draw() {
    actions.replaceChildren(
      playBtn,
      h(
        'div',
        { class: 'segmented compose__seg', role: 'group', 'aria-label': 'Speed', 'data-testid': 'compose-tempo' },
        ...COMPOSE_TEMPOS.map((t) => h('button', { class: `seg${bpm === t.bpm ? ' seg--on' : ''}`, 'aria-pressed': String(bpm === t.bpm), onClick: () => ((bpm = t.bpm), draw()) }, t.name)),
      ),
      h('button', { class: `secondary seg${chords ? ' seg--on' : ''}`, 'aria-pressed': String(chords), 'data-testid': 'compose-chords', onClick: () => ((chords = !chords), draw()) }, chords ? 'Chords on' : 'Chords off'),
      h('button', { class: 'secondary', 'data-testid': 'compose-keep', onClick: () => keep() }, icon('save', 'btn-icon'), h('span', {}, 'Keep a copy')),
    );
  }
  function keep() {
    const c = fromSharedTune();
    if (!c) return void (hint.textContent = 'This tune is too fancy to keep in My tunes, but you can still play it.');
    const r = saveComposition(o.store, c);
    hint.textContent = r.ok ? 'Kept in My tunes. Find it under Compose.' : r.reason;
  }
  const fromSharedTune = () => fromTune(tune);

  draw();
  root.append(
    top(),
    h('section', { class: 'card compose__shared' }, h('h2', {}, 'A tune to play'), h('div', { class: 'compose__song', 'data-testid': 'compose-song' }, song.el)),
    hint,
    actions,
  );
  return root;
}
