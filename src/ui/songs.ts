// The song screens (#51): the library (locked songs say which notes they need) and the listening screen
// (staff, a cursor that follows the music, play/stop, tempo, accompaniment). A reward, not practice: nothing
// here touches the learner model. Play-along (#52) builds on `songStaff` / `noteOfEvent` in src/core/songs.ts.

import type { Synth, SequenceHandle } from '../audio/synth';
import type { StudentState } from '../core/engine';
import { SONGS, type Song, lockedMessage, noteOfEvent, songStaff, songUnlocked } from '../core/songs';
import { tuneEvents } from '../core/tune';
import { MIN_SCALE, mountStaffSequence } from '../render/staffSequence';
import { h } from './dom';
import { createPlayAlong, type PlayAlong } from './songPlay';
import { icon } from './world/icons';
import './songs.css';

export interface LibraryOptions {
  name: StudentState | undefined;
  onOpen: (song: Song) => void;
  onBack: () => void;
  muteButton: () => HTMLElement;
}

export function renderSongLibrary(o: LibraryOptions): HTMLElement {
  const open = SONGS.filter((s) => songUnlocked(s, o.name)).length;
  const card = (s: Song) => {
    const unlocked = songUnlocked(s, o.name);
    const clef = s.clef === 'bass' ? 'Bass clef' : 'Treble clef';
    const body = [
      h('span', { class: 'song-card__icon' }, icon(unlocked ? 'note' : 'lock')),
      h(
        'span',
        { class: 'song-card__text' },
        h('span', { class: 'song-card__title' }, s.title),
        h('span', { class: 'song-card__sub' }, unlocked ? `${clef} · ${s.credit.source}` : lockedMessage(s, o.name)),
      ),
    ];
    return unlocked
      ? h('button', { class: 'song-card song-card--open', 'data-song': s.id, onClick: () => o.onOpen(s) }, ...body)
      : h('div', { class: 'song-card song-card--locked', 'data-song': s.id, 'data-locked': 'true', role: 'group', 'aria-label': `${s.title}, locked. ${lockedMessage(s, o.name)}` }, ...body);
  };
  return h(
    'main',
    { class: 'screen songs' },
    h(
      'header',
      { class: 'topbar' },
      h('button', { class: 'icon-btn', 'aria-label': 'Back', onClick: o.onBack }, icon('back')),
      h('h1', { class: 'title' }, icon('note', 'title__icon'), 'Songs'),
      o.muteButton(),
    ),
    h('p', { class: 'muted songs__intro', 'data-testid': 'songs-count' }, `${open} of ${SONGS.length} songs unlocked. Learn notes in Name It to open more!`),
    h('div', { class: 'song-list' }, ...SONGS.map(card)),
  );
}

export const TEMPOS = [
  { id: 'slow', label: 'Slow', factor: 0.6 },
  { id: 'medium', label: 'Medium', factor: 0.8 },
  { id: 'full', label: 'Song speed', factor: 1 },
] as const;

export interface SongScreen {
  el: HTMLElement;
  /** Stops the music and drops timers (the app calls it when leaving the screen). */
  dispose(): void;
}

export interface SongScreenOptions {
  song: Song;
  synth: Synth;
  onBack: () => void;
  muteButton: () => HTMLElement;
  /** A clean play-along ended (#52): remember it; true when it was this song's first clean play on this device. */
  onClean?: (songId: string) => boolean;
}

/** Phones draw the song staff smaller so 5-6 notes fit at once (still 28px+ apart); bigger screens keep the full size. */
export const PHONE_SCALE = 1.1;
export const PHONE_MAX_WIDTH = 600;
const staffScale = () => (typeof window !== 'undefined' && window.innerWidth <= PHONE_MAX_WIDTH ? PHONE_SCALE : MIN_SCALE);

