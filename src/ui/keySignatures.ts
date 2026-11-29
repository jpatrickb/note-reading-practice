// Key Signatures screens: show a signature, name the major key (or a note, in that key) on the letter pad with
// ♯/♭. A thin client of the play shell. The ♯/♭ keys are ALWAYS on: hiding them on a "C" or "G" question would
// say "no accidental here".

import type { Synth } from '../audio/synth';
import { type StudentState, isDusty, level, recall } from '../core/engine';
import {
  KEY_SIGNATURES,
  KEY_SIG_MODE,
  type KeySigItem,
  keySigAnswer,
  keySigHint,
  keySigItem,
  keySigLabel,
  keySigMistake,
  keySigPrompt,
  shown,
  soundingMidi,
  tonicTriad,
  keyTitle,
} from '../core/keySignatures';
import { coreMode } from '../core/modes';
import { type AnswerName, type Clef } from '../core/music';
import { GLYPHS } from '../render/glyphs';
import { renderKeyStaff } from '../render/keySignature';
import { type AccidentalAnswer, accidentalPad, parseAnswerToken } from './accidentalInput';
import { clear, h } from './dom';
import type { AnswerInput } from './letterPad';
import { defineMode, medalCounts } from './mode';
import { type PlayHost, PlayShell } from './playShell';
import './letterMath.css';
import './keySignatures.css';

const frequencyOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/**
 * The pad, with ♯/♭ always on. Answers are bare names ('G', 'Bb'): the engine compares them with the item's spelled
 * answer. Never the 12-key keyboard: a key has no spelling, and "which key is six sharps" is exactly the spelling.
 */
export function keySigInput(onAnswer: (answer: string | null) => void, target: (id: string) => string): AnswerInput<string> {
  const bare = (t: AccidentalAnswer | null) => (t === null ? null : parseAnswerToken(t)!.name);
  const pad = accidentalPad({
    label: 'Key names',
    accidentals: () => true,
    target: (id) => target(id) as AnswerName,
    onAnswer: (t) => onAnswer(bare(t)),
  });
  return {
    ...pad,
    markWrong: (id, answer) => pad.markWrong(id, `pad:${answer}` as AccidentalAnswer),
    fromKey(e) {
      const r = pad.fromKey(e);
      return r === undefined || r === 'handled' ? r : { answer: bare(r.answer) };
    },
  };
}

export function keySignaturesPlay(host: PlayHost<string>, synth: Synth): PlayShell<string> {
  const promptEl = h('div', { class: 'ks-question', 'data-testid': 'ks-question' });
  const draw = (item: KeySigItem, opts: { state?: 'correct' | 'wrong' | 'reveal'; label?: string } = {}) => {
    clear(promptEl);
    promptEl.dataset.item = item.id;
    promptEl.append(h('p', { class: 'ks-prompt' }, keySigPrompt(item)), h('div', { class: 'staff-host' }, renderKeyStaff(item.key.count, item.clef, { note: item.note, ...opts })));
  };
  return new PlayShell<string>(host, {
    unit: 'skills',
    screenClass: 'key-signatures',
    cardClass: 'staff-card ks-card',
    promptEl,
    input: (onAnswer) => keySigInput(onAnswer, (id) => host.session.mode.engine.answerOf(id)),
    newBadge: '✨ New question! Know it? If not, tap ?',
    answerLabel: shown,
    correctMs: 1000,
    mastered: (state) => {
      const c = medalCounts(state);
      return c.gold + c.silver;
    },
    renderPrompt: (id) => draw(keySigItem(id)),
    // Only now does the name appear: the key beside its signature, or the note as it sounds in the key.
    reveal: (id, outcome) => {
      const item = keySigItem(id);
      draw(item, { state: outcome === 'correct' ? 'correct' : outcome === 'wrong' ? 'wrong' : 'reveal', label: shown(keySigAnswer(item)) });
    },
    /** Relative pitch: after the answer, the key's tonic chord (the note itself for an 'inKey' question). Nothing sounds on ask. */
    play: (id, when) => {
      if (when === 'ask') return;
      const item = keySigItem(id);
      if (item.rung === 'inKey') return synth.note(frequencyOf(soundingMidi(item)), 0, 1.2);
      const [r, t, f] = tonicTriad(item.key);
      [r, t, f].forEach((m, i) => synth.note(frequencyOf(m), i * 0.3, 0.7));
      synth.chord([r, t, f], 1.0, 1.4);
    },
    feedback: ({ itemId, outcome, answer, isNew }) => {
      const item = keySigItem(itemId);
      const hint = keySigHint(item);
      const target = keySigAnswer(item);
      const answerIs =
        item.rung === 'name' ? `This is ${keyTitle(item.key)}.` : `This note is ${shown(target)}${item.key.count === 0 ? '' : ` in ${keyTitle(item.key)}`}.`;
      const kind = keySigMistake(item, answer);
      const lead = kind
        ? `${kind} ${answerIs}`
        : isNew
          ? `Here's a new one! ${answerIs}`
          : outcome === 'wrong'
            ? `Not ${shown(answer!)}. ${answerIs}`
            : `${answerIs} Thanks for being honest!`;
      return h(
        'div',
        { class: `hint hint--${outcome}` },
        h('p', { class: 'hint__lead' }, lead),
        ...hint.lines.map((line) => h('p', {}, '🧠 ', line)),
      );
    },
  });
}

