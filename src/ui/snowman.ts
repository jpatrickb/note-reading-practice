// Snowman Chords: "Build the G snowman" (tap two balls onto the staff above the given root) and
// "Spell the G snowman" (two letters on the pad). One answer per question reaches the engine: the
// two letters above the root (src/core/snowman.ts). The chord sounds AFTER the answer, never before.

import type { Synth } from '../audio/synth';
import { type StudentState, isDusty, level, recall } from '../core/engine';
import { coreMode } from '../core/modes';
import { type Clef, LETTERS, type Letter, midi, shiftLetter } from '../core/music';
import {
  LANES,
  SNOWMAN,
  SNOWMAN_MODE,
  STAFF_RANGE,
  type SnowLane,
  attemptWords,
  buildAnswer,
  letterWalk,
  rootNote,
  skipHint,
  snowGroups,
  snowItem,
  snowLabel,
  snowmanNotes,
  targetPositions,
  triad,
} from '../core/snowman';
import { renderStaffSequence } from '../render/staffSequence';
import { type StaffInput, createStaffInput } from '../render/staffInput';
import { clear, h } from './dom';
import { type AnswerInput, letterPad } from './letterPad';
import { defineMode, medalCounts } from './mode';
import { type PlayHost, PlayShell } from './playShell';
import './letterMath.css';
import './snowman.css';

/** Which clef a spelling question's reveal staff uses. */
const SPELL_CLEF: Clef = 'treble';
const clefOf = (lane: SnowLane): Clef => (lane === 'spell' ? SPELL_CLEF : lane);

interface SnowInput extends AnswerInput<string> {
  /** After the answer: the correct snowman on a staff, beside the kid's attempt. */
  showAnswer(itemId: string, correct: boolean): void;
}

