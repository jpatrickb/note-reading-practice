// Letter Math screens: the play flow and the mastery grid. Same feel as Name It: A–G pad + "?",
// correct answers auto-advance, wrong/"?" show the letter walk and wait for "Got it".

import type { Synth } from '../audio/synth';
import { type StudentState, isDusty, level, recall } from '../core/engine';
import {
  LETTER_MATH_MODE,
  answerSentence,
  letterHint,
  letterItem,
  letterLabel,
  letterNotes,
  prompt,
  rungRows,
  shown,
  rungTitle,
  sameNameFeedback,
  startName,
} from '../core/letters';
import { coreMode } from '../core/modes';
import { type AnswerName, frequency } from '../core/music';
import { clear, h } from './dom';
import { type AccidentalAnswer, accidentalPad, parseAnswerToken } from './accidentalInput';
import type { AnswerInput } from './letterPad';
import { defineMode, medalCounts } from './mode';
import { type PlayHost, PlayShell } from './playShell';
import { icon } from './world/icons';
import './letterMath.css';

/**
 * The answer input: the A–G pad, plus ♯/♭ only for the 'enh' ("another name for C♯") questions. Always the PAD, never
 * the 12-key keyboard: a key has no spelling and is graded by pitch, so tapping the key the question already names
 * would be "right", and "another name" is exactly the spelling. On the pad the original spelling is wrong.
 * Answers are bare names ('C', 'Db'): the engine compares them with the item's spelled answer.
 */
export function letterInput(onAnswer: (answer: string | null) => void, target: (id: string) => string): AnswerInput<string> {
  const bare = (t: AccidentalAnswer | null) => (t === null ? null : parseAnswerToken(t)!.name);
  const pad = accidentalPad({
    label: 'Letter names',
    accidentals: () => false,
    target: (id) => target(id) as AnswerName,
    onAnswer: (t) => onAnswer(bare(t)),
  });
  const mods = pad.el.querySelector<HTMLElement>('.apad__mods')!;
  mods.remove();
  return {
    ...pad,
    ask(id) {
      const on = letterItem(id).rung === 'enh';
      pad.setAccidentals(on);
      // Off means off the page, not just hidden: a hidden ♯ must not be the first pad key anything finds.
      if (on) pad.el.prepend(mods);
      else mods.remove();
    },
    markWrong: (id, answer) => pad.markWrong(id, `pad:${answer}` as AccidentalAnswer),
    fromKey(e) {
      const r = pad.fromKey(e);
      return r === undefined || r === 'handled' ? r : { answer: bare(r.answer) };
    },
  };
}

export function letterMathPlay(host: PlayHost<string>, synth: Synth): PlayShell<string> {
  const promptEl = h('div', { class: 'lm-question', 'data-testid': 'lm-question' });
  return new PlayShell<string>(host, {
    unit: 'skills',
    screenClass: 'letter-math',
    cardClass: 'staff-card lm-card',
    promptEl,
    input: (onAnswer) => letterInput(onAnswer, (id) => host.session.mode.engine.answerOf(id)),
    newBadge: '✨ New question! Know it? If not, tap ?',
    correctMs: 1000,
    praiseTarget: true,
    mastered: (state) => {
      const c = medalCounts(state);
      return c.gold + c.silver;
    },
    renderPrompt: (id) => {
      const item = letterItem(id);
      const p = prompt(item);
      clear(promptEl);
      promptEl.dataset.item = item.id;
      promptEl.append(h('p', { class: 'lm-prompt' }, `${p.lead} `, h('strong', { class: 'lm-letter' }, p.letter), p.tail));
    },
    /** Relative-pitch ear training for free: the start note, then the answer note. */
    play: (id, when) => {
      if (when === 'ask') return;
      const [a, b] = letterNotes(letterItem(id));
      synth.note(frequency(a), 0, 0.9);
      if (frequency(a) !== frequency(b)) synth.note(frequency(b), 0.5, 1.2); // another name: the same key, heard once
    },
    feedback: ({ itemId, outcome, answer, isNew }) => {
      const item = letterItem(itemId);
      const hint = letterHint(item);
      const sentence = answerSentence(item);
      const same = sameNameFeedback(item, answer);
      const lead = isNew
        ? `Here's a new one! ${outcome === 'wrong' ? `(Not ${shown(answer!)}.) ` : ''}${same} ${sentence}`.replace('  ', ' ')
        : outcome === 'wrong'
          ? `${same || `Not ${shown(answer!)}.`} ${sentence}`
          : `${sentence} Thanks for being honest!`;
      const last = hint.walk.length - 1;
      return h(
        'div',
        { class: `hint hint--${outcome}` },
        h('p', { class: 'hint__lead' }, lead),
        h(
          'ol',
          { class: 'lm-walk', 'aria-label': 'Letter walk' },
          ...hint.walk.map((s, i) =>
            h(
              'li',
              { class: `lm-step${i === 0 ? ' lm-step--start' : ''}${i === last ? ' lm-step--end' : ''}${s.skipped ? ' lm-step--skipped' : ''}` },
              s.label ?? s.letter,
              s.n !== undefined && h('small', {}, String(s.n)),
            ),
          ),
        ),
        ...hint.lines.map((line) => h('p', {}, line)),
      );
    },
  });
}

