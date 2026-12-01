// Step or Skip screens: two notes on a staff, a 2nd-to-8th pad, and the mastery map. A thin client of
// the play shell. In the READING lane the notes sound only AFTER the answer: a kid with a good ear could otherwise hear
// "close together" or "far apart" and skip the reading (D3/D4 still hold: every answer sounds).
// The BY-EAR lane (#109) is the opposite: a named, shown first note, then the pair plays with the question (and as often
// as the kid asks), and the kid names the interval and its direction. Sound is the content: with sound off it cannot
// be answered, and says so (like Echo). Nothing on screen names the second note before the answer.

import type { SequenceHandle, Synth } from '../audio/synth';
import { type StudentState, isDusty, level, recall } from '../core/engine';
import { coreMode } from '../core/modes';
import { type Note, midi } from '../core/music';
import {
  SIZES,
  STEP_ANSWERS,
  STEP_SKIP,
  STEP_SKIP_MODE,
  drawEarFirst,
  drawNotes,
  earHint,
  earPhrase,
  earSecond,
  earWalk,
  ordinal,
  stepGroups,
  stepHint,
  stepItem,
  stepLabel,
  walkLine,
} from '../core/stepSkip';
import { type MountedStaffSequence, mountStaffSequence } from '../render/staffSequence';
import { clear, h } from './dom';
import type { AnswerInput } from './letterPad';
import { defineMode, medalCounts } from './mode';
import { type PlayHost, PlayShell } from './playShell';
import './stepSkip.css';

/** The pair of notes: 2 beats at this tempo. */
export const PAIR_BPM = 90;

/** The 2nd to 8th pad plus "?": all seven answers are always on screen. */
function numberPad(onAnswer: (answer: string | null) => void, target: (id: string) => string): AnswerInput<string> {
  const el = h(
    'div',
    { class: 'pad', role: 'group', 'aria-label': 'Interval size' },
    ...STEP_ANSWERS.map((n) => h('button', { class: 'pad__key ss-pad__key', 'data-answer': n, onClick: () => onAnswer(n) }, ordinal(Number(n)))),
    h('button', { class: 'pad__key pad__idk', 'data-answer': '?', 'aria-label': "I don't know", onClick: () => onAnswer(null) }, '?'),
  );
  const key = (answer: string) => el.querySelector<HTMLElement>(`[data-answer="${answer}"]`);
  return {
    el,
    setEnabled(enabled) {
      el.querySelectorAll<HTMLButtonElement>('.pad__key').forEach((b) => {
        b.disabled = !enabled;
        if (enabled) b.classList.remove('pad__key--right', 'pad__key--wrong');
      });
    },
    markRight(id) {
      const b = key(target(id));
      b?.classList.add('pad__key--right');
      return b;
    },
    markWrong(_id, answer) {
      const b = key(answer);
      b?.classList.add('pad__key--wrong');
      return b;
    },
    fromKey(e) {
      if (STEP_ANSWERS.includes(e.key)) return { answer: e.key };
      return e.key === '?' || e.key === '/' ? { answer: null } : undefined;
    },
  };
}

/** What the kid reads when the sound is off. */
export const NEEDS_SOUND = 'Step or Skip by ear needs sound! Tap the speaker button at the top to turn it on.';

