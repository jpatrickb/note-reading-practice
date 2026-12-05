// The shared play screen. A mode (Name It, Letter Math, ...) supplies its prompt, its input and its
// hints; the shell owns everything else: top bar, banner, feedback area, the answer flow, timers.
//
// Learning guardrails live here, once (see docs/decisions.md D11, D15, D30, D35):
//  - correct answers auto-advance (700 ms Name It, 1000 ms Letter Math; 1600 ms on a new silver/gold);
//  - wrong answers and "?" explain and wait for "Got it →" (Enter/Space also work);
//  - a wrong answer may be followed by a mini-lesson, also dismissed by the student;
//  - wrong reactions are smaller than correct ones (see world/playChrome.ts).

import type { MasteryEvent, Outcome, StudentState } from '../core/engine';
import { LESSONS, type LessonId } from '../core/diagnose';
import { type PlacementRun, nextPlacementItem, submitPlacement } from '../core/placement';
import { type Session, isFinished, nextQuestion, submit } from '../core/session';
import { clear, h } from './dom';
import type { AnswerInput } from './letterPad';
import { icon } from './world/icons';
import { type Medal, PlayChrome, praise } from './world/playChrome';

/** What a mode plugs into the shell. */
export interface PlayMode<A extends string = string> {
  /** Trophy label, e.g. "keys" or "skills". */
  unit: string;
  /** Extra class on the screen (`screen play <screenClass>`). */
  screenClass?: string;
  /** Class on the prompt card. */
  cardClass: string;
  /** Where the prompt is drawn (a staff, a sentence...). Placed in the card under the banner. */
  promptEl: HTMLElement;
  /** Build the answer input; call `onAnswer` when the student answers (null is "I don't know"). */
  input(onAnswer: (answer: A | null) => void): AnswerInput<A>;
  /** Banner for a never-seen item. */
  newBadge: string;
  /** Silver + gold items in this mode before the session (the trophy count). */
  mastered(state: StudentState): number;
  /** Draw the question into `promptEl`. */
  renderPrompt(itemId: string): void;
  /** Redraw the prompt once answered (e.g. label the note). Optional. */
  reveal?(itemId: string, outcome: Outcome, target: string): void;
  /** Play sound for the item: when the question appears and/or after the answer. Optional. */
  play?(itemId: string, when: 'ask' | 'answer'): void;
  /** The explanation after a wrong or "?" answer. The shell adds the "Got it →" button to it. */
  feedback(f: { itemId: string; outcome: 'wrong' | 'idk'; answer: A | null; target: string; isNew: boolean }): HTMLElement;
  /** How the right answer is written on screen (the trophy's flying key): default as it is, Name It shows F♯ for F#. */
  answerLabel?(answer: string): string;
  /** Show the answer letter next to the check after a correct answer. */
  praiseTarget?: boolean;
  /** The by-ear lanes of this mode: dropped from the rest of the session when sound is off (see `skipEar`). */
  earGroups?: readonly string[];
  /** Auto-advance delay after a correct answer, in ms. Silver/gold always take 1600. */
  correctMs: number;
}

export interface PlayHost<A extends string = string> {
  session: Session<A>;
  state: StudentState;
  now(): number;
  save(): void;
  /** True once this session cannot go on (its progress was replaced in another window): it ends at the next safe point, between questions. */
  interrupted?(): boolean;
  announce(events: MasteryEvent[]): void;
  muteButton(): HTMLElement;
  quit(): void;
  finish(): void;
  /** Silence anything still sounding (synth.stopAll) when the screen closes. */
  stopSound(): void;
  /**
   * Milliseconds until all sound started so far has finished (synth.pendingMs); 0 when muted or silent.
   * The shell waits for it before showing the next question (decision: feedback audio never overlaps it).
   */
  audioPendingMs?(): number;
  /** Fade out everything still sounding over `ms` (a skip-ahead). Falls back to stopSound. */
  fadeSound?(ms: number): void;
  /** The answer is in: fade what the question itself started, so only feedback sound paces the advance. */
  fadeAskSound?(ms: number): void;
  /** Is the sound off right now? (A by-ear question cannot be answered then.) */
  isMuted?(): boolean;
  /**
   * A placement round instead of a normal session: the shell asks the round's questions and records
   * them as evidence only (no medals, no sounds, no feedback screens), then calls `done`.
   */
  placement?: { run: PlacementRun; done(): void };
}

/** How long the neutral "thanks" stays up between placement questions. */
export const PLACEMENT_ACK_MS = 450;

