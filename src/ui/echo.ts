// Echo: hear a reference note, then a second note, and find the second one on the piano (relative
// pitch only, D3). A thin client of the play shell. The reference is named and glows on the keyboard;
// the keys are announced by position only while a question is open, so no name gives the answer away.
// Sound is the content here: with sound off the question can't be answered, and says so.

import type { NoteEvent } from '../audio/sequence';
import type { Synth } from '../audio/synth';
import { type StudentState, isDusty, level, recall } from '../core/engine';
import { BLACK_KEY_CONFIRM, BLACK_KEY_TIP, ECHO, ECHO_BPM, ECHO_MODE, TAPPED_KEY_LEAD_BEATS, ECHO_RANGE, type EchoItem, type EchoRung, echoItem, echoLabel, foundWords, blackKeysOpen, missText, playPlan, missPlan, comparePlan, targetName } from '../core/echo';
import { coreMode } from '../core/modes';
import { type Note, frequency, midi, parseNote } from '../core/music';
import { clear, h } from './dom';
import type { AnswerInput } from './letterPad';
import { defineMode, medalCounts } from './mode';
import { neutralKeyLabels } from './noteCatcher';
import { type Piano, type PianoKey, createPiano, keyName, pianoKeys } from './piano';
import { type PlayHost, PlayShell } from './playShell';
import './letterMath.css';
import './echo.css';

/** Beats the tapped key rings alone before the pair replays after an answer. */
const MIDDLE_C_MIDI = midi(parseNote('C4'));
/** A second tap on the same black key sooner than this is a stutter (a double tap meant for a white key): ignored, the pick stays. */
export const DOUBLE_TAP_MS = 400;
/**
 * A picked black key is forgotten after this long without the second tap. The clock starts once the ring has been painted,
 * and a tap that comes too late only picks again: a missed second tap never scores.
 */
export const PICK_MS = 5000;

/** What the kid reads when the sound is off. */
export const NEEDS_SOUND = 'Echo needs sound! Tap the speaker button at the top to turn it on, or the X to go back.';

/** The note events of a question's play plan (reference first, then the second note). */
export function planEvents(item: EchoItem, lead = 0): NoteEvent[] {
  return playPlan(item, lead).map((p) => ({ midi: midi(p.note), beat: p.beat, beats: p.beats, voice: 'melody', vel: 0.9 }));
}

/** The note events of the replay after a miss: the reference and the right note, plus (when `answer` is given) the reference and the child's own. */
export function replayEvents(item: EchoItem, answer: Note | null, lead = 0): NoteEvent[] {
  return (answer ? comparePlan(item, answer, lead) : missPlan(item, lead)).map((p) => ({ midi: midi(p.note), beat: p.beat, beats: p.beats, voice: 'melody', vel: 0.8 }));
}

export interface EchoInput extends AnswerInput<string> {
  /** Show the question: rebuild the piano around the reference. */
  show(item: EchoItem): void;
  /** Light one key as it sounds in the replay (null: back to the reference, the glow the whole question has). */
  light(m: number | null): void;
  /** The key tapped for the current question (null: none, or "?"). */
  given(): string | null;
}