/** The by-ear pad: up and down rows of 2nd to 8th (all fourteen answers always on screen), "?" and a replay with no limit. */
function earPad(synth: Synth, onAnswer: (answer: string | null) => void, replay: () => void, target: (id: string) => string, skipListening: () => void) {
  let open = false;
  let sawMuted = false;
  const status = h('p', { class: 'ss-ear__status', role: 'status', 'data-testid': 'ss-ear-status' });
  const skip = h('button', { class: 'secondary ss-ear__skip', type: 'button', 'data-testid': 'ss-skip-ear', hidden: true, onClick: () => skipListening() }, 'Skip listening for now');
  const again = h('button', { class: 'secondary ss-ear__again', type: 'button', 'data-testid': 'ss-replay', onClick: () => replay() }, '🔊 Hear it again');
  const keyFor = (dir: 'up' | 'down', size: number) =>
    h(
      'button',
      {
        class: 'pad__key ss-ear__key',
        type: 'button',
        'data-answer': `${dir}${size}`,
        'aria-label': `${dir === 'up' ? 'Up' : 'Down'} a ${ordinal(size)}`,
        onClick: () => give(`${dir}${size}`),
      },
      h('span', { class: 'ss-ear__arrow', 'aria-hidden': 'true' }, dir === 'up' ? '↑' : '↓'),
      h('span', {}, ordinal(size)),
    );
  const row = (dir: 'up' | 'down') => h('div', { class: 'ss-ear__row', role: 'group', 'aria-label': dir === 'up' ? 'Going up' : 'Going down' }, ...SIZES.map((n) => keyFor(dir, n)));
  const idk = h('button', { class: 'pad__key pad__idk ss-ear__idk', type: 'button', 'data-answer': '?', 'aria-label': "I don't know", onClick: () => give(null) }, '?');
  const el = h('div', { class: 'ss-ear', role: 'group', 'aria-label': 'Which interval, and which way?' }, status, skip, row('up'), row('down'), h('div', { class: 'ss-ear__bar' }, again, idk));
  const keys = () => el.querySelectorAll<HTMLButtonElement>('.pad__key');
  const key = (answer: string) => el.querySelector<HTMLElement>(`[data-answer="${answer}"]`);

  /** Keys and "?" answer only while a question is open AND sound is on: no blind guessing. */
  const apply = () => {
    const on = open && !synth.muted;
    keys().forEach((b) => (b.disabled = !on));
    skip.hidden = !(open && synth.muted);
    if (open && synth.muted) {
      status.textContent = NEEDS_SOUND;
      status.classList.add('ss-ear__status--nosound');
    } else if (status.classList.contains('ss-ear__status--nosound')) {
      status.textContent = '';
      status.classList.remove('ss-ear__status--nosound');
    }
    sawMuted = open && synth.muted;
  };
  function give(a: string | null) {
    if (!open || synth.muted) return;
    onAnswer(a);
  }
  // Turning the sound on (the top bar's button, anywhere on the page) wakes a question that was waiting.
  const onClick = () => {
    const wasMuted = sawMuted;
    apply();
    if (wasMuted && !synth.muted && open) replay();
  };
  document.addEventListener('click', onClick);
  return {
    el,
    setEnabled(enabled: boolean) {
      open = enabled;
      if (enabled) {
        keys().forEach((b) => b.classList.remove('pad__key--right', 'pad__key--wrong'));
      }
      // After the answer the feedback has its own "Hear again": one replay button on screen at a time.
      again.style.visibility = enabled ? 'visible' : 'hidden';
      apply();
    },
    markRight: (id: string) => {
      const b = key(target(id));
      b?.classList.add('pad__key--right');
      return b;
    },
    markWrong: (_id: string, answer: string) => {
      const b = key(answer);
      b?.classList.add('pad__key--wrong');
      return b;
    },
    fromKey(e: KeyboardEvent) {
      if (e.key === 'r' || e.key === 'R') {
        replay();
        return 'handled' as const;
      }
      if (e.key !== '?' && e.key !== '/') return undefined;
      // With the sound off "?" is no answer either: no blind guessing, however it is pressed.
      return synth.muted ? ('handled' as const) : { answer: null };
    },
    dispose: () => document.removeEventListener('click', onClick),
  };
}

/** One input for both lanes: the reading pad or the by-ear pad, whichever the question being asked needs. */
function stepInput(synth: Synth, onAnswer: (answer: string | null) => void, replay: () => void, target: (id: string) => string, skipListening: () => void): AnswerInput<string> {
  const reading = numberPad(onAnswer, target);
  const ear = earPad(synth, onAnswer, replay, target, skipListening);
  const el = h('div', { class: 'ss-input', 'data-testid': 'ss-input' }, reading.el);
  let current: AnswerInput<string> = reading;
  return {
    el,
    ask(id) {
      current = stepItem(id).ear ? ear : reading;
      // Only the pad in use is in the page (a hidden duplicate would match a `.pad [data-answer]` lookup).
      el.replaceChildren(current.el);
    },
    setEnabled: (enabled) => current.setEnabled(enabled),
    markRight: (id) => current.markRight(id),
    markWrong: (id, answer) => current.markWrong(id, answer),
    fromKey: (e) => current.fromKey(e),
    dispose: () => ear.dispose(),
  };
}

