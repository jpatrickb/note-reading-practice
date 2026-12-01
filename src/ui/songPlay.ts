// Song play-along (#52): play a song you unlocked on the on-screen piano, note by note, at your own pace.
//
// Guardrails: no clock and no speed scoring (the cursor waits). A wrong key gets a gentle mark and shows the
// right key, then the kid goes on. Nothing here touches the learner model, medals or goals: it is a reward
// (D10-D14). The fuller celebration is for the FIRST clean play of a song on this device only. The kid's own
// keys sound; the reward playback waits for the last key to fade and a short pause, so it never overlaps it.
// Leaving the screen stops every sound (`dispose`). Help (the next key lit) is off by default: the skill is reading.

import type { Synth } from '../audio/synth';
import { CATCHER_RANGE } from '../core/noteCatcher';
import { displayName, frequency, midi, parseNote } from '../core/music';
import {
  type SongPlay,
  atLineEnd,
  fractionDone,
  isClean,
  isSongOver,
  nextLine,
  progressText,
  startSongPlay,
  tapSong,
} from '../core/songPlay';
import { type Song, noteOfEvent, songStaff } from '../core/songs';
import { tuneEvents } from '../core/tune';
import type { MountedStaffSequence, NoteState } from '../render/staffSequence';
import { BLACK_KEY_TIP } from './melodyBoss';
import { clear, h } from './dom';
import { createPiano, type Piano } from './piano';
import { icon } from './world/icons';
import './songPlay.css';

/** The kid's last key fades over this, then a pause, before the song plays back. */
const FADE_MS = 150;
const LEAD_MS = 600;

export const SOUND_OFF_PLAY = 'Sound is off. Turn it on with the speaker button to hear your keys.';

export interface PlayAlongOptions {
  song: Song;
  synth: Synth;
  staff: MountedStaffSequence;
  /** A clean play just ended: remember it; true when it was this song's first clean play on this device. */
  onClean: (songId: string) => boolean;
  /** Back to the listening screen. */
  onExit: () => void;
}

export interface PlayAlong {
  el: HTMLElement;
  /** Stops all sound and timers (the app calls it when leaving the screen). */
  dispose(): void;
}

