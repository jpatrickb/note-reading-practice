// Step or Skip screens: two notes on a staff, a 2nd-to-8th pad, and the mastery map. A thin client of
// the play shell. The notes sound only AFTER the answer: a kid with a good ear could otherwise hear
// "close together" or "far apart" and skip the reading (D3/D4 still hold: every answer sounds).

import type { SequenceHandle, Synth } from '../audio/synth';
import { type StudentState, isDusty, level, recall } from '../core/engine';
import { coreMode } from '../core/modes';
import { type Note, midi } from '../core/music';
import { STEP_ANSWERS, STEP_SKIP, STEP_SKIP_MODE, drawNotes, ordinal, stepHint, stepItem, stepLabel, walkLine } from '../core/stepSkip';
import { type MountedStaffSequence, mountStaffSequence } from '../render/staffSequence';
import { clear, h } from './dom';
import type { AnswerInput } from './letterPad';
import { defineMode, medalCounts } from './mode';
import { type PlayHost, PlayShell } from './playShell';
import './stepSkip.css';

/** The pair of notes: 2 beats at this tempo. */
export const PAIR_BPM = 90;
/** A right answer waits for the pair to finish (1.33 s of notes plus the release tail). */
export const ADVANCE_MS = 1800;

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

export function stepSkipPlay(host: PlayHost<string>, synth: Synth): PlayShell<string> {
  const promptEl = h('div', { class: 'ss-question', 'data-testid': 'ss-question' });
  let notes: [Note, Note] | null = null;
  let staff: MountedStaffSequence | null = null;
  let playing: SequenceHandle | null = null;

  /** The two notes, one after the other, with the reading cursor following the sound. */
  const hear = () => {
    if (!notes) return;
    playing?.stop();
    const shown = staff; // the staff of THIS question, even if the next one is on screen when a note lands
    const events = notes.map((n, i) => ({ midi: midi(n), beat: i, beats: 1, voice: 'melody' as const, vel: 0.8 }));
    const mine = synth.playSequence(events, { bpm: PAIR_BPM, onNote: (i) => shown?.setCursor(i) });
    playing = mine;
    void mine.done.then(() => {
      shown?.setCursor(undefined);
    });
  };

  return new PlayShell<string>(host, {
    unit: 'skills',
    screenClass: 'step-skip',
    cardClass: 'staff-card ss-card',
    promptEl,
    input: (onAnswer) => numberPad(onAnswer, (id) => host.session.mode.engine.answerOf(id)),
    newBadge: '✨ New question! Know it? If not, tap ?',
    correctMs: ADVANCE_MS,
    praiseTarget: true,
    mastered: (state) => {
      const c = medalCounts(state);
      return c.gold + c.silver;
    },
    renderPrompt: (id) => {
      const item = stepItem(id);
      // The previous pair is left to finish: a right answer's sound is never cut by the next question.
      notes = drawNotes(item);
      staff = mountStaffSequence(notes, item.clef, { maxWidth: 260 }, 'Two notes on the staff');
      clear(promptEl);
      promptEl.dataset.item = id;
      promptEl.append(h('p', { class: 'ss-prompt' }, 'How far apart are these two notes?'), staff.el);
    },
    // Once answered the letters appear under the notes; before that nothing names them.
    reveal: (_id, outcome) => {
      if (!notes) return;
      const state = outcome === 'correct' ? 'right' : 'reveal';
      staff?.update({ states: [state, state], labels: notes.map((n) => n.letter) });
    },
    play: (_id, when) => {
      if (when === 'answer') hear();
    },
    feedback: ({ itemId, outcome, answer, isNew }) => {
      const item = stepItem(itemId);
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
}

/** The mastery map: a row per interval size per clef, with an up and a down square. */
export function renderStepMap(state: StudentState, now: number, opts: { lanes?: readonly string[] } = {}): HTMLElement {
  const clefs = (['treble', 'bass'] as const).filter((c) => !opts.lanes || opts.lanes.includes(c));
  return h(
    'div',
    { class: 'ss-map', 'data-testid': 'step-map' },
    ...clefs.flatMap((clef) => {
      const items = STEP_SKIP.groups[clef]!;
      const sizes = [...new Set(items.map((i) => i.size))].sort((a, b) => a - b);
      return [
        clefs.length > 1 && h('h3', { class: 'map-head' }, clef === 'treble' ? 'Treble clef' : 'Bass clef'),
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
