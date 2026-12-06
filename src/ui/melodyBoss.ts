// Melody Boss: read a short phrase, play it note by note on the on-screen piano, and (when it was read right)
// hear it come alive with an accompaniment. The play shell sees ONE question per phrase and ONE answer at
// the end (`submission`, core/melodyBoss.ts); the note-by-note flow is the pure machine in core/melodyPlay.ts.
//
// Guardrails in this file:
//  - NOTHING sounds when a phrase appears or while it is played, except the key the kid taps (D4, no leaks).
//  - The piano is the Note Catcher one: no key names while a phrase is open (position labels only), only the
//    middle-C anchor is marked.
//  - The "comes alive" reward (chords + bass, the cursor following) is for RIGHT phrases only. A wrong phrase
//    or a "?" replays the melody once, plainly, at its own tempo, with no accompaniment.

import type { Synth } from '../audio/synth';
import type { Profile } from '../core/codec';
import { type StudentState, isDusty, level, recall } from '../core/engine';
import { hintFor } from '../core/hints';
import { coreMode } from '../core/modes';
import { type Clef, displayName, frequency, midi, parseNote } from '../core/music';
import { CATCHER_RANGE, MIDDLE_C } from '../core/noteCatcher';
import {
  MELODY_ITEMS,
  MELODY_MODE,
  type MelodyItem,
  clearNameItSource,
  clefReady,
  lockedReason,
  melodyItem,
  setNameItSource,
} from '../core/melodyBoss';
import { type PlayState, answerOf, giveUp, isOver, missedNotes, startPlay, tap } from '../core/melodyPlay';
import { tuneEvents } from '../core/tune';
import { nominalSpacing } from '../core/staffLayout';
import { tuneStaff } from '../core/tuneStaff';

import { type MountedStaffSequence, type NoteState, mountStaffSequence } from '../render/staffSequence';
import { clear, h } from './dom';
import type { AnswerInput } from './letterPad';
import { defineMode, medalCounts } from './mode';
import { neutralKeyLabels } from './noteCatcher';
import { type Piano, type PianoKey, createPiano, keyName, pianoKeys } from './piano';
import { type PlayHost, PlayShell } from './playShell';
import { icon } from './world/icons';
import './letterMath.css';
import './noteCatcher.css';
import './melodyBoss.css';

/** The tip when a black key is tapped on a naturals-only phrase: no score, tap again (like Note Catcher). */
export const BLACK_KEY_TIP = 'That one is a black key. This tune uses white keys. Try again!';

/** The card's inner width in px: measured when laid out, else estimated from the window (the card is at most 928 wide, 12px padding). */
const cardWidth = (el: HTMLElement) => el.clientWidth || Math.max(240, Math.min(928, (typeof window === 'undefined' ? 928 : window.innerWidth) - 32) - 24);
/** Smallest gap between two neighbouring notes, in px, before the staff scrolls instead of shrinking. */
export const MIN_NOTE_GAP = 28;
/** The staff is drawn at about this many px per viewBox unit when there is room (the height cap may make it smaller). */
const TARGET_SCALE = 1.3;

/**
 * What the staff draws for a phrase: its notes, their values and the bar lines (after the note ending a bar).
 * `spacing` stretches the notes so a short phrase fills most of a wide card; `minWidth` (px) stops a long
 * phrase from shrinking below `MIN_NOTE_GAP` between notes: it scrolls instead (the cursor follows).
 */
export function staffOf(item: MelodyItem, width = 928) {
  const { events, options, taps, tapOf } = tuneStaff(item.phrase);
  const { bars, beats, dotted } = options;
  const nominal = beats.reduce((a, v, i) => a + 44 * nominalSpacing(v, dotted[i]), 0);
  const fixed = 112 + bars.length * 16; // clef, margins and bar lines in viewBox units
  const spacing = Math.min(3, Math.max(1, (width / TARGET_SCALE - fixed) / Math.max(1, nominal)));
  // Quarter gap in viewBox units is 44 * spacing; the whole drawing is about fixed + nominal * spacing wide.
  const minWidth = Math.round(((fixed + nominal * spacing) * MIN_NOTE_GAP) / (44 * spacing));
  return { events, beats, options, taps, tapOf, bars, spacing, minWidth };
}