/** Letter Math's registration: its home card, and everything the app needs to play it and show its progress. */
export const letterMathMode = defineMode<string>({
  id: 'letters',
  title: 'Letter Math',
  icon: 'letters',
  blurb: 'Next letter, skips and intervals',
  group: 'alphabet',
  core: coreMode('letters'),
  session: LETTER_MATH_MODE,
  words: {
    item: 'question',
    medal: '',
    encourage:
      'Every practice makes your musical alphabet stronger. Squares turn silver when you know them well, and gold when you still know them on another day!',
  },
  createPlay: (host, env) => letterMathPlay(host, env.synth),
  renderMap: (state, now) => renderLetterMap(state, now),
  placement: true,
  placedLine: (id) => `You're starting with “${letterLabel(id)}” questions.`,
  itemLabel: letterLabel,
});

/**
 * The Letter Math mastery map: one row of 7 squares (start letters A–G) per skill that has opened.
 * Squares fill blue while learning, then turn silver and gold, like the keys on the keyboard.
 */
export function renderLetterMap(state: StudentState, now: number): HTMLElement {
  const rows = rungRows();
  const open = rows.filter((r) => r.items.some((i) => state.items[i.id]!.unlocked));
  const later = rows.length - open.length;
  return h(
    'div',
    { class: 'lm-map', 'data-testid': 'letter-map' },
    ...open.map(({ rung, items }) =>
      h(
        'div',
        { class: 'lm-row' },
        h('span', { class: 'lm-row__title' }, rungTitle(rung)),
        h(
          'span',
          { class: 'lm-row__cells' },
          ...items.map((item) => {
            const it = state.items[item.id]!;
            const lvl = level(it);
            const dusty = isDusty(it, now);
            const label = `${answerSentence(item)} ${lvl === 'locked' ? 'Coming soon' : lvl}${dusty ? ' (needs a polish)' : ''}`;
            return h(
              'span',
              {
                class: `lm-cell lm-cell--${lvl}${dusty ? ' lm-cell--dusty' : ''}`,
                'data-item': item.id,
                'data-level': lvl,
                role: 'img',
                'aria-label': lvl === 'locked' ? 'Coming soon' : label,
                title: lvl === 'locked' ? 'Coming soon' : label,
                style: lvl === 'learning' ? `--fill: ${Math.round(100 * recall(it, now))}%` : undefined,
              },
              lvl === 'locked' ? '' : startName(item),
            );
          }),
        ),
      ),
    ),
    later > 0 && h('p', { class: 'muted lm-map__later' }, icon('lock', 'lm-map__lock'), `${later} more skill${later > 1 ? 's' : ''} to unlock as you go.`),
  );
}
