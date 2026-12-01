// Page-side PWA glue: service worker registration and updates, and Chromium's install prompt.
// Everything here is best-effort. If service workers are missing or registration fails, the app
// simply works online as before.

import { canApplyUpdateNow, updateCheckDue } from '../core/install';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let waiting: ServiceWorker | null = null;
let installEvent: BeforeInstallPromptEvent | null = null;
let interacted = false;
let reloading = false;
let updateFailed = false;
let registration: ServiceWorkerRegistration | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** Live PWA state for the UI. */
export const pwa = {
  /** A new version has downloaded and is waiting for the kid to tap "refresh". */
  get updateReady(): boolean {
    return waiting !== null;
  },
  /** A newer offline copy was downloaded and could not install (#174); the old one keeps working. */
  get updateFailed(): boolean {
    return updateFailed;
  },
  /** Chromium offered to install the app (`beforeinstallprompt`). */
  get canPrompt(): boolean {
    return installEvent !== null;
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Show the browser's install dialog. Resolves true if the app was installed. */
  async promptInstall(): Promise<boolean> {
    const e = installEvent;
    if (!e) return false;
    installEvent = null; // a prompt event can only be used once
    emit();
    try {
      await e.prompt();
      return (await e.userChoice).outcome === 'accepted';
    } catch {
      return false;
    }
  },
  /** Switch to the waiting version and reload. Only called from a kid's tap (or at launch). */
  applyUpdate(): void {
    const w = waiting;
    // Hard guard (#173): only a really waiting worker, different from the one in control, may reload the page.
    if (!w || reloading || !mayApplyUpdate(w, registration, navigator.serviceWorker)) return;
    reloading = true;
    markApplied(tabStorage()); // a tap counts too: the next load offers the banner again instead of reloading by itself
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
    w.postMessage('skip-waiting');
    // If the switch somehow doesn't happen, reload anyway: the kid asked for it.
    window.setTimeout(() => location.reload(), 3000);
  },
};

const APPLIED_KEY = 'nrp-update-applied';

/**
 * Loop guard: a page may apply an update by itself once per waiting worker (the mark lives in sessionStorage and
 * is cleared when an apply evidently worked, see resetAppliedMark). A waiting
 * worker that never takes over would otherwise reload an untouched home page every ~3 s, forever. Blocked or
 * missing storage counts as "already applied": the banner is offered instead.
 */
export function mayAutoApply(storage: Pick<Storage, 'getItem'> | null | undefined, canApplyNow: boolean): boolean {
  if (!canApplyNow) return false;
  try {
    return !!storage && storage.getItem(APPLIED_KEY) === null;
  } catch {
    return false;
  }
}

/** Remember that this tab session applied (or was asked to apply) an update. Best effort. */
export function markApplied(storage: Pick<Storage, 'setItem'> | null | undefined): void {
  try {
    storage?.setItem(APPLIED_KEY, '1');
  } catch {
    // Blocked storage: then mayAutoApply never allows an automatic apply anyway.
  }
}

/**
 * At startup, after registration: when no update is waiting or installing, the last automatic apply worked (or
 * there was none), so the next update may apply by itself again. While a worker still waits (one that ignores
 * skip-waiting stays `waiting` across reloads) the mark stays, so it gets at most one automatic reload, also when a
 * newer version replaces it. Tab sessions on iPad last weeks, so "once per session" would stop automatic updates
 * after the first.
 */
export function resetAppliedMark(storage: Pick<Storage, 'removeItem'> | null | undefined, reg: Pick<SwRegistrationLike, 'waiting' | 'installing'>): void {
  if (reg.waiting || reg.installing) return;
  try {
    storage?.removeItem(APPLIED_KEY);
  } catch {
    // Blocked storage: nothing was ever marked, and automatic applies are off anyway.
  }
}

function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function setWaiting(w: ServiceWorker, screen: () => string | undefined): void {
  // Only an update that could really take over is offered: no banner that does nothing (an uncontrolled page,
  // a worker that is no longer the waiting one).
  if (!registration || !mayApplyUpdate(w, registration, navigator.serviceWorker)) return;
  waiting = w;
  if (mayAutoApply(tabStorage(), canApplyUpdateNow(screen(), interacted))) pwa.applyUpdate();
  else emit();
}

/** The slice of ServiceWorkerContainer/Registration the update logic reads (so a test can fake it). */
export interface SwContainerLike {
  readonly controller: ServiceWorker | null;
}
export interface SwRegistrationLike {
  readonly installing: ServiceWorker | null;
  readonly waiting: ServiceWorker | null;
  readonly active: ServiceWorker | null;
  addEventListener(type: 'updatefound', fn: () => void): void;
}

/**
 * Is `w` really a waiting update that may be applied? It must be the registration's waiting worker, it must be
 * installed, and a different worker must be in control. The very first worker of a first visit is none of these
 * (#173): there nothing is waiting, and once it claims the page it IS the controller.
 */
export function mayApplyUpdate(w: ServiceWorker | null, reg: Pick<SwRegistrationLike, 'waiting'> | null, sw: SwContainerLike): boolean {
  return !!w && !!reg && reg.waiting === w && w.state === 'installed' && !!sw.controller && sw.controller !== w;
}

/**
 * Follow the workers of one registration. `hadActive`: a worker was already active before this page registered
 * (so a worker found now is an update). Never "a controller exists right now": on a first visit the new worker
 * activates and claims the page within milliseconds, and an 'installed' event handled after that would look like
 * an update and reload the page under the kid (#173).
 */
export function watchRegistration(
  reg: SwRegistrationLike,
  sw: SwContainerLike,
  hadActive: boolean,
  found: (w: ServiceWorker) => void,
  failed: () => void,
  ok: () => void = () => {},
): void {
  const track = (w: ServiceWorker | null, isUpdate: boolean) => {
    if (!w) return;
    let installed = false;
    const check = () => {
      if (w.state === 'installed') {
        installed = true;
        if (isUpdate) ok(); // a newer install worked: an earlier failure no longer matters
        // An update is a worker that installed while ANOTHER worker was active, and is still waiting.
        if (isUpdate && reg.waiting === w) found(w);
      }
      // "redundant" without ever installing = the install failed (a file was missing or the wrong type, see
      // sw.js). The old version keeps working; this only leaves a trace for whoever looks at the console (#174).
      // Only an update's failure counts (a first install has no "update"), and not a worker a newer one replaced
      // before it installed (then another worker is installing).
      if (w.state === 'redundant' && !installed && isUpdate && !reg.installing) failed();
    };
    w.addEventListener('statechange', check);
    check();
  };
  // Downloaded during an earlier visit: apply now if the kid hasn't started, else offer it.
  if (reg.waiting && reg.active && reg.waiting !== reg.active && sw.controller && sw.controller !== reg.waiting) found(reg.waiting);
  // Found before we listened: an update only if a worker was active before this page registered.
  track(reg.installing, hadActive);
  // Found later: an update only if another worker is active right now (on a first install nothing is).
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    track(w, !!reg.active && reg.active !== w);
  });
}