/** The kid's tapped note fades over this, then a pause, before the playback starts. */
const FADE_MS = 150;
const LEAD_MS = 600;

/** How long a phrase plays, in ms, at its own tempo (accompaniment included: same length). */
export const playbackMs = (item: MelodyItem): number => {
  const { events } = tuneEvents(item.phrase);
  return Math.round(Math.max(0, ...events.map((e) => e.beat + e.beats)) * (60 / item.phrase.bpm) * 1000);
};

interface MelodyInput extends AnswerInput<string> {
  /** Start a phrase: fresh piano centred on middle C, nothing marked. */
  begin(item: MelodyItem): void;
  /** The phrase so far. */
  state(): PlayState | null;
  /** After a wrong key: show the right key (and the tapped one) on the piano, until the next tap. */
  showKeys(right: number, tapped: number): void;
  clearKeyMarks(): void;
}

interface Hooks {
  /** The state changed on a tap (the screen redraws the staff). */
  onTap(state: PlayState, wasRight: boolean): void;
  /** The phrase is over: this is the answer for the engine. */
  onDone(answer: string | null): void;
}

function melodyInput(synth: Synth, hooks: Hooks): MelodyInput {
  let piano: Piano | null = null;
  let keys: PianoKey[] = [];
  let item: MelodyItem | null = null;
  let st: PlayState | null = null;
  let open = true;
  const slot = h('div', { class: 'catcher-input__piano' });
  const tip = h('p', { class: 'catcher__tip', role: 'status', 'data-testid': 'melody-tip' });
  const idk = h('button', { class: 'pad__key pad__idk catcher__idk', 'data-answer': '?', 'aria-label': "I don't know", onClick: () => giveUpNow() }, '?');
  const el = h('div', { class: 'catcher-input', role: 'group', 'aria-label': 'Play the tune on the piano' }, slot, tip, idk);

  const label = (named: boolean) => {
    const neutral = neutralKeyLabels(keys);
    piano?.el.querySelectorAll<HTMLButtonElement>('.piano__key').forEach((b) => {
      const k = keys.find((key) => key.midi === Number(b.dataset.midi))!;
      b.setAttribute('aria-label', named ? keyName(k) : neutral.get(k.midi)!);
    });
    piano?.el.setAttribute('aria-label', named ? 'Piano keyboard' : 'Piano keys');
  };

  function finish() {
    if (!item || !st || !isOver(st)) return;
    hooks.onDone(answerOf(item, st));
  }

  function press(id: string) {
    if (!open || !item || !st || isOver(st)) return;
    const note = parseNote(id);
    // The tapped key always sounds as a normal piano key (D4); nothing else does.
    synth.note(frequency(note));
    if (note.acc) {
      tip.textContent = BLACK_KEY_TIP; // unclear intent: no score, tap again
      return;
    }
    tip.textContent = '';
    const before = st;
    st = tap(st, id);
    const right = st.results[before.cursor]!.mark === 'right';
    hooks.onTap(st, right);
    if (isOver(st)) finish();
  }

  function giveUpNow() {
    if (!open || !item || !st || isOver(st)) return;
    st = giveUp(st);
    hooks.onTap(st, false);
    finish();
  }

  return {
    el,
    state: () => st,
    begin(next) {
      item = next;
      st = startPlay(next);
      tip.textContent = '';
      piano?.dispose();
      keys = pianoKeys(CATCHER_RANGE.low, CATCHER_RANGE.high);
      piano = createPiano({ low: CATCHER_RANGE.low, high: CATCHER_RANGE.high, labels: 'middleC', anchorText: true, scroll: true, onPress: (_m, id) => press(id) });
      clear(slot);
      slot.append(piano.el);
      piano.reveal([midi(parseNote(MIDDLE_C))], false); // always starts centred on middle C: where it is scrolled says nothing
      label(false);
    },
    setEnabled(enabled) {
      open = enabled;
      idk.disabled = !enabled;
      piano?.setEnabled(enabled);
      if (enabled) piano?.clearMarks();
      label(!enabled);
    },
    markRight: () => null,
    markWrong: () => null,
    fromKey(e) {
      return e.key === '?' || e.key === '/' ? { answer: null } : undefined;
    },
    dispose() {
      piano?.dispose();
    },
    showKeys(right, tapped) {
      piano?.clearMarks();
      piano?.mark(right, 'target');
      piano?.mark(tapped, 'wrong');
      piano?.reveal([right, tapped], true);
    },
    clearKeyMarks: () => piano?.clearMarks(),
  };
}

