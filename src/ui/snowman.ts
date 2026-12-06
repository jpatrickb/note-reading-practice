// Snowman Chords: "Build the G snowman" (tap two balls onto the staff above the given root) and
// "Spell the G snowman" (two letters on the pad). One answer per question reaches the engine: the
// two letters above the root (src/core/snowman.ts). The chord sounds AFTER the answer, never before.

import type { Synth } from '../audio/synth';
import { type StudentState, isDusty, level, recall } from '../core/engine';
import { coreMode } from '../core/modes';
import { type Clef, LETTERS, type Letter, midi, parseAnswerName, shiftLetter } from '../core/music';
import { parseAnswerToken, pitchClassOf } from '../core/accidentals';
import {
  HEAR_LENGTH,
  LANES,
  QUALITY_LANES,
  SNOWMAN,
  SNOWMAN_MODE,
  STAFF_RANGE,
  type SnowItem,
  type Quality,
  type SnowLane,
  answerMidis,
  attemptWords,
  buildAnswer,
  chordMidis,
  chordNotes,
  chordWords,
  qualityKeyName,
  splitPairNames,
  hearRoots,
  letterWalk,
  patternQualities,
  QUALITY_WORD_FULL,
  prettyName,
  rootNameOf,
  rootNote,
  skipHint,
  snowGroups,
  snowItem,
  snowLabel,
  snowmanNotes,
  splitNames,
  targetPositions,
  triad,
  upperNames,
} from '../core/snowman';
import { accidentalPad } from './accidentalInput';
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
const clefOf = (lane: SnowLane): Clef => (lane === 'treble' || lane === 'bass' ? lane : SPELL_CLEF);

interface SnowInput extends AnswerInput<string> {
  /** After the answer: the correct snowman on a staff, beside the kid's attempt. */
  showAnswer(itemId: string, correct: boolean): void;
  /** Hear lane: play all three chords (the question's roots). */
  playAll(): void;
  /** The roots of the hear question being asked. */
  roots(): readonly Letter[];
  /** The quality lane's entered answer ("F#A"), once both notes are in. */
  entered(): string | null;
}

const QUALITY_WORD = { M: 'Major', m: 'Minor' } as const;

