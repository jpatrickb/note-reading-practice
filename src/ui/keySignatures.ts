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
  soundingMidis,
  sharpsOrFlats,
  tonicTriad,
  keyTitle,
  minorTitle,
} from '../core/keySignatures';
import { coreMode } from '../core/modes';
import { type AnswerName, type Clef } from '../core/music';
import { GLYPHS } from '../render/glyphs';
import { renderKeyStaff } from '../render/keySignature';
import { renderStaffSequence } from '../render/staffSequence';
import { type AccidentalAnswer, accidentalPad, parseAnswerToken } from './accidentalInput';
import { clear, h } from './dom';
import type { AnswerInput } from './letterPad';
import { defineMode, medalCounts } from './mode';
import { type PlayHost, PlayShell } from './playShell';
import './letterMath.css';
import './keySignatures.css';

const frequencyOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

const SLOTS = 3;

/** 'F# C G#' as kids read it: F♯ C G♯. */
const showAll = (names: string) => names.split(' ').map(shown).join(' ');

export interface KeySigInput extends AnswerInput<string> {
  /** The names entered so far (after an answer: the whole attempt), for the reveal staff. */
  given(): string[];
}

/**
 * The pad, with ♯/♭ always on, plus three slots for the notes-in-a-key questions. A name question answers on the first
 * letter; a spelling question fills the slots left to right (tap a filled slot to clear from there, Backspace removes
 * the last) and answers when the third is in. Answers are bare names ('G', 'Bb') joined by spaces ('F# C G#'): the engine
 * compares them with the item's spelled answer. Never the 12-key keyboard: a key has no spelling.
 */
export function keySigInput(onAnswer: (answer: string | null) => void): KeySigInput {
  let need = 1;
  let picked: string[] = [];
  let open = true;
  let wrong: boolean[] = [];

  const slots = Array.from({ length: SLOTS }, (_, i) => h('button', { class: 'ks-slot', type: 'button', onClick: () => open && clearFrom(i) }, '?'));
  const slotRow = h('div', { class: 'ks-slots', role: 'group', 'aria-label': 'Your notes, in order', hidden: true }, ...slots);
  const pad = accidentalPad({
    label: 'Key names',
    accidentals: () => true,
    target: (id) => keySigAnswer(keySigItem(id)) as AnswerName,
    onAnswer: (t) => (t === null ? onAnswer(null) : void take(parseAnswerToken(t)!.name)),
  });
  const el = h('div', { class: 'ks-input' }, slotRow, pad.el);

  const draw = () => {
    slots.forEach((s, i) => {
      s.hidden = i >= need;
      const name = picked[i];
      s.textContent = name ? shown(name) : '?';
      s.classList.toggle('is-filled', !!name);
      s.classList.toggle('is-wrong', !!wrong[i]);
      s.setAttribute('aria-label', name ? `Note ${i + 1}, ${shown(name)}. Tap to clear.` : `Note ${i + 1}, empty`);
    });
    slotRow.hidden = need === 1;
  };
  function clearFrom(i: number) {
    picked = picked.slice(0, i);
    draw();
  }
  /** One more name; answers when it is the last. */
  function take(name: string): void {
    if (!open || picked.length >= need) return;
    picked.push(name);
    draw();
    if (picked.length === need) onAnswer(picked.join(' '));
  }

  return {
    el,
    given: () => picked,
    ask(id) {
      need = keySigItem(id).rung === 'inKey' ? SLOTS : 1;
      picked = [];
      wrong = [];
      draw();
      pad.ask?.(id);
    },
    setEnabled(next) {
      open = next;
      pad.setEnabled(next);
      slots.forEach((s) => (s.disabled = !next));
      if (next) {
        wrong = [];
        draw();
      }
    },
    markRight: (id) => (keySigItem(id).rung !== 'inKey' ? pad.markRight(id) : slotRow),
    markWrong(id, answer) {
      if (keySigItem(id).rung !== 'inKey') return pad.markWrong(id, `pad:${answer}` as AccidentalAnswer);
      const want = keySigAnswer(keySigItem(id)).split(' ');
      picked = answer.split(' ');
      wrong = picked.map((n, i) => n !== want[i]);
      draw();
      return slotRow;
    },
    fromKey(e) {
      const r = pad.fromKey(e);
      if (r === undefined) {
        if (e.key === 'Backspace' && open && picked.length) return clearFrom(picked.length - 1), 'handled';
        return undefined;
      }
      if (r === 'handled') return r;
      if (r.answer === null) return { answer: null };
      // `take` answers by itself when the last note goes in, so the shell must not submit this key a second time.
      take(parseAnswerToken(r.answer)!.name);
      return 'handled';
    },
    dispose: () => pad.dispose?.(),
  };
}