export function melodyBossPlay(host: PlayHost<string>, synth: Synth, profile: Profile): PlayShell<string> {
  const nameSource = () => profile.name;
  setNameItSource(nameSource);
  const staffEl = h('div', { class: 'mb-staff' });
  const replayBtn = h('button', { class: 'mb-replay', 'data-testid': 'mb-replay', hidden: true, onClick: () => replay() }, '▶ Play it again');
  const promptEl = h('div', { class: 'mb-question', 'data-testid': 'mb-question' }, staffEl, h('div', { class: 'mb-actions' }, replayBtn));
  let cur: { item: MelodyItem; mount: MountedStaffSequence; states: NoteState[]; labels: (string | undefined)[]; eventToNote: number[]; taps: number[]; tapOf: number[] } | null = null;
  let outcome: 'correct' | 'wrong' | 'idk' | null = null;
  let handle: { stop(): void } | null = null;
  let lastMs = 0;
  let disposed = false;
  let leadTimer: number | null = null;

  const stop = () => {
    if (leadTimer !== null) window.clearTimeout(leadTimer);
    leadTimer = null;
    handle?.stop();
    handle = null;
  };

  /** Play the phrase: the reward (chords and bass, cursor following) only when `alive`, else the melody alone. */
  function playBack(alive: boolean) {
    if (!cur || disposed) return;
    stop();
    const { item } = cur;
    // The kid's last tapped note is still ringing: fade it, breathe, then play.
    synth.fadeOut(FADE_MS);
    lastMs = LEAD_MS + playbackMs(item);
    leadTimer = window.setTimeout(() => {
      leadTimer = null;
      if (!disposed && cur?.item === item) startPlayback(alive);
    }, LEAD_MS);
  }

  function startPlayback(alive: boolean) {
    if (!cur || disposed) return;
    const { item, mount, eventToNote } = cur;
    const { events } = tuneEvents(item.phrase, { accompaniment: alive });
    const seq = synth.playSequence(events, {
      bpm: item.phrase.bpm,
      onNote: (i) => {
        if (disposed || cur?.item !== item) return;
        const n = eventToNote[i];
        if (n !== undefined && n >= 0) mount.setCursor(n);
      },
    });
    handle = seq;
    void seq.done.then(() => {
      if (!disposed && cur?.item === item && handle === seq) mount.setCursor(undefined);
    });
  }
  const replay = () => playBack(outcome === 'correct');

  const draw = (st: PlayState) => {
    if (!cur) return;
    // One state per staff event: a rest stays plain, a note tied into takes the colour of the note that sounds it.
    const stateOf = (k: number): NoteState => {
      const r = st.results[k];
      return r === undefined ? 'idle' : r.mark === 'right' ? 'right' : r.mark === 'wrong' ? 'wrong' : 'reveal';
    };
    cur.states = cur.tapOf.map((k) => (k < 0 ? 'idle' : stateOf(k)));
    cur.labels = cur.tapOf.map((k, i) => {
      const r = k >= 0 && cur!.taps[k] === i ? st.results[k] : undefined;
      return r && r.mark !== 'right' ? displayName(parseNote(cur!.item.pitches[k]!)) : undefined;
    });
    cur.mount.update({ states: cur.states, labels: cur.labels, cursor: isOver(st) ? undefined : cur.taps[st.cursor] });
  };

  const input: MelodyInput = melodyInput(synth, {
    onTap: (st, right) => {
      draw(st);
      const i = st.results.length - 1;
      const r = st.results[i];
      if (cur && !right && r?.mark === 'wrong') input.showKeys(midi(parseNote(cur.item.pitches[i]!)), midi(parseNote(r.key)));
      else input.clearKeyMarks();
    },
    onDone: (answer) => shell.answer(answer),
  });
  const baseDispose = input.dispose;
  input.dispose = () => {
    disposed = true;
    stop();
    clearNameItSource(nameSource);
    baseDispose?.();
  };

  const shell: PlayShell<string> = new PlayShell<string>(host, {
    unit: 'tunes',
    screenClass: 'note-catcher melody-boss',
    cardClass: 'staff-card mb-card',
    promptEl,
    input: () => input,
    newBadge: '✨ New tune! Not sure? Tap ?',
    // Correct phrases play back as music before the next one: wait for the tune to end, then a beat.
    get correctMs() {
      return lastMs + 700;
    },
    mastered: (state) => {
      const c = medalCounts(state);
      return c.gold + c.silver;
    },
    renderPrompt: (id) => {
      stop(); // the previous tune's playback must not run over the new phrase
      const item = melodyItem(id);
      promptEl.dataset.item = id;
      const { events, options, taps, tapOf, spacing, minWidth } = staffOf(item, cardWidth(staffEl));
      const mount = mountStaffSequence(events, item.clef, { ...options, spacing, maxWidth: 900, cursor: taps[0] }, 'The tune to play, scrolls sideways');
      staffEl.style.setProperty('--mb-min-w', `${minWidth}px`);
      clear(staffEl);
      staffEl.append(mount.el);
      const { noteIndex } = tuneEvents(item.phrase);
      // Playback event -> the staff event (tune note) it starts, for the cursor.
      const eventToNote: number[] = [];
      noteIndex.forEach((e, note) => {
        if (e >= 0 && eventToNote[e] === undefined) eventToNote[e] = note;
      });
      cur = { item, mount, states: [], labels: [], eventToNote, taps, tapOf };
      outcome = null;
      replayBtn.hidden = true;
      input.begin(item);
    },
    // Nothing sounds when the phrase appears (the sound would give the notes away by ear).
    reveal: (_id, o) => {
      outcome = o;
      draw(input.state()!);
      replayBtn.hidden = false;
    },
    // After the answer: right phrase, it comes alive; wrong or "?", the plain melody once.
    play: (_id, when) => {
      if (when === 'answer') playBack(outcome === 'correct');
    },
    feedback: ({ itemId, outcome: o, isNew }) => {
      const item = melodyItem(itemId);
      const st = input.state()!;
      const missed = missedNotes(st);
      const fresh = isNew ? "Here's a new one! " : '';
      const lead = o === 'idk' ? `${fresh}Here's how it goes.` : `${fresh}Here's how it goes. Look at the notes with a mark.`;
      return h(
        'div',
        { class: `hint hint--${o}` },
        h('p', { class: 'hint__lead' }, lead),
        ...missed.slice(0, 3).map((i) => {
          const note = parseNote(item.pitches[i]!);
          const hint = hintFor(note, item.clef);
          return h('div', { class: 'mb-miss' }, h('p', {}, `Note ${i + 1} is ${displayName(note)}. ${hint.position}`), hint.mnemonic && h('p', {}, '🧠 ', hint.mnemonic));
        }),
        missed.length > 3 && h('p', { class: 'muted' }, `And ${missed.length - 3} more to look at.`),
      );
    },
  });
  return shell;
}