function snowInput(onAnswer: (answer: string | null) => void, revealHost: HTMLElement): SnowInput {
  let item = SNOWMAN.items[0]!;
  let picked: Letter[] = [];
  let staff: StaffInput | null = null;
  let open = true;

  const slots = [0, 1].map((i) =>
    h('button', { class: 'snow-slot', type: 'button', 'aria-label': `Letter ${i + 2}, empty`, onClick: () => open && clearFrom(i) }, '?'),
  );
  const rootBall = h('span', { class: 'snow-root', 'aria-hidden': 'true' });
  const slotRow = h('div', { class: 'snow-slots', role: 'group', 'aria-label': 'Your letters' }, rootBall, ...slots);
  const pad = letterPad('Letter names', (l) => (l === null ? onAnswer(null) : choose(l)), () => 'A');
  const buildHost = h('div', { class: 'snow-build' });
  const idk = h('button', { class: 'place-idk', 'data-answer': '?', 'aria-label': "I don't know", onClick: () => open && onAnswer(null) }, '? I don’t know');
  const buildPane = h('div', { class: 'snow-pane snow-pane--build' }, buildHost, idk);
  const spellPane = h('div', { class: 'snow-pane snow-pane--spell' }, slotRow, pad.el);
  const el = h('div', { class: 'snow-input', 'data-testid': 'snow-input' }, spellPane, buildPane);

  const drawSlots = () => {
    slots.forEach((s, i) => {
      s.textContent = picked[i] ?? '?';
      s.classList.toggle('is-filled', !!picked[i]);
      s.setAttribute('aria-label', picked[i] ? `Letter ${i + 2}, ${picked[i]}. Tap to clear.` : `Letter ${i + 2}, empty`);
    });
  };
  function clearFrom(i: number) {
    picked = picked.slice(0, i);
    drawSlots();
  }
  function choose(l: Letter) {
    if (!open || picked.length >= 2) return;
    picked.push(l);
    drawSlots();
    if (picked.length === 2) onAnswer(picked.join(''));
  }

  return {
    el,
    ask(id) {
      item = snowItem(id);
      picked = [];
      drawSlots();
      revealHost.replaceChildren();
      const spell = item.lane === 'spell';
      spellPane.hidden = !spell;
      buildPane.hidden = spell;
      rootBall.textContent = item.root;
      clear(buildHost);
      staff = null;
      if (!spell) {
        const clef = item.lane as Clef;
        staff = createStaffInput({
          clef,
          lowPos: STAFF_RANGE[clef].low,
          highPos: STAFF_RANGE[clef].high,
          fixed: [rootNote(clef, item.root)],
          maxPlaced: 2,
          onAnswer: (pos) => onAnswer(buildAnswer(item, pos)),
        });
        buildHost.append(staff.el);
      }
    },
    setEnabled(enabled) {
      open = enabled;
      pad.setEnabled(enabled);
      slots.forEach((s) => (s.disabled = !enabled));
      idk.disabled = !enabled;
      staff?.setEnabled(enabled);
    },
    markRight() {
      if (!staff) return slotRow;
      const want = targetPositions(item.lane as Clef, item.root);
      for (const p of staff.placed) if (want.includes(p)) staff.mark(p, 'right');
      if (!want.every((p) => staff!.placed.includes(p))) staff.reveal(want, triad(item.root).split('').join(' '));
      return staff.el;
    },
    markWrong(_id, answer) {
      if (!staff) {
        slotRow.classList.add('is-wrong');
        picked = answer.replace('~', '').split('') as Letter[];
        drawSlots();
        return slotRow;
      }
      const want = targetPositions(item.lane as Clef, item.root);
      for (const p of staff.placed) if (!want.includes(p)) staff.mark(p, 'wrong');
      return staff.el;
    },
    fromKey(e) {
      if (e.key === '?' || e.key === '/') return { answer: null };
      if (item.lane !== 'spell') return undefined;
      if (e.key === 'Backspace') {
        clearFrom(Math.max(0, picked.length - 1));
        return 'handled';
      }
      const k = e.key.toUpperCase();
      if ((LETTERS as readonly string[]).includes(k)) {
        choose(k as Letter);
        return 'handled';
      }
      return undefined;
    },
    showAnswer(id, correct) {
      const it = snowItem(id);
      // The build staff already shows the notes; the spelling lane gets the snowman drawn on a staff.
      if (it.lane !== 'spell') return;
      const clef = clefOf(it.lane);
      const notes = snowmanNotes(clef, it.root);
      revealHost.replaceChildren(
        renderStaffSequence([notes], clef, {
          states: [correct ? 'right' : 'reveal'],
          labels: [triad(it.root).split('').join(' ')],
          maxWidth: 260,
        }),
      );
    },
    dispose() {
      staff?.setEnabled(false);
    },
  };
}

/** Reward timing: a short block chord, then the same notes broken (last one rings), about 1.8 s in all. */
export const BLOCK_S = 0.6;
export const BROKEN_GAP_S = 0.22;