export function keySignaturesPlay(host: PlayHost<string>, synth: Synth): PlayShell<string> {
  const promptEl = h('div', { class: 'ks-question', 'data-testid': 'ks-question' });
  let input: KeySigInput | null = null;
  const draw = (item: KeySigItem, reveal: 'correct' | 'wrong' | 'reveal' | null = null) => {
    clear(promptEl);
    promptEl.dataset.item = item.id;
    const answer = reveal ? keySigAnswer(item) : '';
    let staff: SVGSVGElement;
    if (item.rung !== 'inKey') {
      const label = item.rung === 'minor' ? minorTitle(answer) : shown(answer);
      staff = renderKeyStaff(item.key.count, item.clef, { state: reveal ?? 'idle', label: reveal ? label : undefined });
    } else {
      const want = answer ? answer.split(' ') : [];
      const got = input?.given() ?? [];
      staff = renderStaffSequence(item.notes!, item.clef, {
        keySignature: item.key.count,
        states: reveal ? want.map((w, i) => (reveal === 'reveal' ? 'reveal' : got[i] === w ? 'right' : 'wrong')) : undefined,
        labels: reveal ? want.map(shown) : undefined,
      });
      staff.setAttribute('aria-label', `${item.clef} clef, key signature with ${sharpsOrFlats(item.key.count)}, and 3 notes`);
    }
    promptEl.append(h('p', { class: 'ks-prompt' }, keySigPrompt(item)), h('div', { class: 'staff-host ks-staff' }, staff));
  };
  return new PlayShell<string>(host, {
    unit: 'skills',
    screenClass: 'key-signatures',
    cardClass: 'staff-card ks-card',
    promptEl,
    input: (onAnswer) => (input = keySigInput(onAnswer)),
    newBadge: '✨ New question! Know it? If not, tap ?',
    answerLabel: showAll,
    correctMs: 1000,
    mastered: (state) => {
      const c = medalCounts(state);
      return c.gold + c.silver;
    },
    renderPrompt: (id) => draw(keySigItem(id)),
    // Only now does the name appear: the key beside its signature, or the note as it sounds in the key.
    reveal: (id, outcome) => {
      const item = keySigItem(id);
      draw(item, outcome === 'correct' ? 'correct' : outcome === 'wrong' ? 'wrong' : 'reveal');
    },
    /** Relative pitch: after the answer, the key's tonic chord (the note itself for an 'inKey' question). Nothing sounds on ask. */
    play: (id, when) => {
      if (when === 'ask') return;
      const item = keySigItem(id);
      if (item.rung === 'inKey') return soundingMidis(item).forEach((m, i) => synth.note(frequencyOf(m), i * 0.55, 0.9));
      const [r, t, f] = tonicTriad(item.key, item.rung === 'minor');
      [r, t, f].forEach((m, i) => synth.note(frequencyOf(m), i * 0.2, 0.7));
      synth.chord([r, t, f], 0.6, 1.0);
    },
    feedback: ({ itemId, outcome, answer, isNew }) => {
      const item = keySigItem(itemId);
      const hint = keySigHint(item);
      const target = keySigAnswer(item);
      const answerIs =
        item.rung === 'name'
          ? `This is ${keyTitle(item.key)}.`
          : item.rung === 'minor'
            ? `This is ${minorTitle(target)}.`
            : `In ${keyTitle(item.key)} these notes are ${showAll(target)}.`;
      const kind = keySigMistake(item, answer);
      const lead = kind
        ? `${kind} ${answerIs}`
        : isNew
          ? `Here's a new one! ${answerIs}`
          : outcome === 'wrong'
            ? `Not ${showAll(answer!)}. ${answerIs}`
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
              lvl === 'locked' ? '' : item.rung === 'minor' ? `${shown(keySigAnswer(item))}m` : shown(item.key.name),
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
        row('Spell notes in a key', items.filter((i) => i.rung === 'inKey')),
        row('Name the minor key', items.filter((i) => i.rung === 'minor')),
      ];
    }),
  );
}