export const MEDAL_MS = 1600;
/** Quiet beat after the feedback sound ends, before the next question appears. */
export const AUDIO_TAIL_MS = 150;
/** Skip-ahead after a right answer: input is ignored this long after the answer (the answering tap), 500 ms with a medal. */
export const SKIP_GUARD_MS = 250;
export const SKIP_GUARD_MEDAL_MS = 500;
/** After a skip the next question ignores input this long, so a double tap cannot answer it. */
export const SKIP_SETTLE_MS = 300;
/** Fade of the feedback sound on a skip. */
export const SKIP_FADE_MS = 80;
/** A press longer than this, or one that moves, is a hold or swipe: never a skip. */
const TAP_MAX_MS = 400;
const TAP_MAX_MOVE = 12;
/** Never wait longer than this for audio, whatever it claims. */
export const MAX_AUDIO_WAIT_MS = 8000;

export class PlayShell<A extends string = string> {
  private phase: 'asking' | 'feedback' | 'lesson' = 'asking';
  private timer = 0;
  private isNew = false;
  private lesson: string | null = null;
  private readonly input: AnswerInput<A>;
  private disposed = false;
  /** performance.now() after which a tap or key skips the right-answer wait (0: not skippable now). */
  private skipFrom = 0;
  /** Input to answer a question is ignored until this performance.now() (after a skip). */
  private settleUntil = 0;
  private downAt: { t: number; x: number; y: number } | null = null;
  /** Pointers currently pressed anywhere (id -> true). */
  private pressed = new Set<number>();
  /** Pointers that were already down when the current question appeared: their release must never answer it. */
  private stale = new Set<number>();
  private readonly onDocUp = (e: PointerEvent) => {
    this.pressed.delete(e.pointerId);
    if (this.stale.has(e.pointerId)) window.setTimeout(() => this.stale.delete(e.pointerId), 80); // the click after the release
  };
  private el!: HTMLElement;
  private chrome!: PlayChrome;
  private banner!: HTMLElement;
  private card!: HTMLElement;

  constructor(
    private readonly host: PlayHost<A>,
    private readonly mode: PlayMode<A>,
  ) {
    this.input = mode.input((a) => this.answer(a));
  }

  render(): HTMLElement {
    this.chrome = new PlayChrome({
      length: this.host.session.length,
      mastered: this.mode.mastered(this.host.state),
      onQuit: () => this.host.quit(),
      mute: this.host.muteButton(),
      unit: this.mode.unit,
    });
    this.banner = h('div', { class: 'banner' });
    this.card = h('div', { class: this.mode.cardClass }, this.banner, this.mode.promptEl);
    this.el = h('main', { class: `screen play${this.mode.screenClass ? ` ${this.mode.screenClass}` : ''}` }, this.chrome.topbar, this.card, this.chrome.coach, this.input.el);
    this.el.addEventListener('pointerdown', (e) => this.onDown(e), true);
    document.addEventListener('pointerup', this.onDocUp, true);
    document.addEventListener('pointercancel', this.onDocUp, true);
    this.el.addEventListener('pointerup', (e) => this.onUp(e), true);
    queueMicrotask(() => this.ask());
    return this.el;
  }

  dispose(): void {
    this.disposed = true;
    document.removeEventListener('pointerup', this.onDocUp, true);
    document.removeEventListener('pointercancel', this.onDocUp, true);
    window.clearTimeout(this.timer);
    this.input.dispose?.();
    this.host.stopSound();
  }

  private active(): boolean {
    return !this.disposed && this.el.isConnected;
  }

  private askedAt = 0;

  /** One placement question: the mode's own prompt and input, with no new-note banner. */
  private askPlacement(): void {
    const { placement, session } = this.host;
    const id = nextPlacementItem(session.mode.engine, placement!.run, Math.random);
    if (id === null) return placement!.done();
    clear(this.chrome.feedback);
    clear(this.banner);
    this.el.classList.add('play--placement'); // the round's length is not fixed: no progress bar
    this.banner.append(h('span', { class: 'badge badge--calm', 'data-testid': 'placement-hint' }, 'Quick check · no marks · Not sure? Tap ?'));
    this.isNew = false;
    this.phase = 'asking';
    this.mode.renderPrompt(id);
    this.input.ask?.(id);
    this.input.setEnabled(true);
    this.chrome.asking(placement!.run.answers.length, this.card);
    this.askedAt = this.host.now();
    this.mode.play?.(id, 'ask');
  }