export function stepSkipPlay(host: PlayHost<string>, synth: Synth): PlayShell<string> {
  const promptEl = h('div', { class: 'ss-question', 'data-testid': 'ss-question' });
  let notes: [Note, Note] | null = null;
  let staff: MountedStaffSequence | null = null;
  let playing: SequenceHandle | null = null;
  let item: ReturnType<typeof stepItem> | null = null;
  let shell: PlayShell<string> | null = null;

  /** The two notes, one after the other, with the reading cursor following the sound. */
  const hear = () => {
    if (!notes || synth.muted) return;
    playing?.stop();
    const shown = staff; // the staff of THIS question, even if the next one is on screen when a note lands
    const events = notes.map((n, i) => ({ midi: midi(n), beat: i, beats: 1, voice: 'melody' as const, vel: 0.8 }));
    const mine = synth.playSequence(events, { bpm: PAIR_BPM, onNote: (i) => shown?.setCursor(i) });
    playing = mine;
    void mine.done.then(() => {
      shown?.setCursor(undefined);
    });
  };

  shell = new PlayShell<string>(host, {
    unit: 'skills',
    earGroups: ['hear'],
    screenClass: 'step-skip',
    cardClass: 'staff-card ss-card',
    promptEl,
    input: (onAnswer) => stepInput(synth, onAnswer, hear, (id) => host.session.mode.engine.answerOf(id), () => shell?.skipEar()),
    newBadge: '✨ New question! Know it? If not, tap ?',
    // The flying key after a right answer: "5th ↓" for a by-ear answer ("down5"), the number as before when reading.
    answerLabel: (a) => (/^(up|down)[2-8]$/.test(a) ? `${ordinal(Number(a.slice(-1)))} ${a.startsWith('up') ? '↑' : '↓'}` : a),
    correctMs: 1000, // the shell also waits for the pair's sound to finish
    // The right answer is named next to the check when reading (the number); by ear the walk after a miss says it in words, and a right answer needs no label.
    get praiseTarget() {
      return !item?.ear;
    },
    mastered: (state) => {
      const c = medalCounts(state);
      return c.gold + c.silver;
    },
    renderPrompt: (id) => {
      item = stepItem(id);
      clear(promptEl);
      promptEl.dataset.item = id;
      promptEl.dataset.lane = item.ear ? 'hear' : item.clef;
      if (item.ear) {
        // The first note is shown AND named; the second exists only as sound until the answer.
        const first = drawEarFirst();
        notes = [first, earSecond(item, first)];
        staff = mountStaffSequence([first], 'treble', { maxWidth: 260 }, `The first note is ${first.letter}`);
        promptEl.append(h('p', { class: 'ss-prompt' }, 'This is ', h('strong', { class: 'lm-letter' }, first.letter), '. Listen: how far does the music go, and which way?'), staff.el);
        return;
      }
      notes = drawNotes(item);
      staff = mountStaffSequence(notes, item.clef, { maxWidth: 260 }, 'Two notes on the staff');
      promptEl.append(h('p', { class: 'ss-prompt' }, 'How far apart are these two notes?'), staff.el);
    },
    // Once answered the letters appear under the notes; before that nothing names them.
    reveal: (_id, outcome) => {
      if (!notes) return;
      const state = outcome === 'correct' ? 'right' : 'reveal';
      if (item?.ear) {
        // Now the second note joins the first on the staff.
        const both = mountStaffSequence(notes, 'treble', { maxWidth: 260, states: [state, state], labels: notes.map((n) => n.letter) }, 'The two notes');
        staff?.el.replaceWith(both.el);
        staff = both;
        return;
      }
      staff?.update({ states: [state, state], labels: notes.map((n) => n.letter) });
    },
    play: (_id, when) => {
      // By ear the pair sounds with the question (the kid can ask again, as often as they like), and again with the answer.
      if (when === 'answer' || item?.ear) hear();
    },
    feedback: ({ itemId, outcome, answer, isNew }) => {
      const item = stepItem(itemId);
      if (item.ear) return earFeedback(item, notes, outcome, answer, isNew, hear);
      const line = notes ? walkLine(notes[0], notes[1]) : '';
      const lead = isNew
        ? `Here's a new one! ${outcome === 'wrong' ? `(Not a ${ordinal(Number(answer))}.) ` : ''}`
        : outcome === 'wrong'
          ? `That's not a ${ordinal(Number(answer))}. `
          : 'Thanks for being honest! ';
      return h(
        'div',
        { class: `hint hint--${outcome}` },
        h('p', { class: 'hint__lead ss-walk', 'data-testid': 'ss-walk' }, lead, line),
        h('p', {}, stepHint(item.size)),
        h('button', { class: 'secondary ss-hear', 'data-testid': 'ss-hear', onClick: hear }, '🔊 Hear again'),
      );
    },
  });
  return shell;
}

