// Browser storage that never throws on access (#172). Some browsers block localStorage outright (site data
// blocked, some embedded views): merely reading `window.localStorage` throws there. The game then keeps the
// progress in memory for this visit, so every screen works the same, and says once that it cannot be saved.
// When storage works, `localStore()` is the real `localStorage` itself (nothing is wrapped, nothing changes).

import type { KeyValueStore } from './storage';

/** A store that lives in memory only: for a browser that blocks storage, and for tests. */
export class MemoryStore implements KeyValueStore {
  private readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

export interface LocalStore {
  store: KeyValueStore;
  /** False when the browser blocked storage and progress only lives in memory. */
  persistent: boolean;
}

/** The browser's localStorage, or a memory store if it cannot even be reached. Pass `win` in tests. */
export function resolveLocalStore(win: { localStorage: Storage } | undefined = typeof window === 'undefined' ? undefined : window): LocalStore {
  try {
    const s = win?.localStorage;
    // Some blockers hand out null/undefined instead of throwing.
    if (s && typeof s.getItem === 'function') return { store: s, persistent: true };
  } catch {
    // blocked: fall through
  }
  return { store: new MemoryStore(), persistent: false };
}

let shared: LocalStore | null = null;

/** The one store the app uses all visit long (resolved once, so a memory fallback is shared by every screen). */
export function localStore(): LocalStore {
  return (shared ??= resolveLocalStore());
}
