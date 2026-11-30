// The "Sync across devices (optional)" card on the Save screen, and the screen a scanned sync link
// opens. Everything is opt-in: with sync off this card only explains it and offers two buttons.
// The sync code is a secret: it is shown here, and nowhere else (never logged, never in a URL we send).

import { syncQr } from '../core/progress-qr';
import { normalizeSyncCode } from '../core/syncCode';
import { type SyncManager, type SyncStatus, describeStatus } from '../core/syncManager';
import { RETENTION_DAYS } from '../core/syncProtocol';
import { h } from './dom';
import './sync.css';

export interface SyncCardOptions {
  manager: SyncManager;
  appUrl: string;
  now(): number;
  /** Turn sync on with a new code. Resolves to an error message for the family, or null on success. */
  start(): Promise<string | null>;
  /** Join a code. Resolves to an error message, or null on success. */
  join(code: string): Promise<string | null>;
}

export function renderSyncCard(o: SyncCardOptions): HTMLElement {
  const card = h('section', { class: 'card sync', 'data-testid': 'sync-card' });
  let joining = false;
  let stopping = false;
  let message = '';
  let busy = false;

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message = 'Copied!';
    } catch {
      message = 'Select the code and copy it.';
    }
    paint();
  };

  const off = (): (Node | false)[] => {
    const input = h('input', {
      class: 'sync-input',
      type: 'text',
      'aria-label': 'Sync code',
      id: 'sync-code-input',
      'data-testid': 'sync-code-input',
      placeholder: 'plum-tiger-river-kite-42',
      autocomplete: 'off',
      autocapitalize: 'none',
      spellcheck: 'false',
      maxlength: 80,
    }) as HTMLInputElement;
    const run = async (work: () => Promise<string | null>) => {
      busy = true;
      message = 'Working…';
      paint();
      const error = await work();
      busy = false;
      message = error ?? '';
      paint();
    };
    return [
      h(
        'p',
        { class: 'muted' },
        'Sync keeps your progress the same on every device you use, and lets a teacher see it. It is off unless you turn it on. When it is on, a copy of your progress code is stored online under a secret sync code. It has no name, email or anything else about you.',
      ),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'primary', 'data-testid': 'sync-on', disabled: busy || null, onClick: () => void run(() => o.start()) }, 'Turn on sync'),
        h('button', { class: 'secondary', 'data-testid': 'sync-have', onClick: () => ((joining = !joining), (message = ''), paint()) }, 'I have a sync code'),
      ),
      joining &&
        h(
          'div',
          { class: 'sync-join' },
          h('label', { class: 'muted', for: 'sync-code-input' }, 'Type the code from this same child’s other device. Joining combines both progress records and can’t be undone.'),
          input,
          h(
            'button',
            {
              class: 'primary',
              'data-testid': 'sync-join',
              disabled: busy || null,
              onClick: () => {
                const code = normalizeSyncCode(input.value);
                if (!code) {
                  message = 'That doesn’t look like a sync code. It is words with a number at the end, like plum-tiger-river-kite-42.';
                  paint();
                } else void run(() => o.join(code));
              },
            },
            'Join',
          ),
        ),
    ];
  };

  const on = (code: string, status: SyncStatus): (Node | false)[] => {
    const qr = syncQr(o.appUrl, code);
    const qrHost = h('div', { class: 'sync-qr', 'data-testid': 'sync-qr', role: 'img', 'aria-label': 'Sync code QR code: scan on this child’s other device' });
    qrHost.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    return [
      h('p', { class: 'sync-status', 'data-testid': 'sync-status', 'data-state': status.state, role: 'status' }, describeStatus(status, o.now())),
      h('p', { class: 'muted sync-label' }, 'Your sync code'),
      h('p', { class: 'sync-code', 'data-testid': 'sync-code' }, code),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'secondary', 'data-testid': 'sync-copy', onClick: () => void copy(code) }, 'Copy sync code'),
        h('button', { class: 'secondary', 'data-testid': 'sync-now', disabled: status.state === 'syncing' || null, onClick: () => o.manager.request('manual') }, 'Sync now'),
      ),
      h('p', { class: 'muted' }, 'Keep it secret, like a password: anyone who has this code can see and change this progress. Give it to your teacher if they ask.'),
      h('p', { class: 'muted' }, 'On this child’s other device, tap “I have a sync code” and type it, or scan this picture with its camera.'),
      h('p', { class: 'qr-label', 'data-testid': 'sync-qr-label' }, 'Sync code: scan on this child’s other device'),
      qrHost,
      !stopping
        ? h('button', { class: 'secondary', 'data-testid': 'sync-stop', onClick: () => ((stopping = true), paint()) }, 'Stop syncing on this device')
        : h(
            'div',
            { class: 'sync-stop' },
            h(
              'p',
              { 'data-testid': 'sync-stop-text' },
              `This device will forget the sync code. Your progress stays on this device. The code still works on your other devices, and the saved copy stays online until nobody has used the code for ${RETENTION_DAYS} days.`,
            ),
            h(
              'div',
              { class: 'row' },
              h('button', { class: 'primary', 'data-testid': 'sync-stop-confirm', onClick: () => ((stopping = false), (message = ''), o.manager.disable()) }, 'Yes, stop syncing'),
              h('button', { class: 'secondary', onClick: () => ((stopping = false), paint()) }, 'Keep syncing'),
            ),
          ),
    ];
  };

  function paint(): void {
    const status = o.manager.status;
    const code = o.manager.code;
    // Keep what was typed across a repaint of the same state.
    const typed = (card.querySelector('.sync-input') as HTMLInputElement | null)?.value ?? '';
    const focused = document.activeElement?.classList.contains('sync-input') ?? false;
    card.replaceChildren(
      h('h2', {}, 'Sync across devices (optional)'),
      ...((code && status.state !== 'off' ? on(code, status) : off()).filter((n): n is Node => n !== false)),
      h('p', { class: 'msg', 'aria-live': 'polite', 'data-testid': 'sync-msg' }, message),
    );
    const input = card.querySelector('.sync-input') as HTMLInputElement | null;
    if (input) {
      input.value = typed;
      if (focused) input.focus();
    }
  }

  paint();
  const unsubscribe = o.manager.subscribe(() => {
    if (!card.isConnected) return unsubscribe();
    message = o.manager.status.state === 'off' ? '' : message === 'Copied!' ? '' : message;
    paint();
  });
  return card;
}