  /** Evidence only: no marks, no reveal, no sound, no reaction, no save. A plain "thanks", then on. */
  private answerPlacement(answer: A | null): void {
    const { placement, session } = this.host;
    submitPlacement(session.mode.engine, placement!.run, answer, this.host.now() - this.askedAt, this.host.now());
    this.phase = 'feedback';
    this.input.setEnabled(false);
    this.chrome.feedback.append(h('p', { class: 'placement-ack', 'data-testid': 'placement-ack' }, 'Thanks!'));
    this.timer = window.setTimeout(() => this.advance(), PLACEMENT_ACK_MS);
  }

  /**
   * Leave the by-ear lanes for the rest of this session (sound is off): the question on screen is replaced by another,
   * with no score and no "?" recorded. A mode with nothing but ear lanes (Echo) cannot, and leaves through the top bar.
   */
  skipEar(): void {
    if (!this.active() || this.phase !== 'asking' || this.host.placement) return;
    if (!this.dropEar()) return;
    this.input.setEnabled(false);
    this.ask();
  }

  /** The question on screen is a by-ear one and the sound is off. */
  private earSilenced(): boolean {
    const { session } = this.host;
    if (!session.current || !this.host.isMuted?.()) return false;
    const group = session.mode.engine.set.groupOf(session.mode.engine.set.get(session.current.itemId));
    return (this.mode.earGroups ?? []).includes(group);
  }

  /** Removes the ear lanes from the session's lanes; false when that would leave none. */
  private dropEar(): boolean {
    const ear = this.mode.earGroups ?? [];
    const rest = this.host.session.groups.filter((g) => !ear.includes(g));
    if (rest.length === 0) return false;
    this.host.session.groups = rest;
    return true;
  }

  private ask(): void {
    if (!this.active()) return;
    if (this.host.placement) return this.askPlacement();
    const { session, state } = this.host;
    // Sound went off since the last question: the rest of the session is without ear questions.
    if (this.host.isMuted?.()) this.dropEar();
    const qn = nextQuestion(session, state, this.host.now(), Math.random);
    clear(this.chrome.feedback);
    clear(this.banner);
    // First appearance: quiz right away (pretesting). "?" or a miss teaches it (decision D35).
    this.isNew = state.items[qn.itemId]!.n === 0;
    if (this.isNew) this.banner.append(h('span', { class: 'badge' }, this.mode.newBadge));
    this.phase = 'asking';
    this.stale = new Set(this.pressed); // a finger held across the advance never answers the new question
    if (this.stale.size > 0) {
      const mine = this.stale;
      window.setTimeout(() => mine.clear(), 1500); // a lost pointerup must never lock the question
    }
    this.mode.renderPrompt(qn.itemId);
    this.input.ask?.(qn.itemId);
    this.input.setEnabled(true);
    this.chrome.asking(session.results.length, this.card);
    this.mode.play?.(qn.itemId, 'ask');
  }

  /** `null` is "I don't know". */
  answer(answer: A | null): void {
    const { session, state } = this.host;
    if (this.host.placement) return this.active() && this.phase === 'asking' ? this.answerPlacement(answer) : undefined;
    if (!this.active() || this.phase !== 'asking' || !session.current) return;
    if (this.earSilenced()) return; // an ear question without sound is never answered, whichever way the answer came in
    if (performance.now() < this.settleUntil) return; // the double tap of a skip
    if (this.stale.size > 0) return; // released after the question changed: that press was for the last one
    const itemId = session.current.itemId;
    const target = String(session.mode.engine.answerOf(itemId));
    const res = submit(session, state, answer, this.host.now());
    this.host.save();
    this.phase = 'feedback';
    const { input } = this;
    this.skipFrom = 0;
    this.downAt = null;
    input.setEnabled(false);
    const targetBtn = input.markRight(itemId) ?? this.mode.promptEl;
    const wrongBtn = res.outcome === 'wrong' ? input.markWrong(itemId, answer!) : null;
    this.mode.reveal?.(itemId, res.outcome, target);
    this.host.fadeAskSound?.(80);
    this.mode.play?.(itemId, 'answer');
    this.host.announce(res.events);
    const medal: Medal = res.events.some((e) => e.kind === 'gold') ? 'gold' : res.events.some((e) => e.kind === 'silver') ? 'silver' : null;
    this.chrome.react(res.outcome, session.results.length, targetBtn, wrongBtn, medal, this.mode.answerLabel?.(target) ?? target);

    if (res.outcome === 'correct') {
      this.chrome.feedback.append(praise(medal, this.mode.praiseTarget ? target : ''));
      this.skipFrom = performance.now() + (medal ? SKIP_GUARD_MEDAL_MS : SKIP_GUARD_MS);
      // The next question waits for the mode's pace, the medal, AND the feedback sound (plus a short tail).
      const pending = Math.min(this.host.audioPendingMs?.() ?? 0, MAX_AUDIO_WAIT_MS);
      const audioMs = pending > 0 ? pending + AUDIO_TAIL_MS : 0;
      this.timer = window.setTimeout(() => this.advance(), Math.max(medal ? MEDAL_MS : 0, this.mode.correctMs, audioMs));
      return;
    }

    this.lesson = res.lesson;
    const hint = this.mode.feedback({ itemId, outcome: res.outcome, answer, target, isNew: this.isNew });
    hint.append(h('button', { class: 'primary', 'data-testid': 'continue', onClick: () => this.advance(true) }, 'Got it →'));
    this.chrome.feedback.append(hint);
    this.focusContinue();
  }

