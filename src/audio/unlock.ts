// iOS grants audio activation on touchend/click (pointerup), not on touchstart/pointerdown, so the
// audio context is unlocked on every one of these gestures. Desktop needs pointerdown. All are idempotent
// and cheap, and nothing is played at unlock time.

export const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'click'] as const;

export interface Unlockable {
  unlock(gesture?: string): void;
  wake(): void;
  /** The page became visible again. */
  pageShown?(): void;
}

/** Wire the unlock gestures (capture phase) and re-resume when the page comes back. Returns a remover. */
export function installUnlock(synth: Unlockable, doc: Document = document): () => void {
  const onGesture = (e: Event) => synth.unlock(e.type);
  const onVisible = () => {
    if (doc.visibilityState !== 'visible') return;
    synth.pageShown?.();
    synth.wake(); // may be refused without a gesture; the next one retries
  };
  for (const e of UNLOCK_EVENTS) doc.addEventListener(e, onGesture, { capture: true });
  doc.addEventListener('visibilitychange', onVisible);
  return () => {
    for (const e of UNLOCK_EVENTS) doc.removeEventListener(e, onGesture, { capture: true });
    doc.removeEventListener('visibilitychange', onVisible);
  };
}