export function echoInput(synth: Synth, onAnswer: (a: string | null) => void, replayPair: () => void, targetOf: (id: string) => string, blackOpen: () => boolean): EchoInput {
  let piano: Piano | null = null;
  let keys: PianoKey[] = [];
  let item: EchoItem | null = null;
  let given: string | null = null;
  let open = false;
  let sawMuted = false;
  let picked: string | null = null;
  let pickedAt = 0;
  let pickTimer: ReturnType<typeof setTimeout> | undefined;
  // When a tap happened is read from the INPUT EVENT's own timestamp, not from when its handler got to run: on a slow
  // device the handlers can lag by hundreds of ms, and a quick double tap must still look quick (and a deliberate one slow).
  let eventTs = Number.NaN;
  const stamp = (e: Event) => {
    eventTs = e.timeStamp;
  };
  const tapTime = () => (Number.isNaN(eventTs) ? performance.now() : eventTs);
  const setPicked = (id: string | null) => {
    picked = id;
    piano?.el.classList.toggle('echo--picking', !!id);
    clearTimeout(pickTimer);
    if (id) {
      pickedAt = tapTime();
      // Start the forgetting clock only once the ring is on screen (two frames), so a slow device is not short-changed.
      const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f: () => void) => setTimeout(f, 0);
      raf(() => raf(() => {
        if (picked === id) pickTimer = setTimeout(clearPick, PICK_MS);
      }));
    }
    piano?.el.querySelectorAll('.echo__picked').forEach((b) => b.classList.remove('echo__picked'));
    if (id) piano?.el.querySelector(`[data-note="${id}"]`)?.classList.add('echo__picked');
  };
  /** Forget a picked black key (and its hint): after a replay, sound on/off, resize, hiding the page, 3 s, or any other key. */
  function clearPick() {
    if (!picked) return;
    setPicked(null);
    if (tip.textContent === BLACK_KEY_CONFIRM) tip.textContent = '';
  }
  const replay = () => {
    clearPick();
    replayPair();
  };
  const slot = h('div', { class: 'echo-input__piano' });
  const idk = h('button', { class: 'pad__key pad__idk echo__idk', 'data-answer': '?', 'aria-label': "I don't know", onClick: () => answer(null) }, '?');
  const again = h('button', { class: 'secondary echo__again', 'data-testid': 'echo-replay', onClick: () => replay() }, '🔊 Hear it again');
  const status = h('p', { class: 'echo__status', role: 'status', 'data-testid': 'echo-status' });
  const tip = h('p', { class: 'echo__tip', role: 'status', 'data-testid': 'echo-tip' });
  const el = h('div', { class: 'echo-input', role: 'group', 'aria-label': 'Find the second note on the piano' }, h('div', { class: 'echo__bar' }, again, status), slot, tip, idk);

  const label = (named: boolean) => {
    const neutral = neutralKeyLabels(keys);
    piano?.el.querySelectorAll<HTMLButtonElement>('.piano__key').forEach((b) => {
      const k = keys.find((key) => key.midi === Number(b.dataset.midi))!;
      const isRef = item && k.midi === midi(item.reference);
      const text = named ? keyName(k) : neutral.get(k.midi)!;
      b.setAttribute('aria-label', isRef ? `${text}, the reference note ${item!.reference.letter}` : text);
    });
    piano?.el.setAttribute('aria-label', named ? 'Piano keyboard' : 'Piano keys');
  };

  /** Keys and "?" answer only while a question is open AND sound is on. */
  const apply = () => {
    const muted = synth.muted;
    const on = open && !muted;
    idk.disabled = !on;
    piano?.setEnabled(on);
    if (open && muted) {
      status.textContent = NEEDS_SOUND;
      status.classList.add('echo__status--nosound');
    } else if (status.classList.contains('echo__status--nosound')) {
      status.textContent = open ? 'Listen…' : '';
      status.classList.remove('echo__status--nosound');
    }
    if (muted !== sawMutedNow) clearPick();
    sawMutedNow = muted;
    sawMuted = open && muted;
  };
  let sawMutedNow = synth.muted;

  function answer(a: string | null) {
    if (!open || synth.muted) return;
    // Until a black-key target is open a black key is not an answer: say so, with no score, and let the kid tap again.
    // Once one is open, every black key is a real answer on every question (a tip on some would give the answer away),
    // but it answers on its SECOND tap, the same on every question: the black keys' hit areas cover most of the visible
    // white strip between them, and a tap aimed at a white key must not score as a wrong black one.
    const black = a !== null && !!parseNote(a).acc;
    if (black && !blackOpen()) {
      tip.textContent = BLACK_KEY_TIP;
      synth.note(frequency(parseNote(a)));
      return;
    }
    if (black && picked !== a) {
      // The first tap is SILENT (a black key that sounded unscored could be auditioned, which white keys cannot): the ring
      // and the words only.
      tip.textContent = BLACK_KEY_CONFIRM;
      setPicked(a);
      return;
    }
    if (black) {
      const gap = tapTime() - pickedAt;
      // A stutter: the same black key again within DOUBLE_TAP_MS of the first TAP (event time) is ignored (keeps the pick, no noise).
      if (gap < DOUBLE_TAP_MS) return;
      // Too late (the pick should have faded): it only picks again, it never scores.
      if (gap > PICK_MS) {
        tip.textContent = BLACK_KEY_CONFIRM;
        setPicked(a);
        return;
      }
    }
    setPicked(null);
    tip.textContent = '';
    given = a;
    // The pressed key sounds at once (D4); the shell replays the pair after it.
    if (a !== null) synth.note(frequency(parseNote(a)));
    onAnswer(a);
  }

  // Turning the sound on (the top bar's button, anywhere on the page) wakes a question that was waiting.
  const onClick = () => {
    const wasMuted = sawMuted;
    apply();
    if (wasMuted && !synth.muted && open) replay();
  };
  document.addEventListener('click', onClick);
  const onHide = () => {
    if (document.hidden) clearPick();
  };
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) window.addEventListener(type, stamp, true);
  window.addEventListener('resize', clearPick);
  window.addEventListener('orientationchange', clearPick);
  document.addEventListener('visibilitychange', onHide);

  return {
    el,
    given: () => given,
    light(m) {
      piano?.highlight(m ?? (item ? midi(item.reference) : null));
    },
    show(it) {
      item = it;
      piano?.dispose();
      keys = pianoKeys(ECHO_RANGE.low, ECHO_RANGE.high);
      piano = createPiano({ low: ECHO_RANGE.low, high: ECHO_RANGE.high, labels: 'middleC', anchorText: true, scroll: true, onPress: (_m, id) => answer(id) });
      clear(slot);
      slot.append(piano.el);
      // The reference glows for the whole question. The view is centered on it, so where the keyboard is
      // scrolled says nothing about the answer (middle C stays in view too when both fit).
      piano.highlight(midi(it.reference));
      piano.reveal([midi(it.reference), MIDDLE_C_MIDI], false);
      given = null;
      setPicked(null);
      tip.textContent = '';
      status.classList.remove('echo__status--nosound');
      status.textContent = 'Listen…';
      label(false);
    },
    setEnabled(enabled) {
      open = enabled;
      if (!enabled) clearPick();
      if (enabled) {
        piano?.clearMarks();
        label(false);
      } else label(true);
      apply();
    },
    markRight(itemId) {
      const target = targetOf(itemId);
      piano?.mark(midi(parseNote(target)), given === target ? 'right' : 'target');
      // After a miss or "?", bring the right key, the reference and the tapped key into view together.
      if (given !== target && item) piano?.reveal([midi(parseNote(target)), midi(item.reference), ...(given ? [midi(parseNote(given))] : [])], true);
      status.textContent = '';
      return piano?.el.querySelector<HTMLElement>(`[data-note="${target}"]`) ?? null;
    },
    markWrong(_itemId, ans) {
      piano?.mark(midi(parseNote(ans)), 'wrong');
      return piano?.el.querySelector<HTMLElement>(`[data-note="${ans}"]`) ?? null;
    },
    fromKey(e) {
      if (e.key === 'r' || e.key === 'R') {
        replay();
        return 'handled';
      }
      return e.key === '?' || e.key === '/' ? { answer: null } : undefined;
    },
    dispose() {
      clearTimeout(pickTimer);
      for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) window.removeEventListener(type, stamp, true);
      window.removeEventListener('resize', clearPick);
      window.removeEventListener('orientationchange', clearPick);
      document.removeEventListener('visibilitychange', onHide);
      document.removeEventListener('click', onClick);
      piano?.dispose();
    },
  };
}