/** By ear: what the pair was, in letters, and what that interval sounds like. */
function earFeedback(item: ReturnType<typeof stepItem>, notes: [Note, Note] | null, outcome: 'wrong' | 'idk', answer: string | null, isNew: boolean, hear: () => void): HTMLElement {
  const said = answer === null ? null : earPhrase(answer);
  const lead =
    outcome === 'wrong' && said
      ? `${isNew ? "Here's a new one! " : ''}That's not ${said}. `
      : isNew
        ? "Here's a new one! "
        : 'Thanks for being honest! ';
  const right = notes ? earWalk(item, notes[0], notes[1]) : '';
  const wrongWay = outcome === 'wrong' && answer !== null && !answer.startsWith(item.dir);
  return h(
    'div',
    { class: `hint hint--${outcome}` },
    h('p', { class: 'hint__lead ss-walk', 'data-testid': 'ss-walk' }, lead, right),
    h('p', {}, wrongWay ? `Listen to which way it went: this one went ${item.dir}. ` : '', earHint(item.size)),
    h('button', { class: 'secondary ss-hear', 'data-testid': 'ss-hear', onClick: hear }, '🔊 Hear again'),
  );
}

/** The mastery map: a row per interval size per clef, with an up and a down square. */
export function renderStepMap(state: StudentState, now: number, opts: { lanes?: readonly string[] } = {}): HTMLElement {
  const clefs = (['treble', 'bass'] as const).filter((c) => !opts.lanes || opts.lanes.includes(c));
  // The by-ear rows show once practiced (or asked for): they are not part of a kid's clef choice.
  const played = STEP_SKIP.groups.hear!.some((i) => (state.items[i.id]?.n ?? 0) > 0);
  const sections = [...clefs, ...((opts.lanes ? opts.lanes.includes('hear') : played) ? (['hear'] as const) : [])];
  return h(
    'div',
    { class: 'ss-map', 'data-testid': 'step-map' },
    ...sections.flatMap((clef) => {
      const items = STEP_SKIP.groups[clef]!;
      const sizes = [...new Set(items.map((i) => i.size))].sort((a, b) => a - b);
      return [
        sections.length > 1 && h('h3', { class: 'map-head' }, clef === 'treble' ? 'Treble clef' : clef === 'bass' ? 'Bass clef' : 'By ear'),
        ...sizes.map((size) =>
          h(
            'div',
            { class: 'ss-row' },
            h('span', { class: 'ss-row__title' }, ordinal(size)),
            h(
              'span',
              { class: 'ss-row__cells' },
              ...items
                .filter((i) => i.size === size)
                .sort((a, b) => (a.dir === b.dir ? 0 : a.dir === 'up' ? -1 : 1))
                .map((item) => {
                  const it = state.items[item.id]!;
                  const lvl = level(it);
                  const dusty = isDusty(it, now);
                  const text = lvl === 'locked' ? 'Coming soon' : `${stepLabel(item.id)}: ${lvl}${dusty ? ' (needs a polish)' : ''}`;
                  return h(
                    'span',
                    {
                      class: `ss-cell ss-cell--${lvl}${dusty ? ' ss-cell--dusty' : ''}`,
                      'data-item': item.id,
                      'data-level': lvl,
                      role: 'img',
                      'aria-label': text,
                      title: text,
                      style: lvl === 'learning' ? `--fill: ${Math.round(100 * recall(it, now))}%` : undefined,
                    },
                    lvl === 'locked' ? '' : item.dir === 'up' ? '↑' : '↓',
                  );
                }),
            ),
          ),
        ),
      ];
    }),
  );
}

/** Step or Skip's registration. */
export const stepSkipMode = defineMode<string>({
  id: 'steps',
  title: 'Step or Skip',
  icon: 'note',
  blurb: 'Step, skip or leap? Name the interval',
  group: 'alphabet',
  core: coreMode('steps'),
  session: STEP_SKIP_MODE,
  lanes: 'clefs',
  groups: (clefs, profile) => stepGroups(clefs, profile?.steps),
  earGroups: ['hear'],
  words: {
    item: 'question',
    medal: '',
    encourage:
      'Every practice helps you see how far notes travel. Squares turn silver when you know them well, and gold when you still know them on another day!',
  },
  createPlay: (host, env) => stepSkipPlay(host, env.synth),
  renderMap: renderStepMap,
  itemLabel: stepLabel,
  // Seven answers (D63), and nothing on screen or in the sound names the interval before the answer.
  placement: true,
  placedLine: (id) => `You're starting with ${stepLabel(id)}.`,
});