/** The Melody Boss progress map: one row of tunes per clef, each cell a tune (its notes), like Word Decoder's words. */
export function renderMelodyMap(state: StudentState, now: number, opts: { lanes?: readonly string[] } = {}): HTMLElement {
  const clefs = (['treble', 'bass'] as Clef[]).filter((c) => !opts.lanes || opts.lanes.includes(c));
  const later = MELODY_ITEMS.filter((i) => clefs.includes(i.clef) && !state.items[i.id]!.unlocked).length;
  return h(
    'div',
    { class: 'lm-map wd-map', 'data-testid': 'melody-map' },
    ...clefs.map((clef) =>
      h(
        'div',
        { class: 'wd-map__lane' },
        clefs.length > 1 && h('h3', { class: 'map-head' }, clef === 'treble' ? 'Treble tunes' : 'Bass tunes'),
        h(
          'div',
          { class: 'wd-map__cells' },
          ...MELODY_ITEMS.filter((i) => i.clef === clef && state.items[i.id]!.unlocked).map((item, n) => {
            const it = state.items[item.id]!;
            const lvl = level(it);
            const dusty = isDusty(it, now);
            const text = `Tune ${n + 1} (${item.pitches.length} notes): ${lvl}${dusty ? ' (needs a polish)' : ''}`;
            return h(
              'span',
              {
                class: `lm-cell wd-cell lm-cell--${lvl}${dusty ? ' lm-cell--dusty' : ''}`,
                'data-item': item.id,
                'data-level': lvl,
                role: 'img',
                'aria-label': text,
                title: text,
                style: lvl === 'learning' ? `--fill: ${Math.round(100 * recall(it, now))}%` : undefined,
              },
              `${n + 1}`,
            );
          }),
        ),
      ),
    ),
    later > 0 && h('p', { class: 'muted lm-map__later' }, icon('lock', 'lm-map__lock'), `${later} more tune${later > 1 ? 's' : ''} to unlock as you learn notes.`),
  );
}