export function echoPlay(host: PlayHost<string>, synth: Synth): PlayShell<string> {
  const prompt = h('p', { class: 'lm-prompt echo__prompt' });
  const promptEl = h('div', { class: 'lm-question echo-question', 'data-testid': 'echo-question' }, prompt);
  let current: EchoItem | null = null;
  let handle: { stop(): void } | null = null;
  let input: EchoInput | null = null;
  let replayAnswer = true;
  /** Set only after a wrong answer: "Hear it again" then compares with the child's note, until the next question. */
  let miss: Note | null = null;
  let slowSeq = 0;

  /** Play the reference, then the second note (always in that order). `lead` is beats to wait first. */
  const playPair = (lead = 0) => {
    handle?.stop();
    handle = null;
    if (!current || synth.muted) return;
    handle = synth.playSequence(planEvents(current, lead), { bpm: ECHO_BPM });
  };

  /** After a miss: the reference and right answer (and, for "Hear it again", the reference and the child's own), lighting each key as it sounds. */
  const playMiss = (lead: number, compare: boolean) => {
    handle?.stop();
    handle = null;
    if (!current || !miss || synth.muted) return;
    const item = current;
    const events = replayEvents(item, compare ? miss : null, lead);
    const lit = [item.target, miss];
    const mine = ++slowSeq;
    const seq = synth.playSequence(events, {
      bpm: ECHO_BPM,
      onNote: (i) => {
        if (mine === slowSeq && current === item) input?.light(midi(i === 1 ? lit[0]! : i === 3 ? lit[1]! : item.reference));
      },
    });
    handle = seq;
    void seq.done.then(() => {
      if (mine === slowSeq && current === item) input?.light(null);
    });
  };

  return new PlayShell<string>(host, {
    unit: 'keys',
    earGroups: ['echo'],
    screenClass: 'echo',
    cardClass: 'staff-card lm-card',
    promptEl,
    input: (onAnswer) => (input = echoInput(synth, onAnswer, () => (miss ? playMiss(0, true) : playPair(0)), (id) => host.session.mode.engine.answerOf(id), () => blackKeysOpen(host.state))),
    newBadge: '✨ New sound! Know the key? If not, tap ?',
    correctMs: 900,
    mastered: (state) => {
      const c = medalCounts(state);
      return c.gold + c.silver;
    },
    renderPrompt: (id) => {
      current = echoItem(id);
      miss = null;
      slowSeq++;
      promptEl.dataset.item = id;
      clear(prompt);
      const where = current.reference.octave < 4 ? 'a low ' : current.reference.octave > 4 ? 'a high ' : '';
      prompt.append(where ? 'This is ' + where : 'This is ', h('strong', { class: 'lm-letter' }, current.reference.letter), '. Now listen: where is the next note?');
      input?.show(current);
    },
    // The pair plays with the question (reference first), and again with the answer after the tapped
    // key has rung: a right answer, a miss and "?" all hear it (D4). Nothing here depends on the answer.
    // A right answer is not replayed: the tapped key's own sound confirms it (and the next question moves on fast).
    reveal: (_id, outcome) => {
      replayAnswer = outcome !== 'correct';
      const tapped = input?.given();
      miss = outcome === 'wrong' && tapped ? parseNote(tapped) : null;
    },
    play: (_id, when) => {
      if (when === 'answer' && !replayAnswer) return;
      if (miss) return playMiss(TAPPED_KEY_LEAD_BEATS, false);
      playPair(when === 'ask' ? 0 : input?.given() ? TAPPED_KEY_LEAD_BEATS : 0);
    },
    feedback: ({ itemId, outcome, answer, isNew }) => {
      const item = echoItem(itemId);
      const found = `The second note was ${foundWords(item)}: the ${targetName(item)} key.`;
      const lead = outcome === 'wrong' ? `${isNew ? "Here's a new one! " : ''}${missText(item, answer!)}` : `${isNew ? "Here's a new one! " : 'Thanks for being honest! '}${found}`;
      return h(
        'div',
        { class: `hint hint--${outcome}` },
        h('p', { class: 'hint__lead' }, lead),
        h('p', {}, outcome === 'wrong' ? '👂 Listen to the right note. Tap "Hear it again" to compare with yours.' : '👂 Listen to both notes again. Higher notes are to the right on the piano; lower notes are to the left.'),
      );
    },
  });
}