export function createPlayAlong(o: PlayAlongOptions): PlayAlong {
  const { song, synth, staff } = o;
  const shape = songStaff(song);
  let st: SongPlay = startSongPlay(song);
  let help = false;
  let disposed = false;
  let leadTimer: number | null = null;
  let seq: { stop(): void } | null = null;
  let piano: Piano | null = null;

  const progressText_ = h('span', { 'data-testid': 'play-progress' });
  const bar = h('span', { class: 'play-bar__fill' });
  const progress = h('div', { class: 'play-progress', 'aria-live': 'polite' }, progressText_, h('span', { class: 'play-bar', 'aria-hidden': 'true' }, bar));
  const tip = h('p', { class: 'play-tip', role: 'status', 'data-testid': 'play-tip' });
  const slot = h('div', { class: 'play-piano' });
  const helpBtn = h('button', { class: 'secondary', 'data-testid': 'play-help', onClick: () => setHelp(!help) });
  const nextBtn = h('button', { class: 'primary big', 'data-testid': 'play-next', hidden: true, onClick: () => goOn() }, 'Next line');
  const stopBtn = h('button', { class: 'secondary', 'data-testid': 'play-stop', onClick: () => leave() }, icon('stop', 'btn-icon'), h('span', {}, 'Stop'));
  const reward = h('div', { class: 'play-reward', hidden: true, role: 'status' });
  const againBtn = h('button', { class: 'primary big', 'data-testid': 'play-again', onClick: () => restart() }, 'Play it again');
  const doneBtn = h('button', { class: 'secondary', 'data-testid': 'play-done', onClick: () => leave() }, 'Back to the song');
  const rewardBtns = h('div', { class: 'play-actions', hidden: true }, againBtn, doneBtn);
  const actions = h('div', { class: 'play-actions' }, nextBtn, helpBtn, stopBtn);
  const top = h('div', { class: 'card play-card' }, progress);
  const bottom = h('div', { class: 'card play-card' }, tip, actions, reward, rewardBtns);
  // The piano sits between two cards, outside them: it is wider than the column on purpose (see piano.css).
  const el = h('div', { class: 'play-along', 'data-testid': 'play-along' }, top, slot, bottom);

  const silence = () => {
    if (leadTimer !== null) window.clearTimeout(leadTimer);
    leadTimer = null;
    seq?.stop();
    seq = null;
  };

  function drawHelp(): void {
    helpBtn.setAttribute('aria-pressed', String(help));
    helpBtn.textContent = help ? 'Help: on' : 'Help: next key';
  }

  function setHelp(on: boolean): void {
    help = on;
    drawHelp();
    piano?.clearMarks();
    tip.textContent = '';
    markNext();
  }

  /** With help on, the next key glows (never the case by default: reading the staff is the skill). */
  function markNext(): void {
    if (!help || !piano || isSongOver(st) || atLineEnd(st)) return;
    const m = midi(parseNote(st.pitches[st.cursor]!));
    piano.mark(m, 'hint');
    piano.reveal([m], true);
  }

  function drawStaff(): void {
    // Per staff event: a rest is just a rest; a note tied into takes the colour of the note that sounds it.
    const stateOf = (k: number): NoteState => {
      const mark = st.marks[k];
      if (k < st.cursor) return mark === 'miss' ? 'reveal' : 'right';
      return k === st.cursor && mark === 'miss' ? 'wrong' : 'idle';
    };
    const states = shape.tapOf.map((k): NoteState => (k < 0 ? 'idle' : stateOf(k)));
    const labels = shape.events.map((_, i) => {
      const k = st.staffIndex.indexOf(i);
      return k >= 0 && st.marks[k] === 'miss' ? displayName(parseNote(st.pitches[k]!)) : undefined;
    });
    const line = st.phrases[Math.min(st.phrase, st.phrases.length - 1)]!;
    const dim = shape.events.map((_, i) => i < line.staffFrom || i >= line.staffTo);
    staff.update({ states, labels, dim: isSongOver(st) ? undefined : dim });
    staff.setCursor(isSongOver(st) ? undefined : st.staffIndex[st.cursor]);
  }

  function draw(): void {
    progressText_.textContent = isSongOver(st) ? 'All done!' : progressText(st);
    bar.style.width = `${Math.round(fractionDone(st) * 100)}%`;
    nextBtn.hidden = !atLineEnd(st);
    piano?.setEnabled(!atLineEnd(st) && !isSongOver(st));
    drawStaff();
  }

  function press(id: string): void {
    // The tapped key always sounds as a normal piano key; nothing else does while playing.
    synth.note(frequency(parseNote(id)));
    const before = st;
    const { state, result } = tapSong(st, id);
    if (result === 'ignored') return;
    if (result === 'black') {
      tip.textContent = BLACK_KEY_TIP;
      return;
    }
    st = state;
    piano?.clearMarks();
    if (result === 'wrong') {
      const right = midi(parseNote(before.pitches[before.cursor]!));
      tip.textContent = 'Not that one. The glowing key is the one to play.';
      piano?.mark(right, 'target');
      piano?.mark(midi(parseNote(id)), 'wrong');
      piano?.reveal([right, midi(parseNote(id))], true);
      draw();
      return;
    }
    tip.textContent = '';
    draw();
    if (isSongOver(st)) finish();
    else if (atLineEnd(st)) tip.textContent = 'Nice line! Tap Next line when you are ready.';
    else markNext();
  }

  function mountPiano(): void {
    piano?.dispose();
    piano = createPiano({ low: CATCHER_RANGE.low, high: CATCHER_RANGE.high, labels: 'middleC', anchorText: true, scroll: true, onPress: (_m, id) => press(id) });
    clear(slot);
    slot.append(piano.el);
    // Starts over the song's own range (nothing is graded, so this gives nothing away), the first note always in view.
    const ms = st.pitches.map((p) => midi(parseNote(p)));
    piano.reveal([ms[0]!, Math.min(...ms), Math.max(...ms)], false);
  }

  function goOn(): void {
    st = nextLine(st);
    tip.textContent = '';
    draw();
    if (!isSongOver(st)) staff.scrollToEvent(st.staffIndex[st.cursor]!); // "note 1" of the new line is what is on screen
    markNext();
  }

  function finish(): void {
    const clean = isClean(st);
    const first = clean ? o.onClean(song.id) : false;
    piano?.clearMarks();
    slot.hidden = true;
    actions.hidden = true;
    tip.textContent = '';
    reward.hidden = false;
    rewardBtns.hidden = false;
    reward.className = `play-reward${first ? ' play-reward--first' : ''}`;
    reward.setAttribute('data-testid', first ? 'song-celebrate' : 'song-reward');
    const headline = first ? 'You played it without a single wrong note!' : 'You played the whole song!';
    const sub = first ? 'First time for this song. Listen to it come alive!' : clean ? 'Listen to it come alive!' : 'You kept going until it was right. Listen to it come alive!';
    reward.replaceChildren(
      ...(first ? [h('span', { class: 'play-stars', 'aria-hidden': 'true' }, icon('star'), icon('sparkle'), icon('star'))] : []),
      h('strong', { class: 'play-reward__head' }, headline),
      h('span', {}, synth.muted ? 'Sound is off. Turn it on with the speaker button to hear the song.' : sub),
    );
    staff.setCursor(undefined);
    playBack();
  }

  /** The last key fades, a pause, then the song with its accompaniment (cursor following). Never over the kid's note. */
  function playBack(): void {
    silence();
    if (synth.muted) return;
    synth.fadeOut(FADE_MS);
    leadTimer = window.setTimeout(() => {
      leadTimer = null;
      if (disposed) return;
      const { events } = tuneEvents(song, { accompaniment: true });
      const noteAt = noteOfEvent(song, true);
      const mine = (seq = synth.playSequence(events, {
        bpm: song.bpm,
        onNote: (i) => {
          const n = noteAt.get(i);
          if (!disposed && seq === mine && n !== undefined) staff.setCursor(n);
        },
      }));
      void mine.done.then(() => {
        if (!disposed && seq === mine) {
          seq = null;
          staff.setCursor(undefined);
        }
      });
    }, LEAD_MS);
  }

  function restart(): void {
    silence();
    synth.stopAll();
    st = startSongPlay(song);
    reward.hidden = true;
    rewardBtns.hidden = true;
    slot.hidden = false;
    actions.hidden = false;
    tip.textContent = synth.muted ? SOUND_OFF_PLAY : '';
    mountPiano();
    draw();
    staff.scrollToEvent(0);
    markNext();
  }

  function leave(): void {
    dispose();
    o.onExit();
  }

  function dispose(): void {
    disposed = true;
    silence();
    synth.stopAll();
    piano?.dispose();
    piano = null;
    staff.update({ states: undefined, labels: undefined, dim: undefined });
    staff.setCursor(undefined);
  }

  drawHelp();
  mountPiano();
  tip.textContent = synth.muted ? SOUND_OFF_PLAY : '';
  draw();
  return { el, dispose };
}