const CLEFS: Clef[] = ['treble', 'bass'];

export const melodyBossMode = defineMode<string>({
  id: 'melody',
  title: 'Melody Boss',
  icon: 'play',
  blurb: 'Read a tune, make music',
  group: 'music',
  core: coreMode('melody'),
  session: MELODY_MODE,
  lanes: 'clefs',
  // No placement: the mode only opens once Name It has enough silver notes in the clef, so the kid has
  // already shown where they are, and the first five tunes use just those notes.
  words: {
    item: 'tune',
    medal: '',
    encourage: 'Every tune you play makes your reading stronger. Tunes turn silver when you read them well, and gold when you still can on another day!',
  },
  // Only the clefs where Name It has taught enough notes; the kid's pick still decides among those.
  groups: (clefs, profile) => {
    if (!profile) return []; // fail closed: no Name It evidence, no tunes
    const ready = clefs.filter((c) => clefReady(profile.name, c));
    return ready.length > 0 ? ready : CLEFS.filter((c) => clefReady(profile.name, c));
  },
  clefOpen: (profile, clef) => clefReady(profile.name, clef),
  createPlay: (host, env) => melodyBossPlay(host, env.synth, env.profile),
  renderMap: renderMelodyMap,
  itemLabel: (id) => {
    const item = melodyItem(id);
    return `${item.pitches.length}-note tune (${item.clef} clef)`;
  },
  availability: (profile) => {
    if (CLEFS.some((c) => clefReady(profile.name, c))) return { ok: true };
    // Show the kind reason for the clef that is closest.
    const reasons = CLEFS.map((c) => lockedReason(profile.name, c)!);
    return { ok: false, reason: `${reasons[0]}!` };
  },
});