/** The screen a scanned or typed sync link opens: ask before joining, then pull and merge. */
export function renderJoinScreen(o: {
  code: string;
  switching: boolean;
  join(code: string): Promise<string | null>;
  cancel(): void;
}): HTMLElement {
  const msg = h('p', { class: 'msg warn', 'aria-live': 'polite', 'data-testid': 'join-msg' });
  const go = h(
    'button',
    {
      class: 'primary',
      'data-testid': 'join-confirm',
      onClick: async () => {
        (go as HTMLButtonElement).disabled = true;
        msg.textContent = 'Joining…';
        const error = await o.join(o.code);
        if (error) {
          msg.textContent = error;
          (go as HTMLButtonElement).disabled = false;
        }
      },
    },
    'Join and combine progress',
  );
  return h(
    'main',
    { class: 'screen import' },
    h('header', { class: 'topbar' }, h('h1', { class: 'title' }, 'Join sync')),
    h(
      'section',
      { class: 'card' },
      h('p', { 'data-testid': 'join-warning' }, h('strong', {}, 'Only use a code from this same child’s other device.'), ' Joining combines both progress records and can’t be undone.'),
      h('p', { class: 'sync-code', 'data-testid': 'join-code' }, o.code),
      o.switching && h('p', { class: 'warn' }, 'This device is already syncing with a different code. Joining switches it to this one.'),
      h('div', { class: 'row' }, go, h('button', { class: 'secondary', onClick: o.cancel }, 'Cancel')),
      msg,
    ),
  );
}