export function renderSongScreen(o: SongScreenOptions): SongScreen {
  const { song, synth } = o;
  const data = songStaff(song);
  const staff = mountStaffSequence(data.notes, song.clef, { beats: data.beats, bars: data.bars, minScale: staffScale() }, `${song.title}, scrolls sideways`);
  let tempo: (typeof TEMPOS)[number] = TEMPOS[2];
  let accompaniment = true;
  let handle: SequenceHandle | null = null;
  let playing = false;

  let along: PlayAlong | null = null;
  const status = h('p', { class: 'muted song-status', 'aria-live': 'polite', 'data-testid': 'song-status' });
  const playBtn = h('button', { class: 'primary big', 'data-testid': 'song-play', onClick: () => (playing ? stop() : start()) });
  const accBtn = h('button', { class: 'seg', 'data-testid': 'song-accompaniment', onClick: () => {
    accompaniment = !accompaniment;
    stop();
    drawControls();
  } });
  const tempoBtns = TEMPOS.map((t) =>
    h('button', { class: 'seg', 'data-tempo': t.id, onClick: () => {
      tempo = t;
      stop();
      drawControls();
    } }, t.label),
  );

  function drawControls(): void {
    playBtn.replaceChildren(icon(playing ? 'stop' : 'play', 'btn-icon'), h('span', {}, playing ? 'Stop' : 'Listen'));
    accBtn.className = `seg ${accompaniment ? 'seg--on' : ''}`;
    accBtn.setAttribute('aria-pressed', String(accompaniment));
    accBtn.textContent = accompaniment ? 'Accompaniment: on' : 'Accompaniment: off';
    tempoBtns.forEach((b, i) => {
      const on = TEMPOS[i] === tempo;
      b.className = `seg ${on ? 'seg--on' : ''}`;
      b.setAttribute('aria-pressed', String(on));
    });
  }

  const playAlongBtn = h('button', { class: 'primary big', 'data-testid': 'song-playalong', onClick: () => startAlong() }, icon('keyboard', 'btn-icon'), h('span', {}, 'Play it'));

  function startAlong(): void {
    stop();
    synth.unlock();
    along = createPlayAlong({
      song,
      synth,
      staff,
      onClean: (id) => o.onClean?.(id) ?? false,
      onExit: () => {
        along = null;
        el.classList.remove('song--playing');
        controls.hidden = false;
        playSlot.hidden = true;
        playSlot.replaceChildren();
      },
    });
    el.classList.add('song--playing');
    controls.hidden = true;
    playSlot.hidden = false;
    playSlot.replaceChildren(along.el);
  }

  function stop(): void {
    handle?.stop();
    handle = null;
    if (playing) {
      playing = false;
      staff.setCursor(undefined);
      status.textContent = '';
      drawControls();
    }
  }

  function start(): void {
    synth.unlock();
    if (synth.muted) {
      status.textContent = 'Sound is off. Turn it on with the speaker button to listen.';
      return;
    }
    const { events, errors } = tuneEvents(song, { accompaniment });
    if (errors.length) return;
    const noteAt = noteOfEvent(song, accompaniment);
    playing = true;
    status.textContent = '';
    drawControls();
    const mine = (handle = synth.playSequence(events, {
      bpm: Math.max(20, Math.round(song.bpm * tempo.factor)),
      onNote: (i) => {
        const n = noteAt.get(i);
        if (n !== undefined && handle === mine) staff.setCursor(n);
      },
    }));
    void mine.done.then(() => {
      if (handle === mine) {
        handle = null;
        playing = false;
        staff.setCursor(undefined);
        drawControls();
      }
    });
  }

  drawControls();
  const controls = h(
    'section',
    { class: 'card song__controls' },
    playBtn,
    playAlongBtn,
    h('div', { class: 'segmented', role: 'group', 'aria-label': 'Tempo' }, ...tempoBtns),
    accBtn,
    status,
    h('p', { class: 'muted song__credit' }, `Public domain: ${song.credit.source}. Our own simple arrangement.`),
  );
  const playSlot = h('section', { class: 'song__play', hidden: true });
  const el = h(
    'main',
    { class: 'screen song', 'data-song': song.id },
    h(
      'header',
      { class: 'topbar' },
      h('button', { class: 'icon-btn', 'aria-label': 'Back to songs', onClick: o.onBack }, icon('back')),
      h('h1', { class: 'title' }, song.title),
      o.muteButton(),
    ),
    h('section', { class: 'card song__staff' }, staff.el),
    controls,
    playSlot,
  );
  return {
    el,
    dispose() {
      stop();
      along?.dispose();
      along = null;
    },
  };
}