export function snowmanPlay(host: PlayHost<string>, synth: Synth): PlayShell<string> {
  const promptEl = h('div', { class: 'snow-question', 'data-testid': 'snow-question' });
  const revealHost = h('div', { class: 'snow-reveal', 'data-testid': 'snow-reveal' });
  const face = h('span', { class: 'snow-face', 'aria-hidden': 'true' }, '☃');
  let input: SnowInput | null = null;
  let outcome: 'correct' | 'wrong' | 'idk' = 'correct';

  return new PlayShell<string>(host, {
    unit: 'snowmen',
    screenClass: 'snowman',
    cardClass: 'staff-card lm-card snow-card',
    promptEl,
    input: (onAnswer) => (input = snowInput(onAnswer, revealHost)),
    newBadge: '✨ New snowman! Know how to stack it? If not, tap ?',
    correctMs: 1400,
    mastered: (state) => {
      const c = medalCounts(state);
      return c.gold + c.silver;
    },
    renderPrompt: (id) => {
      const item = snowItem(id);
      clear(promptEl);
      promptEl.dataset.item = id;
      promptEl.dataset.lane = item.lane;
      promptEl.append(
        h(
          'p',
          { class: 'lm-prompt' },
          item.lane === 'spell' ? 'Spell the ' : 'Build the ',
          h('strong', { class: 'lm-letter' }, item.root),
          ' snowman',
          item.lane === 'spell' ? ':' : '.',
        ),
        revealHost,
      );
    },
    reveal: (id, o) => {
      outcome = o === 'correct' ? 'correct' : o === 'wrong' ? 'wrong' : 'idk';
      input?.showAnswer(id, o === 'correct');
      if (o === 'correct') promptEl.append(face);
    },
    // Sound only after the answer: block chord then broken (right), or the block chord once (wrong).
    play: (id, when) => {
      if (when !== 'answer') return;
      const item = snowItem(id);
      const midis = snowmanNotes(clefOf(item.lane), item.root).map(midi);
      synth.chord(midis, 0, BLOCK_S);
      if (outcome === 'correct') midis.forEach((m, i) => synth.note(440 * 2 ** ((m - 69) / 12), BLOCK_S + 0.1 + i * BROKEN_GAP_S, 0.9, 0.3));
    },
    feedback: ({ itemId, outcome: o, answer, isNew }) => {
      const item = snowItem(itemId);
      const r = item.root;
      const lead =
        o === 'wrong'
          ? `${isNew ? "Here's a new one! " : ''}${attemptWords(item, answer)} The ${r} snowman is ${triad(r).split('').join('-')}.`
          : `${isNew ? "Here's a new one! " : 'Thanks for being honest! '}The ${r} snowman is ${triad(r).split('').join('-')}.`;
      const walk = [0, 1, 2, 3, 4].map((n) => ({ letter: shiftLetter(r, n), skipped: n % 2 === 1 }));
      return h(
        'div',
        { class: `hint hint--${o}` },
        h('p', { class: 'hint__lead' }, lead),
        h(
          'ol',
          { class: 'lm-walk', 'aria-label': `Letter walk: ${letterWalk(r)}` },
          ...walk.map((s, i) => h('li', { class: `lm-step${i === 0 ? ' lm-step--start' : ''}${s.skipped ? ' lm-step--skipped' : ''}` }, s.letter)),
        ),
        h('p', {}, '🧭 ', skipHint(r)),
        item.lane !== 'spell' && h('p', {}, '⛄ A snowman sits on three lines in a row, or three spaces in a row.'),
      );
    },
  });
}

const TITLES: Record<SnowLane, string> = { spell: 'Spell it', treble: 'Build: treble', bass: 'Build: bass' };

/** The Snowman progress map: a row of roots for each lane. */
export function renderSnowMap(state: StudentState, now: number, opts: { lanes?: readonly string[] } = {}): HTMLElement {
  const lanes = LANES.filter((l) => l === 'spell' || !opts.lanes || opts.lanes.includes(l));
  return h(
    'div',
    { class: 'lm-map', 'data-testid': 'snow-map' },
    ...lanes.map((lane) =>
      h(
        'div',
        { class: 'lm-row' },
        h('span', { class: 'lm-row__title' }, TITLES[lane]),
        h(
          'span',
          { class: 'lm-row__cells' },
          ...SNOWMAN.groups[lane]!.map((item) => {
            const it = state.items[item.id]!;
            const lvl = level(it);
            const dusty = isDusty(it, now);
            const text = lvl === 'locked' ? 'Coming soon' : `${item.root} snowman, ${TITLES[lane].toLowerCase()}: ${lvl}${dusty ? ' (needs a polish)' : ''}`;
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
              lvl === 'locked' ? '' : item.root,
            );
          }),
        ),
      ),
    ),
  );
}

export const snowmanMode = defineMode<string>({
  id: 'snow',
  title: 'Snowman Chords',
  icon: 'note',
  blurb: 'Build a snowman chord',
  group: 'alphabet',
  core: coreMode('snow'),
  session: SNOWMAN_MODE,
  lanes: 'clefs',
  words: {
    item: 'snowman',
    medal: 'snowman',
    encourage: 'Every practice makes your chords stronger. Squares turn silver when you know them well, and gold when you still know them on another day!',
  },
  createPlay: (host, env) => snowmanPlay(host, env.synth),
  groups: (clefs) => snowGroups(clefs),
  renderMap: renderSnowMap,
  itemLabel: snowLabel,
});