const RUNG_TITLES: Record<EchoRung, string> = {
  stepUp: 'A step up',
  stepDown: 'A step down',
  skipUp: 'A skip up',
  skipDown: 'A skip down',
  fifthUp: 'A leap up',
  fifthDown: 'A leap down',
  octaveUp: 'An octave up',
  octaveDown: 'An octave down',
  fourthUp: 'A short leap up',
  fourthDown: 'A short leap down',
  sixthUp: 'A long leap up',
  sixthDown: 'A long leap down',
  halfUp: 'A half step up',
  halfDown: 'A half step down',
};

/** The Echo progress map: a row of five squares per rung, one for each reference note. */
export function renderEchoMap(state: StudentState, now: number): HTMLElement {
  const items = ECHO.groups.echo!;
  const rungs = [...new Set(items.map((i) => i.rung))];
  return h(
    'div',
    { class: 'lm-map echo-map', 'data-testid': 'echo-map' },
    ...rungs.map((rung) =>
      h(
        'div',
        { class: 'lm-row' },
        h('span', { class: 'lm-row__title' }, RUNG_TITLES[rung]),
        h(
          'span',
          { class: 'lm-row__cells echo-map__cells' },
          ...items
            .filter((i) => i.rung === rung)
            .map((item) => {
              const it = state.items[item.id]!;
              const lvl = level(it);
              const dusty = isDusty(it, now);
              const text = lvl === 'locked' ? 'Coming soon' : `${echoLabel(item.id)}: ${lvl}${dusty ? ' (needs a polish)' : ''}`;
              return h(
                'span',
                {
                  class: `lm-cell lm-cell--${lvl}${dusty ? ' lm-cell--dusty' : ''}`,
                  'data-item': item.id,
                  'data-level': lvl,
                  role: 'img',
                  'aria-label': text,
                  title: text,
                  style: lvl === 'learning' ? `--fill: ${Math.round(100 * recall(it, now))}%` : undefined,
                },
                lvl === 'locked' ? '' : `${item.reference.letter}${item.reference.octave === 4 ? '' : item.reference.octave}`,
              );
            }),
        ),
      ),
    ),
  );
}

/** Echo's registration: its home card, and everything the app needs to play it and show its progress. */
export const echoMode = defineMode<string>({
  id: 'echo',
  title: 'Echo',
  icon: 'soundOn',
  blurb: 'Hear a note, find the next one',
  group: 'ear',
  core: coreMode('echo'),
  session: ECHO_MODE,
  words: {
    item: 'sound',
    medal: 'echo',
    encourage: 'Every practice trains your ears. Squares turn silver when you hear them well, and gold when you still do on another day!',
  },
  createPlay: (host, env) => echoPlay(host, env.synth),
  renderMap: renderEchoMap,
  itemLabel: echoLabel,
  // No placement round: hearing is not something a kid can show at sight, and the ladder's first
  // rungs are quick with first-try credit and rung transfer (see the PR notes).
  placement: false,
});
