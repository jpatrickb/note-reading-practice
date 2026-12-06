// "Restore from before the last sync" (#138): a quiet two-step card on the Save screen, shown only when
// the pre-sync backup would change something (or can't be read, so the family is not left guessing).

import { ago } from '../core/syncManager';
import { type RestoreOffer, describeBackupTime } from '../core/syncRestore';
import { h } from './dom';

export interface RestoreCardOptions {
  /** Read fresh each time the card paints (the backup changes when sync runs or a restore happens). */
  offer(): RestoreOffer;
  syncOn(): boolean;
  now(): number;
  /** Do it. Resolves to a message for the family, and whether it worked. */
  restore(): { ok: boolean; message: string };
  /** What a restore just did (kept on screen after it). */
  notice?: string;
  /** After a restore: the screen shows the new state. */
  done(message: string): void;
}

export function renderRestoreCard(o: RestoreCardOptions): HTMLElement | null {
  if (!o.offer()) return null;
  const card = h('section', { class: 'card card--slim restore', 'data-testid': 'restore-card' });
  let confirming = false;
  let message = '';

  function paint(): void {
    const offer = o.offer();
    if (!offer) {
      card.replaceChildren(h('p', { class: 'msg', 'aria-live': 'polite', 'data-testid': 'restore-msg' }, message));
      return;
    }
    if (offer.kind === 'problem') {
      card.replaceChildren(
        h('h2', {}, 'Restore from before the last sync'),
        h(
          'p',
          { class: 'muted', 'data-testid': 'restore-problem' },
          offer.reason === 'big'
            ? 'The saved copy from before the last sync is too big to open safely, so it was left alone. Your progress on this device is untouched.'
            : 'The saved copy from before the last sync could not be read, so it was left alone. Your progress on this device is untouched.',
        ),
        h('p', { class: 'msg', 'aria-live': 'polite', 'data-testid': 'restore-msg' }, message),
      );
      return;
    }
    const now = o.now();
    const when = describeBackupTime(offer.backup.at, now, ago);
    card.replaceChildren(
      h('h2', {}, 'Restore from before the last sync'),
      ...(o.notice ? [h('p', { class: 'warn', role: 'status', 'data-testid': 'restore-done' }, o.notice)] : []),
      h('p', { class: 'muted', 'data-testid': 'restore-text' }, `Syncing keeps a copy of this device’s progress from just before it last combined progress. ${when} You can put that copy back.`),
      !confirming
        ? h('button', { class: 'secondary', 'data-testid': 'restore-start', onClick: () => ((confirming = true), (message = ''), paint()) }, 'Restore from before the last sync…')
        : h(
            'div',
            { class: 'restore-confirm' },
            h(
              'p',
              { 'data-testid': 'restore-confirm-text' },
              'This replaces the progress on this device with that older copy. Anything you have practiced since then is kept as the new copy, so you can switch back the same way.',
            ),
            o.syncOn() &&
              h(
                'p',
                { class: 'warn', 'data-testid': 'restore-sync-note' },
                'Sync is on, and it would just combine the older copy with the online one again. So sync will be turned off on this device first.',
              ),
            h(
              'p',
              { class: 'muted', 'data-testid': 'restore-sync-later' },
              'If you turn sync on again later, it merges the online progress back in. That largely undoes this restore, and replaces the copy you could switch back to.',
            ),
            h(
              'div',
              { class: 'row' },
              h(
                'button',
                {
                  class: 'primary',
                  'data-testid': 'restore-confirm',
                  onClick: () => {
                    const r = o.restore();
                    confirming = false;
                    message = r.message;
                    if (r.ok) o.done(r.message);
                    else paint();
                  },
                },
                'Yes, restore it',
              ),
              h('button', { class: 'secondary', 'data-testid': 'restore-cancel', onClick: () => ((confirming = false), paint()) }, 'Cancel'),
            ),
          ),
      h('p', { class: 'msg', 'aria-live': 'polite', 'data-testid': 'restore-msg' }, message),
    );
  }

  paint();
  return card;
}