function snowInput(onAnswer: (answer: string | null) => void, revealHost: HTMLElement, synth: Synth, skipListening: () => void): SnowInput {
  let item = SNOWMAN.items[0]!;
  /** The letters (spell lane) or exact names ("F#") the kid has entered so far. */
  let picked: string[] = [];
  let staff: StaffInput | null = null;
  let open = true;
  let roots: Letter[] = [];
  let hearPicks: ('M' | 'm')[] = [];
  let answered = false;

  const slots = [0, 1].map((i) =>
    h('button', { class: 'snow-slot', type: 'button', 'aria-label': `Note ${i + 2}, empty`, onClick: () => open && clearFrom(i) }, '?'),
  );
  const rootBall = h('span', { class: 'snow-root', 'aria-hidden': 'true' });
  const slotRow = h('div', { class: 'snow-slots', role: 'group', 'aria-label': 'Your letters' }, rootBall, ...slots);
  const pad = letterPad('Letter names', (l) => (l === null ? onAnswer(null) : choose(l)), () => 'A');
  // Quality lane: the same pad with sharp/flat modifiers (exact spelling, #10); each tap is one note name.
  const qpad = accidentalPad({
    label: 'Note names',
    onAnswer: (token) => {
      if (token === null) return onAnswer(null);
      const name = parseAnswerToken(token)?.name;
      if (name) choose(name);
    },
    target: () => 'C',
  });
  const buildHost = h('div', { class: 'snow-build' });
  const idk = h('button', { class: 'place-idk', 'data-answer': '?', 'aria-label': "I don't know", onClick: () => open && onAnswer(null) }, '? I don’t know');
  const buildPane = h('div', { class: 'snow-pane snow-pane--build' }, buildHost, idk);
  const spellPane = h('div', { class: 'snow-pane snow-pane--spell' }, slotRow, pad.el);

  // Hear lane: three chord cards (tap to hear it again), then Major / Minor once per chord.
  const cards = Array.from({ length: HEAR_LENGTH }, (_, i) =>
    h(
      'button',
      { class: 'snow-chord', type: 'button', 'data-chord': String(i), onClick: () => playOne(i) },
      h('span', { class: 'snow-chord__root' }),
      h('span', { class: 'snow-chord__say' }),
      h('span', { class: 'snow-chord__note' }),
    ),
  );
  const heard = h('div', { class: 'snow-chords', role: 'group', 'aria-label': 'The three chords. Tap one to hear it again.' }, ...cards);
  const choiceButtons = (['M', 'm'] as const).map((q) =>
    h('button', { class: 'pad__key snow-quality', type: 'button', 'data-answer': q, 'data-testid': `hear-${q === 'M' ? 'major' : 'minor'}`, onClick: () => hearPick(q) }, QUALITY_WORD[q]),
  );
  const undo = h('button', { class: 'pad__key snow-undo', type: 'button', 'aria-label': 'Undo the last choice', onClick: () => open && hearUndo() }, '↶');
  const hearIdk = h('button', { class: 'pad__key pad__idk', type: 'button', 'data-answer': '?', 'aria-label': "I don't know", onClick: () => open && onAnswer(null) }, '?');
  const replay = h('button', { class: 'snow-replay', type: 'button', onClick: () => playAll() }, '🔊 Play all again');
  // Sound off: a hear question cannot be answered (no blind guessing) and can always be left, with no score.
  const noSound = h('div', { class: 'snow-nosound', 'data-testid': 'snow-nosound', role: 'status', hidden: true },
    h('p', {}, NEEDS_SOUND),
    h('button', { class: 'secondary', type: 'button', 'data-testid': 'snow-skip-ear', onClick: () => skipListening() }, 'Skip listening for now'),
  );
  const hearPane = h('div', { class: 'snow-pane snow-pane--hear' }, noSound, heard, replay, h('div', { class: 'pad snow-hear-pad', role: 'group', 'aria-label': 'Major or minor' }, ...choiceButtons, undo, hearIdk));
  // Chord pairs: both chords stay on screen, four slots filled in order; tap a filled slot to clear just that note.
  let pairNames: string[] = ['', '', '', ''];
  const pairSlots = [0, 1, 2, 3].map((i) =>
    h('button', { class: 'snow-slot', type: 'button', 'data-slot': String(i), onClick: () => open && pairClear(i) }, '?'),
  );
  const pairBlocks = [0, 1].map((c) =>
    h('div', { class: 'snow-pairchord', role: 'group' }, h('span', { class: 'snow-pairchord__name' }), h('span', { class: 'snow-root', 'aria-hidden': 'true' }), pairSlots[c * 2]!, pairSlots[c * 2 + 1]!),
  );
  const pairRows = h('div', { class: 'snow-pair', role: 'group', 'aria-label': 'Your two chords' }, ...pairBlocks);
  const pairPane = h('div', { class: 'snow-pane snow-pane--pair' }, pairRows);
  // Only the pad in use is in the page (a hidden duplicate would still match a `.pad [data-answer]` lookup).
  const el = h('div', { class: 'snow-input', 'data-testid': 'snow-input' }, spellPane, buildPane);

  const typed = () => item.lane === 'quality';
  const spoken = (name: string) => name.replace('#', ' sharp').replace(/(?<=[A-G])b/, ' flat');
  const drawSlots = () => {
    slots.forEach((s, i) => {
      const name = picked[i];
      s.textContent = name ? (typed() ? prettyName(name) : name) : '?';
      s.classList.toggle('is-filled', !!name);
      s.setAttribute('aria-label', name ? `Note ${i + 2}, ${typed() ? spoken(name) : name}. Tap to clear.` : `Note ${i + 2}, empty`);
    });
  };
  function clearFrom(i: number) {
    picked = picked.slice(0, i);
    drawSlots();
  }
  function drawPair() {
    const first = pairNames.indexOf('');
    pairSlots.forEach((s, i) => {
      const name = pairNames[i];
      s.textContent = name ? prettyName(name) : '?';
      s.classList.toggle('is-filled', !!name);
      s.classList.toggle('is-current', i === first);
      s.setAttribute('aria-label', name ? `Note ${(i % 2) + 2} of chord ${Math.floor(i / 2) + 1}, ${spoken(name)}. Tap to clear.` : `Note ${(i % 2) + 2} of chord ${Math.floor(i / 2) + 1}, empty`);
    });
    item.chords?.forEach((k, c) => {
      pairBlocks[c]!.querySelector('.snow-pairchord__name')!.textContent = chordWords(k);
      pairBlocks[c]!.querySelector('.snow-root')!.textContent = prettyName(qualityKeyName(k));
      pairBlocks[c]!.setAttribute('aria-label', chordWords(k));
    });
  }
  function pairClear(i: number) {
    pairNames[i] = '';
    drawPair();
  }
  function pairChoose(name: string) {
    const i = pairNames.indexOf('');
    if (!open || i < 0) return;
    pairNames[i] = name;
    drawPair();
    if (!pairNames.includes('')) onAnswer(pairNames.join(''));
  }
  function choose(l: string) {
    if (item.lane === 'pair') return pairChoose(l);
    if (!open || picked.length >= 2) return;
    picked.push(l);
    drawSlots();
    if (picked.length === 2) onAnswer(picked.join(''));
  }

  const hearQualities = () => patternQualities(item.pattern ?? 'MMMM');
  function playOne(i: number, when = 0) {
    if (roots[i]) synth.chord(chordMidis(roots[i]!, hearQualities()[i]!), when, 1.1);
  }
  function playAll() {
    synth.stopAll();
    roots.forEach((_, i) => playOne(i, i * 1.4));
  }
  function drawHear() {
    cards.forEach((c, i) => {
      const r = roots[i];
      const pick = hearPicks[i];
      c.querySelector('.snow-chord__root')!.textContent = r ?? '';
      c.querySelector('.snow-chord__say')!.textContent = pick ? QUALITY_WORD[pick] : '';
      c.classList.toggle('is-current', !answered && i === hearPicks.length);
      c.setAttribute('aria-label', `Chord ${i + 1}, root ${r}${pick ? `, you said ${QUALITY_WORD[pick]}` : ''}. Tap to hear it.`);
    });
    undo.toggleAttribute('disabled', !open || hearPicks.length === 0);
  }
  /** The hear pad answers only while a hear question is open AND sound is on. */
  function applySound() {
    const hearing = item.lane === 'hear';
    const off = hearing && open && synth.muted;
    noSound.hidden = !off;
    if (hearing) {
      choiceButtons.forEach((b) => (b.disabled = !open || synth.muted));
      hearIdk.disabled = !open || synth.muted;
      undo.toggleAttribute('disabled', !open || synth.muted || hearPicks.length === 0);
    }
    sawMuted = off;
  }
  let sawMuted = false;
  // Turning the sound on (the top bar's button, anywhere on the page) wakes the question that was waiting.
  const onDocClick = () => {
    const was = sawMuted;
    applySound();
    if (was && !synth.muted && open && item.lane === 'hear') playAll();
  };
  document.addEventListener('click', onDocClick);
  function hearPick(q: 'M' | 'm') {
    if (!open || synth.muted || hearPicks.length >= HEAR_LENGTH) return;
    hearPicks.push(q);
    drawHear();
    if (hearPicks.length === HEAR_LENGTH) onAnswer(hearPicks.join(''));
  }
  function hearUndo() {
    hearPicks.pop();
    drawHear();
  }

  return {
    el,
    ask(id) {
      item = snowItem(id);
      picked = [];
      hearPicks = [];
      answered = false;
      slotRow.classList.remove('is-wrong');
      pairRows.classList.remove('is-wrong');
      drawSlots();
      revealHost.replaceChildren();
      const lane = item.lane;
      pairNames = ['', '', '', ''];
      spellPane.hidden = lane !== 'spell' && lane !== 'quality';
      spellPane.replaceChildren(slotRow, lane === 'quality' ? qpad.el : pad.el);
      if (lane === 'pair') {
        pairPane.replaceChildren(pairRows, qpad.el);
        el.append(pairPane);
        drawPair();
      } else pairPane.remove();
      qpad.ask?.(id);
      buildPane.hidden = lane !== 'treble' && lane !== 'bass';
      if (lane === 'hear') el.append(hearPane);
      else hearPane.remove();
      rootBall.textContent = item.lane === 'quality' ? prettyName(rootNameOf(item)) : item.root;
      slotRow.setAttribute('aria-label', lane === 'quality' ? 'Your notes' : 'Your letters');
      clear(buildHost);
      staff = null;
      if (lane === 'hear') {
        roots = hearRoots();
        cards.forEach((c) => {
          c.classList.remove('is-right', 'is-wrong');
          c.querySelector('.snow-chord__note')!.textContent = '';
        });
        drawHear();
      }
      applySound();
      if (lane === 'treble' || lane === 'bass') {
        const clef: Clef = lane;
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
      qpad.setEnabled(enabled);
      slots.forEach((s) => (s.disabled = !enabled));
      pairSlots.forEach((s) => (s.disabled = !enabled));
      idk.disabled = !enabled;
      for (const b of [...choiceButtons, hearIdk]) b.disabled = !enabled;
      undo.disabled = !enabled || hearPicks.length === 0;
      staff?.setEnabled(enabled);
    },
    markRight() {
      if (item.lane === 'hear') {
        answered = true;
        // The shell marks the right answer after a wrong one too: only the chords the kid got right (or all, for "?").
        const truth = patternQualities(item.pattern!).map((q) => (q === 'major' ? 'M' : 'm'));
        cards.forEach((c, i) => c.classList.toggle('is-right', hearPicks.length < HEAR_LENGTH || hearPicks[i] === truth[i]));
        return heard;
      }
      if (item.lane === 'pair') return pairRows;
      if (!staff) return slotRow;
      const want = targetPositions(item.lane as Clef, item.root);
      for (const p of staff.placed) if (want.includes(p)) staff.mark(p, 'right');
      if (!want.every((p) => staff!.placed.includes(p))) staff.reveal(want, triad(item.root).split('').join(' '));
      return staff.el;
    },
    markWrong(_id, answer) {
      if (item.lane === 'hear') {
        answered = true;
        const right = patternQualities(item.pattern!).map((q) => (q === 'major' ? 'M' : 'm'));
        cards.forEach((c, i) => c.classList.add(answer[i] === right[i] ? 'is-right' : 'is-wrong'));
        return heard;
      }
      if (item.lane === 'pair') {
        pairRows.classList.add('is-wrong');
        pairNames = splitPairNames(answer) ?? pairNames;
        drawPair();
        return pairRows;
      }
      if (!staff) {
        slotRow.classList.add('is-wrong');
        picked = item.lane === 'quality' ? (splitNames(answer) ?? []) : answer.replace('~', '').split('');
        drawSlots();
        return slotRow;
      }
      const want = targetPositions(item.lane as Clef, item.root);
      for (const p of staff.placed) if (!want.includes(p)) staff.mark(p, 'wrong');
      return staff.el;
    },
    fromKey(e) {
      if (e.key === '?' || e.key === '/') return { answer: null };
      if (item.lane === 'hear') {
        if (e.key === '1') return hearPick('M'), 'handled';
        if (e.key === '2') return hearPick('m'), 'handled';
        if (e.key === 'Backspace') return hearUndo(), 'handled';
        return undefined;
      }
      if (item.lane === 'quality' || item.lane === 'pair') {
        const r = qpad.fromKey(e);
        if (r !== undefined) {
          if (r === 'handled') return r;
          const name = r.answer === null ? null : parseAnswerToken(r.answer)?.name;
          if (name) choose(name);
          return name === null ? { answer: null } : 'handled';
        }
        if (e.key === 'Backspace') {
          if (item.lane === 'pair') {
            const last = pairNames.map((n) => !!n).lastIndexOf(true);
            if (last >= 0) pairClear(last);
          } else clearFrom(Math.max(0, picked.length - 1));
          return 'handled';
        }
        return undefined;
      }
      if (item.lane !== 'spell') return undefined;
      if (e.key === 'Backspace') {
        clearFrom(Math.max(0, picked.length - 1));
        return 'handled';
      }
      const k = e.key.toUpperCase();
      if ((LETTERS as readonly string[]).includes(k)) {
        choose(k);
        return 'handled';
      }
      return undefined;
    },
    showAnswer(id, correct) {
      const it = snowItem(id);
      if (it.lane === 'hear') {
        const qs = patternQualities(it.pattern!);
        cards.forEach((c, i) => {
          // The big word stays what the kid said (with its mark); the small line is what the chord really was.
          c.querySelector('.snow-chord__note')!.textContent = `${roots[i]} ${qs[i]}`;
          if (hearPicks.length < HEAR_LENGTH) c.querySelector('.snow-chord__say')!.textContent = QUALITY_WORD[qs[i] === 'major' ? 'M' : 'm'];
        });
        return;
      }
      if (it.lane === 'pair') {
        revealHost.replaceChildren(
          renderStaffSequence(it.chords!.map((k) => chordNotes(qualityKeyName(k), k.quality)), SPELL_CLEF, {
            states: it.chords!.map(() => (correct ? 'right' : 'reveal')),
            labels: it.chords!.map((k) => [qualityKeyName(k), ...upperNames(qualityKeyName(k), k.quality)].map(prettyName).join(' ')),
            maxWidth: 300,
          }),
        );
        return;
      }
      if (it.lane === 'quality') {
        revealHost.replaceChildren(
          renderStaffSequence([chordNotes(rootNameOf(it), it.quality!)], SPELL_CLEF, {
            states: [correct ? 'right' : 'reveal'],
            labels: [[rootNameOf(it), ...upperNames(rootNameOf(it), it.quality!)].map(prettyName).join(' ')],
            maxWidth: 260,
          }),
        );
        return;
      }
      // The build staff already shows the notes; the spelling lane gets the snowman drawn on a staff.
      if (it.lane !== 'spell') return;
      const clef = clefOf(it.lane);
      revealHost.replaceChildren(
        renderStaffSequence([snowmanNotes(clef, it.root)], clef, {
          states: [correct ? 'right' : 'reveal'],
          labels: [triad(it.root).split('').join(' ')],
          maxWidth: 260,
        }),
      );
    },
    playAll,
    roots: () => roots,
    entered: () => (item.lane === 'pair' ? (pairNames.includes('') ? null : pairNames.join('')) : picked.length === 2 && item.lane === 'quality' ? picked.join('') : null),
    dispose() {
      document.removeEventListener('click', onDocClick);
      staff?.setEnabled(false);
    },
  };
}

/** What a kid reads when a hear question meets sound that is off. */
export const NEEDS_SOUND = 'This question needs sound. Tap the speaker button at the top to turn it on, or skip listening for now.';

/** Reward timing: a short block chord, then the same notes broken (last one rings), about 1.8 s in all. */
export const BLOCK_S = 0.6;
export const BROKEN_GAP_S = 0.22;

export function snowmanPlay(host: PlayHost<string>, synth: Synth): PlayShell<string> {
  const promptEl = h('div', { class: 'snow-question', 'data-testid': 'snow-question' });
  const revealHost = h('div', { class: 'snow-reveal', 'data-testid': 'snow-reveal' });
  const face = h('span', { class: 'snow-face', 'aria-hidden': 'true' }, '☃');
  let input: SnowInput | null = null;
  let shell: PlayShell<string> | null = null;
  let outcome: 'correct' | 'wrong' | 'idk' = 'correct';

  /** A block chord, then (when right) the same notes broken, one after another. */
  const playChord = (midis: readonly number[], at: number, broken: boolean) => {
    synth.chord(midis, at, BLOCK_S);
    if (broken) midis.forEach((m, i) => synth.note(440 * 2 ** ((m - 69) / 12), at + BLOCK_S + 0.1 + i * BROKEN_GAP_S, 0.9, 0.3));
  };

  shell = new PlayShell<string>(host, {
    unit: 'snowmen',
    earGroups: ['hear'],
    screenClass: 'snowman',
    cardClass: 'staff-card lm-card snow-card',
    promptEl,
    input: (onAnswer) => (input = snowInput(onAnswer, revealHost, synth, () => shell?.skipEar())),
    newBadge: '✨ New one! Know it? If not, tap ?',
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
      const line =
        item.lane === 'hear'
          ? h('p', { class: 'lm-prompt' }, 'Listen: is each chord major or minor?')
          : item.lane === 'pair'
            ? h('p', { class: 'lm-prompt' }, 'Make ', h('strong', { class: 'lm-letter' }, chordWords(item.chords![0]!)), ' and ', h('strong', { class: 'lm-letter' }, chordWords(item.chords![1]!)), ':')
            : item.lane === 'quality'
            ? h('p', { class: 'lm-prompt' }, 'Make ', h('strong', { class: 'lm-letter' }, prettyName(rootNameOf(item))), ` ${QUALITY_WORD_FULL[item.quality!]}:`)
            : h('p', { class: 'lm-prompt' }, item.lane === 'spell' ? 'Spell the ' : 'Build the ', h('strong', { class: 'lm-letter' }, item.root), ' snowman', item.lane === 'spell' ? ':' : '.');
      promptEl.append(line, revealHost);
    },
    reveal: (id, o) => {
      outcome = o === 'correct' ? 'correct' : o === 'wrong' ? 'wrong' : 'idk';
      input?.showAnswer(id, o === 'correct');
      if (o === 'correct') promptEl.append(face);
    },
    // Building and spelling: sound only after the answer (block chord then broken when right; the kid's chord, then the
    // right one, when wrong). Hearing is the one place sound comes first: the three chords play when the question opens.
    play: (id, when) => {
      const item = snowItem(id);
      if (item.lane === 'hear') {
        if (when === 'ask') input?.playAll();
        return;
      }
      if (when !== 'answer') return;
      if (item.lane === 'pair') {
        // The chords in turn: the first, then the second (block chords; a right answer rings them out).
        item.chords!.forEach((k, c) => synth.chord(chordMidis(qualityKeyName(k), k.quality), c * (BLOCK_S + 0.15), BLOCK_S));
        return;
      }
      if (item.lane === 'quality') {
        const right = chordMidis(rootNameOf(item), item.quality!);
        const kids = outcome === 'wrong' && input?.entered() ? answerMidis(rootNameOf(item), input.entered()!) : null;
        if (kids) synth.chord(kids, 0, BLOCK_S);
        playChord(right, kids ? BLOCK_S + 0.2 : 0, outcome === 'correct');
        return;
      }
      playChord(snowmanNotes(clefOf(item.lane), item.root).map(midi), 0, outcome === 'correct');
    },
    feedback: ({ itemId, outcome: o, answer, isNew }) => {
      const item = snowItem(itemId);
      if (item.lane === 'quality') return qualityFeedback(item, o, answer, isNew);
      if (item.lane === 'pair') return pairFeedback(item, o, answer, isNew);
      if (item.lane === 'hear') return hearFeedback(item, o, answer, isNew);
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
  return shell;
}

const TITLES: Record<SnowLane, string> = { spell: 'Spell it', treble: 'Build: treble', bass: 'Build: bass', quality: 'Major and minor: spell it', hear: 'Major and minor: hear it', pair: 'Chord pairs' };

/** Two names for the same key (F♯ and G♭)? */
function sameKey(a: string, b: string): boolean {
  const pa = parseAnswerName(a);
  const pb = parseAnswerName(b);
  return !!pa && !!pb && pitchClassOf(pa) === pitchClassOf(pb);
}

const MIDDLE_HINTS: Record<Quality, string> = {
  major: "Major and minor share the bottom and top notes; only the middle note moves. Minor's middle is one key lower.",
  minor: "Major and minor share the bottom and top notes; only the middle note moves. Minor's middle is one key lower.",
  dim: 'Diminished is minor with the top note one key lower too.',
  aug: 'Augmented is major with the top note one key higher.',
};
const spaced = (names: readonly string[]) => names.map(prettyName).join('-');

/** "Make D major": what the kid spelled, the right spelling, and the one rule that separates major from minor. */
function qualityFeedback(item: SnowItem, o: 'wrong' | 'idk', answer: string | null, isNew: boolean): HTMLElement {
  const { quality } = item;
  const root = rootNameOf(item);
  const right = upperNames(root, quality!);
  const rightWords = `${prettyName(root)} ${QUALITY_WORD_FULL[quality!]} is ${spaced([root, ...right])}.`;
  const names = answer === null ? null : splitNames(answer);
  let lead: string;
  if (o === 'idk' || !names) lead = `${isNew ? "Here's a new one! " : 'Thanks for being honest! '}${rightWords}`;
  else {
    const enharmonic = names.some((n, i) => n !== right[i] && sameKey(n, right[i]!));
    const said = spaced([root, ...names]);
    lead = enharmonic
      ? `${isNew ? "Here's a new one! " : ''}You spelled ${said}. Those keys sound right, but the names must follow the letters ${root[0]}-${right[0]![0]}-${right[1]![0]}. ${rightWords}`
      : `${isNew ? "Here's a new one! " : ''}You spelled ${said}. ${rightWords}`;
  }
  return h('div', { class: `hint hint--${o}` }, h('p', { class: 'hint__lead' }, lead), h('p', {}, '🧭 ', MIDDLE_HINTS[quality!]));
}
/** Chord pairs: which chord was right, the spelling of the other(s), and the one rule for each quality that was wrong. */
function pairFeedback(item: SnowItem, o: 'wrong' | 'idk', answer: string | null, isNew: boolean): HTMLElement {
  const chords = item.chords!;
  const names = answer === null ? null : splitPairNames(answer);
  const spelled = chords.map((k) => spaced([qualityKeyName(k), ...upperNames(qualityKeyName(k), k.quality)]));
  const wrongOnes = chords.filter((k, c) => !names || names[c * 2] !== upperNames(qualityKeyName(k), k.quality)[0] || names[c * 2 + 1] !== upperNames(qualityKeyName(k), k.quality)[1]);
  const rightOnes = chords.filter((k) => !wrongOnes.includes(k));
  const intro = isNew ? "Here's a new one! " : o === 'idk' ? 'Thanks for being honest! ' : '';
  const missed = wrongOnes.map((k) => `${chordWords(k)} is ${spelled[chords.indexOf(k)]}`).join('. ');
  const lead =
    o === 'wrong' && rightOnes.length > 0
      ? `${intro}${rightOnes.map(chordWords).join(' and ')} ${rightOnes.length > 1 ? 'were' : 'was'} right! ${missed}.`
      : `${intro}${missed}.`;
  const hints = [...new Set(wrongOnes.map((k) => MIDDLE_HINTS[k.quality]))];
  return h('div', { class: `hint hint--${o}` }, h('p', { class: 'hint__lead' }, lead), ...hints.map((t) => h('p', {}, '🧭 ', t)));
}
/** Hear it: which chords were which, and what to listen for. */
function hearFeedback(item: SnowItem, o: 'wrong' | 'idk', answer: string | null, isNew: boolean): HTMLElement {
  const qs = patternQualities(item.pattern!);
  const said = answer === null ? null : [...answer].map((c) => (c === 'M' ? 'major' : 'minor'));
  const wrongCount = said ? said.filter((q, i) => q !== qs[i]).length : 0;
  const lead =
    o === 'wrong'
      ? `${isNew ? "Here's a new one! " : ''}${wrongCount === 1 ? 'One chord was different.' : `${wrongCount} chords were different.`} They were ${qs.join(', ')}.`
      : `${isNew ? "Here's a new one! " : 'Thanks for being honest! '}They were ${qs.join(', ')}.`;
  return h(
    'div',
    { class: `hint hint--${o}` },
    h('p', { class: 'hint__lead' }, lead),
    h('p', {}, '🧭 Tap a chord to hear it again. Listen to the middle note: minor is one key lower, so it sounds darker.'),
  );
}

/** What a map cell says: the root ("D"), "Dm" for minor, or the pattern's number in the hear lane (its chords stay unlisted). */
const QUALITY_MARK: Record<Quality, string> = { major: '', minor: 'm', dim: '°', aug: '+' };
const cellMark = (item: SnowItem, n: number): string => (item.pattern || item.chords ? String(n + 1) : item.quality ? `${prettyName(rootNameOf(item))}${QUALITY_MARK[item.quality]}` : item.root);
const cellName = (item: SnowItem, n: number): string =>
  item.chords ? `Chord pair ${n + 1}: ${chordWords(item.chords[0]!)} and ${chordWords(item.chords[1]!)}` : item.pattern ? `Chord set ${n + 1}` : item.quality ? `${prettyName(rootNameOf(item))} ${QUALITY_WORD_FULL[item.quality]}` : `${item.root} snowman`;

/** The Snowman progress map: a row of roots for each lane. */
export function renderSnowMap(state: StudentState, now: number, opts: { lanes?: readonly string[] } = {}): HTMLElement {
  // The major/minor rows show once practiced (or asked for): they are not part of a kid's clef choice.
  const played = (l: SnowLane) => SNOWMAN.groups[l]!.some((i) => (state.items[i.id]?.n ?? 0) > 0);
  const lanes = LANES.filter((l) => (QUALITY_LANES.includes(l) ? (opts.lanes ? opts.lanes.includes(l) : played(l)) : l === 'spell' || !opts.lanes || opts.lanes.includes(l)));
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
          ...SNOWMAN.groups[lane]!.map((item, n) => {
            const it = state.items[item.id]!;
            const lvl = level(it);
            const dusty = isDusty(it, now);
            const text = lvl === 'locked' ? 'Coming soon' : `${cellName(item, n)}, ${TITLES[lane].toLowerCase()}: ${lvl}${dusty ? ' (needs a polish)' : ''}`;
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
              lvl === 'locked' ? '' : cellMark(item, n),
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
  groups: (clefs, profile) => snowGroups(clefs, profile?.snow),
  earGroups: ['hear'],
  renderMap: renderSnowMap,
  itemLabel: snowLabel,
});