async function registerServiceWorker(screen: () => string | undefined): Promise<void> {
  const sw = navigator.serviceWorker;
  // Was a worker already active before we register? Asked first, because a first visit's worker can activate
  // and claim this page before `register` even resolves.
  const hadActive = await sw
    .getRegistration('./')
    .then((r) => !!r?.active)
    .catch(() => false);
  // updateViaCache 'none': the browser always revalidates sw.js itself (belt and braces with _headers).
  const reg = await sw.register('./sw.js', { scope: './', updateViaCache: 'none' });
  registration = reg;
  resetAppliedMark(tabStorage(), reg);
  watchRegistration(
    reg,
    sw,
    hadActive,
    (w) => setWaiting(w, screen),
    () => {
      updateFailed = true;
      console.warn('Note Reader: the offline update could not install; the old version keeps working.');
    },
    () => {
      if (updateFailed) {
        updateFailed = false;
        emit();
      }
    },
  );

  // An installed app on iPad resumes from the background without reloading, so the browser's own
  // update check (on navigation) may not run for days. Check when it comes back into view.
  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !updateCheckDue(lastCheck, Date.now())) return;
    lastCheck = Date.now();
    reg.update().catch(() => {});
  });
}

/** The version of the service worker controlling this page (what the offline copy is), or null if none answers within a second. */
export function serviceWorkerVersion(): Promise<string | null> {
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
  const controller = sw?.controller;
  if (!sw || !controller) return Promise.resolve(null);
  return new Promise((resolve) => {
    const finish = (v: string | null) => {
      clearTimeout(timer);
      sw.removeEventListener('message', onMessage);
      resolve(v);
    };
    const onMessage = (e: MessageEvent) => {
      const v = (e.data as { nrpVersion?: unknown } | null)?.nrpVersion;
      if (typeof v === 'string') finish(v);
    };
    const timer = setTimeout(() => finish(null), 1000);
    sw.addEventListener('message', onMessage);
    try {
      controller.postMessage('version');
    } catch {
      finish(null);
    }
  });
}

/** Start the PWA features. `screen` reports the current screen (the update waits for "home"). */
export function startPwa(screen: () => string | undefined): void {
  const touched = () => (interacted = true);
  document.addEventListener('pointerdown', touched, { capture: true, once: true });
  document.addEventListener('keydown', touched, { capture: true, once: true });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own, dismissible button instead of the browser's mini-bar
    installEvent = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    emit();
  });

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  registerServiceWorker(screen).catch(() => {
    // No offline support this time (private mode, blocked, or an error); online play is unaffected.
  });
}