  private focusContinue(): void {
    this.el.querySelector<HTMLElement>('[data-testid=continue]')?.focus();
  }

  /** `skipped`: the student tapped Got it, so any feedback sound still ringing is faded out before the next picture. */
  private advance(skipped = false): void {
    if (!this.active() || this.phase !== 'feedback') return;
    window.clearTimeout(this.timer);
    this.skipFrom = 0;
    this.downAt = null;
    if (skipped) this.host.stopSound();
    if (this.host.placement) return this.askPlacement();
    if (this.host.interrupted?.()) return this.host.finish();
    if (this.lesson) return this.showLesson(this.lesson);
    if (isFinished(this.host.session)) return this.host.finish();
    this.ask();
  }

  private showLesson(id: string): void {
    this.lesson = null;
    this.phase = 'lesson';
    const lesson = this.host.session.mode.lessons?.[id] ?? LESSONS[id as LessonId];
    clear(this.chrome.feedback);
    this.chrome.feedback.append(
      h(
        'div',
        { class: 'lesson', role: 'dialog', 'aria-label': lesson.title, 'data-testid': 'lesson' },
        h('h2', {}, icon('bulb', 'lesson__icon'), lesson.title),
        ...lesson.body.map((p) => h('p', {}, p)),
        h(
          'button',
          {
            class: 'primary',
            'data-testid': 'continue',
            onClick: () => {
              this.phase = 'feedback';
              this.advance();
            },
          },
          'OK, got it',
        ),
      ),
    );
    this.focusContinue();
  }

  /** A tap anywhere (not the top bar's buttons) after a right answer skips the rest of the wait. */
  private onDown(e: PointerEvent): void {
    this.pressed.add(e.pointerId);
    if (!this.skipFrom || performance.now() < this.skipFrom || this.chrome.topbar.contains(e.target as Node)) return;
    this.downAt = { t: performance.now(), x: e.clientX, y: e.clientY };
  }

  private onUp(e: PointerEvent): void {
    const d = this.downAt;
    this.downAt = null;
    if (!d || !this.skipFrom || this.phase !== 'feedback') return;
    if (performance.now() - d.t > TAP_MAX_MS || Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP_MAX_MOVE) return;
    this.skipAhead();
  }

  /** Right answer, reward still playing: fade it out (no click) and show the next question now. */
  private skipAhead(): void {
    if (!this.skipFrom || performance.now() < this.skipFrom) return;
    this.skipFrom = 0;
    window.clearTimeout(this.timer);
    this.settleUntil = performance.now() + SKIP_SETTLE_MS;
    if (this.host.fadeSound) this.host.fadeSound(SKIP_FADE_MS);
    else this.host.stopSound();
    this.advance();
  }

  /** Desktop typing: letters answer, "?" or "/" for I don't know, Enter/Space for Got it. */
  onKey(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (this.phase === 'feedback' && this.skipFrom && !e.repeat && !this.el.querySelector('[data-testid=continue]')) {
      if (performance.now() >= this.skipFrom) this.skipAhead();
      return;
    }
    if (this.phase === 'asking') {
      if (performance.now() < this.settleUntil || e.repeat) return;
      // A by-ear question with the sound off takes no answer key at all, "?" included: nothing is recorded.
      if (this.earSilenced()) return;
      const a = this.input.fromKey(e);
      if (a !== undefined) {
        e.preventDefault();
        if (a !== 'handled') this.answer(a.answer);
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      const btn = this.el.querySelector<HTMLButtonElement>('[data-testid=continue]');
      if (btn && document.activeElement !== btn) {
        e.preventDefault();
        btn.click();
      }
    }
  }
}