/** Key Signatures' registration: its home card, and everything the app needs to play it and show its progress. */
export const keySignaturesMode = defineMode<string>({
  id: 'keysig',
  title: 'Key Signatures',
  icon: keySignatureIcon,
  blurb: 'Name the key signature',
  group: 'alphabet',
  core: coreMode('keysig'),
  session: KEY_SIG_MODE,
  lanes: 'clefs',
  words: {
    item: 'question',
    medal: '',
    encourage:
      'Every practice makes key signatures easier to read. Squares turn silver when you know them well, and gold when you still know them on another day!',
  },
  createPlay: (host, env) => keySignaturesPlay(host, env.synth),
  renderMap: (state, now, opts) => renderKeySigMap(state, now, opts?.lanes),
  itemLabel: keySigLabel,
});

/** A sharp and a flat side by side: drawn from the same Bravura outlines as the staff. */
function keySignatureIcon(): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon icon--keysig');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const mk = (d: string, tx: number) => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    p.setAttribute('transform', `translate(${tx} 12) scale(0.032 -0.032)`);
    p.setAttribute('fill', 'currentColor');
    return p;
  };
  svg.append(mk(SHARP_PATH, 2.5), mk(FLAT_PATH, 13.5));
  return svg;
}

const SHARP_PATH: string = GLYPHS.sharp.path;
const FLAT_PATH: string = GLYPHS.flat.path;

/**
 * The mastery map: per clef, a row of squares for the keys ("name" skill) and a row for notes read in a key.
 * Squares fill blue while learning, then turn silver and gold, like Letter Math's.
 */
export function renderKeySigMap(state: StudentState, now: number, lanes?: readonly string[]): HTMLElement {
  const clefs = (['treble', 'bass'] as Clef[]).filter((c) => !lanes || lanes.includes(c));
  const row = (title: string, items: readonly KeySigItem[]) => {
    const open = items.filter((i) => state.items[i.id]!.unlocked).length;
    return (
      open > 0 &&
      h(
        'div',
        { class: 'lm-row' },
        h('span', { class: 'lm-row__title' }, title),
        h(
          'span',
          { class: 'lm-row__cells ks-cells' },
          ...items.map((item) => {
            const it = state.items[item.id]!;
            const lvl = level(it);
            const dusty = isDusty(it, now);
            const label = `${keySigLabel(item.id)}: ${lvl === 'locked' ? 'Coming soon' : lvl}${dusty ? ' (needs a polish)' : ''}`;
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
              lvl === 'locked' ? '' : shown(keySigAnswer(item)),
            );
          }),
        ),
      )
    );
  };
  return h(
    'div',
    { class: 'lm-map', 'data-testid': 'keysig-map' },
    ...clefs.flatMap((clef) => {
      const items = KEY_SIGNATURES.groups[clef]!;
      return [
        clefs.length > 1 && h('h3', { class: 'map-head' }, clef === 'treble' ? 'Treble clef' : 'Bass clef'),
        row('Name the key', items.filter((i) => i.rung === 'name')),
        row('Notes in a key', items.filter((i) => i.rung === 'inKey')),
      ];
    }),
  );
}
