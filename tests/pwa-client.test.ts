// Which service worker is an "update"? (#173) The first worker of a first visit must never look like one: it
// claims the page within milliseconds, and the old check ("installed while a controller exists") reloaded the
// page about 150 ms after sw.js was fetched (seen on iPad WebKit). Fakes only; the browser parts are in
// e2e/pwa.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import { markApplied, mayApplyUpdate, mayAutoApply, resetAppliedMark, watchRegistration } from '../src/pwa/client';

type State = 'parsed' | 'installing' | 'installed' | 'activating' | 'activated' | 'redundant';

class FakeWorker {
  state: State = 'installing';
  private fns: (() => void)[] = [];
  addEventListener(_t: string, fn: () => void) {
    this.fns.push(fn);
  }
  /** Move to `state` and tell the listeners, like the browser does. */
  set(state: State) {
    this.state = state;
    this.fns.forEach((f) => f());
  }
}

class FakeReg {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  private fns: (() => void)[] = [];
  addEventListener(_t: string, fn: () => void) {
    this.fns.push(fn);
  }
  /** A worker was found: the browser sets `installing`, then fires updatefound. */
  find(w: FakeWorker) {
    this.installing = w;
    this.fns.forEach((f) => f());
  }
  /** Install finished: the worker moves to `waiting` (if another is active) and its state changes. */
  finishInstall(w: FakeWorker) {
    this.installing = null;
    if (this.active) this.waiting = w;
    w.set('installed');
  }
  /** Install failed: the browser clears `installing`, and the worker becomes redundant. */
  fail(w: FakeWorker) {
    this.installing = null;
    w.set('redundant');
  }
  /** Activation: it becomes the active worker. */
  activate(w: FakeWorker) {
    if (this.waiting === w) this.waiting = null;
    this.active = w;
    w.set('activating');
    w.set('activated');
  }
}

const asSw = (w: FakeWorker | null) => w as unknown as ServiceWorker;
function setup(hadActive = false) {
  const reg = new FakeReg();
  const sw = { controller: null as FakeWorker | null };
  const found = vi.fn();
  const failed = vi.fn();
  const watch = () => watchRegistration(reg as never, sw as never, hadActive, found, failed);
  return { reg, sw, found, failed, watch };
}

describe('the very first worker (first visit) is never an update', () => {
  it('normal order: found, installed, activated, claims the page', () => {
    const t = setup();
    const w = new FakeWorker();
    t.watch();
    t.reg.find(w);
    t.reg.finishInstall(w);
    t.reg.activate(w);
    t.sw.controller = w;
    expect(t.found).not.toHaveBeenCalled();
  });

  it('WebKit-like: the page is already claimed when the "installed" event is handled', () => {
    const t = setup();
    const w = new FakeWorker();
    t.watch();
    t.reg.find(w);
    t.sw.controller = w; // claim happened first
    t.reg.active = w;
    t.reg.finishInstall(w);
    expect(t.found).not.toHaveBeenCalled();
  });

  it('found before the page listened, already installed, and already controlling (register() resolved late)', () => {
    const t = setup(false);
    const w = new FakeWorker();
    w.state = 'installed';
    t.reg.installing = w;
    t.reg.waiting = w; // even a waiting-looking state
    t.sw.controller = w;
    t.watch();
    w.set('installed');
    expect(t.found).not.toHaveBeenCalled();
  });

  it('found before the page listened, then activates and claims', () => {
    const t = setup(false);
    const w = new FakeWorker();
    t.reg.installing = w;
    t.watch();
    t.reg.finishInstall(w);
    t.sw.controller = w;
    t.reg.activate(w);
    w.set('activated');
    expect(t.found).not.toHaveBeenCalled();
  });

  it('every ordering of installed / activated / claim', () => {
    const steps = ['installed', 'activate', 'claim'] as const;
    const perms = (a: readonly string[]): string[][] => (a.length < 2 ? [[...a]] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
    for (const order of perms(steps)) {
      const t = setup();
      const w = new FakeWorker();
      t.watch();
      t.reg.find(w);
      for (const step of order) {
        if (step === 'installed') {
          t.reg.installing = null;
          w.set('installed');
        } else if (step === 'activate') {
          t.reg.active = w;
          t.reg.waiting = null;
        } else t.sw.controller = w;
      }
      expect(t.found, order.join(' > ')).not.toHaveBeenCalled();
    }
  });
});

describe('real updates still arrive', () => {
  it('an update found while the page is open', () => {
    const t = setup(true);
    const v1 = new FakeWorker();
    t.reg.active = v1;
    t.sw.controller = v1;
    t.watch();
    const v2 = new FakeWorker();
    t.reg.find(v2);
    expect(t.found).not.toHaveBeenCalled(); // not before it has installed
    t.reg.finishInstall(v2);
    expect(t.found).toHaveBeenCalledWith(v2);
  });

  it('an update already installing when the page starts (a worker was active before)', () => {
    const t = setup(true);
    const v1 = new FakeWorker();
    t.reg.active = v1;
    t.sw.controller = v1;
    const v2 = new FakeWorker();
    t.reg.installing = v2;
    t.watch();
    t.reg.finishInstall(v2);
    expect(t.found).toHaveBeenCalledWith(v2);
  });

  it('an update downloaded during an earlier visit is offered at launch', () => {
    const t = setup(true);
    const v1 = new FakeWorker();
    const v2 = new FakeWorker();
    v2.state = 'installed';
    t.reg.active = v1;
    t.reg.waiting = v2;
    t.sw.controller = v1;
    t.watch();
    expect(t.found).toHaveBeenCalledWith(v2);
  });

  it('a waiting worker is NOT offered when the page has no controller yet (first tab of a first visit)', () => {
    const t = setup(false);
    const w = new FakeWorker();
    w.state = 'installed';
    t.reg.waiting = w;
    t.watch();
    expect(t.found).not.toHaveBeenCalled();
  });

  it('a waiting worker that already controls the page is not offered at launch', () => {
    const t = setup(true);
    const v1 = new FakeWorker();
    const v2 = new FakeWorker();
    v2.state = 'installed';
    t.reg.active = v1;
    t.reg.waiting = v2;
    t.sw.controller = v2;
    t.watch();
    expect(t.found).not.toHaveBeenCalled();
  });

  it('two tabs: the second tab sees the same update, once', () => {
    const t1 = setup(true);
    const v1 = new FakeWorker();
    const v2 = new FakeWorker();
    for (const t of [t1]) {
      t.reg.active = v1;
      t.sw.controller = v1;
      t.watch();
    }
    t1.reg.find(v2);
    t1.reg.finishInstall(v2);
    expect(t1.found).toHaveBeenCalledTimes(1);
    // a second tab opening now finds it waiting
    const t2 = setup(true);
    t2.reg.active = v1;
    t2.reg.waiting = v2;
    t2.sw.controller = v1;
    t2.watch();
    expect(t2.found).toHaveBeenCalledTimes(1);
  });

  it('an update that is no longer waiting when "installed" is handled (already replaced) is ignored', () => {
    const t = setup(true);
    const v1 = new FakeWorker();
    t.reg.active = v1;
    t.sw.controller = v1;
    t.watch();
    const v2 = new FakeWorker();
    t.reg.find(v2);
    t.reg.installing = null;
    t.reg.waiting = null;
    v2.set('installed');
    expect(t.found).not.toHaveBeenCalled();
  });
});

describe('a failed install', () => {
  it('is reported for an update that fails, and offers nothing', () => {
    const t = setup(true);
    t.reg.active = new FakeWorker();
    t.watch();
    const w = new FakeWorker();
    t.reg.find(w);
    t.reg.fail(w);
    expect(t.failed).toHaveBeenCalledTimes(1);
    expect(t.found).not.toHaveBeenCalled();
  });

  it('is not reported when the very first install fails (there is no update to miss)', () => {
    const t = setup(false);
    t.watch();
    const w = new FakeWorker();
    t.reg.find(w);
    t.reg.fail(w);
    expect(t.failed).not.toHaveBeenCalled();
  });

  it('is not reported for a worker replaced by a newer one before it installed', () => {
    const t = setup(true);
    t.reg.active = new FakeWorker();
    t.watch();
    const v2 = new FakeWorker();
    const v3 = new FakeWorker();
    t.reg.find(v2);
    t.reg.find(v3); // installing is now v3
    v2.set('redundant');
    expect(t.failed).not.toHaveBeenCalled();
    t.reg.finishInstall(v3);
    expect(t.found).toHaveBeenCalledWith(v3);
  });

  it('is cleared when a later install succeeds', () => {
    const failed = vi.fn();
    const ok = vi.fn();
    const reg = new FakeReg();
    reg.active = new FakeWorker();
    watchRegistration(reg as never, { controller: reg.active } as never, true, vi.fn(), failed, ok);
    const v2 = new FakeWorker();
    reg.find(v2);
    reg.fail(v2);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(ok).not.toHaveBeenCalled();
    const v3 = new FakeWorker();
    reg.find(v3);
    reg.finishInstall(v3);
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it('is not reported for a worker that installed and was later replaced', () => {
    const t = setup(true);
    t.reg.active = new FakeWorker();
    t.watch();
    const w = new FakeWorker();
    t.reg.find(w);
    t.reg.finishInstall(w);
    w.set('redundant');
    expect(t.failed).not.toHaveBeenCalled();
  });
});

describe('the automatic apply never loops (mayAutoApply / markApplied)', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  const blocked = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };

  it('allows one automatic apply per tab session, and only at home before a tap', () => {
    const st = memory();
    expect(mayAutoApply(st, false)).toBe(false); // mid-session or after a tap: banner
    expect(mayAutoApply(st, true)).toBe(true);
    markApplied(st);
    expect(mayAutoApply(st, true)).toBe(false);
  });

  it('blocked or missing storage: never automatic (the banner is offered), and marking does not throw', () => {
    expect(mayAutoApply(blocked, true)).toBe(false);
    expect(mayAutoApply(null, true)).toBe(false);
    expect(() => markApplied(blocked)).not.toThrow();
    expect(() => markApplied(null)).not.toThrow();
  });

  /** An untouched home page, a waiting worker that ignores skip-waiting, a reload after every apply. Returns loads. */
  function simulate(storage: ReturnType<typeof memory> | typeof blocked | null, tapEveryLoad = false) {
    let loads = 0;
    let reload = true;
    while (reload && loads < 50) {
      loads++;
      reload = false;
      // each load finds the same waiting worker again
      if (tapEveryLoad) {
        markApplied(storage); // a child's tap: applyUpdate marks, then reloads
        reload = loads < 3; // the child taps on the first two loads only
      } else if (mayAutoApply(storage, true)) {
        markApplied(storage); // applyUpdate() runs: skip-waiting is ignored, the 3 s fallback reloads
        reload = true;
      }
    }
    return loads;
  }

  it('a waiting worker that never takes over reloads an untouched page at most once', () => {
    expect(simulate(memory())).toBe(2);
  });

  it('with storage blocked it does not reload by itself at all', () => {
    expect(simulate(blocked)).toBe(1);
    expect(simulate(null)).toBe(1);
  });

  it('a child tapping the banner each time reloads once per tap, and the next load never reloads by itself', () => {
    const st = memory();
    expect(simulate(st, true)).toBe(3);
    expect(mayAutoApply(st, true)).toBe(false);
  });
});

describe('once per waiting worker, over a tab session that lives for weeks', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  /**
   * One page load against a registration whose waiting worker is `waiting` (a version name or null) and which
   * has `installing`. Returns whether the page reloaded by itself. `takesOver`: does skip-waiting work?
   */
  function load(st: ReturnType<typeof memory>, state: { waiting: string | null; installing?: string | null }) {
    resetAppliedMark(st, { waiting: state.waiting as never, installing: (state.installing ?? null) as never });
    if (!state.waiting) return false;
    if (!mayAutoApply(st, true)) return false;
    markApplied(st);
    return true;
  }

  it('three successive real updates at an untouched home all apply by themselves in one tab', () => {
    const st = memory();
    let autoReloads = 0;
    for (const v of ['v2', 'v3', 'v4']) {
      // A load that finds the new version waiting applies it; skip-waiting works, so the reload ends with nothing waiting.
      if (load(st, { waiting: v })) autoReloads++;
      expect(load(st, { waiting: null })).toBe(false); // the reloaded page: v is now active
    }
    expect(autoReloads).toBe(3);
  });

  it('a worker that ignores skip-waiting gets one automatic reload, however many loads follow', () => {
    const st = memory();
    let autoReloads = 0;
    for (let i = 0; i < 10; i++) if (load(st, { waiting: 'stuck' })) autoReloads++;
    expect(autoReloads).toBe(1);
  });

  it('a third version arriving while one is stuck gets no further automatic reload (and none after reloads)', () => {
    const st = memory();
    expect(load(st, { waiting: 'v2' })).toBe(true);
    expect(load(st, { waiting: 'v2' })).toBe(false); // stuck
    expect(load(st, { waiting: 'v3' })).toBe(false); // v3 replaced it in `waiting`
    expect(load(st, { waiting: 'v3' })).toBe(false);
  });

  it('a waiting worker that shows up late (still installing at startup) does not clear the mark too early', () => {
    const st = memory();
    expect(load(st, { waiting: 'v2' })).toBe(true);
    expect(load(st, { waiting: null, installing: 'v3' })).toBe(false); // update in flight: mark kept
    expect(load(st, { waiting: 'v3' })).toBe(false); // so v3 gets the banner, not a reload
  });

  it('after a success and a quiet start, the next version applies again; a stuck one afterwards still only once', () => {
    const st = memory();
    expect(load(st, { waiting: 'v2' })).toBe(true);
    expect(load(st, { waiting: null })).toBe(false);
    expect(load(st, { waiting: 'v3' })).toBe(true);
    expect(load(st, { waiting: 'v3' })).toBe(false);
  });

  it('blocked storage never applies by itself, and resetting does not throw', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(mayAutoApply(blocked, true)).toBe(false);
    expect(() => resetAppliedMark(blocked, { waiting: null, installing: null })).not.toThrow();
    expect(() => resetAppliedMark(null, { waiting: null, installing: null })).not.toThrow();
  });
});

describe('mayApplyUpdate (the hard guard before any reload)', () => {
  const w = new FakeWorker();
  w.state = 'installed';
  const other = new FakeWorker();
  it('allows a really waiting, installed worker while another one controls the page', () => {
    expect(mayApplyUpdate(asSw(w), { waiting: asSw(w) }, { controller: asSw(other) })).toBe(true);
  });
  it('refuses when nothing is waiting, the worker is not the waiting one, it is in control, or nothing controls', () => {
    expect(mayApplyUpdate(null, { waiting: asSw(w) }, { controller: asSw(other) })).toBe(false);
    expect(mayApplyUpdate(asSw(w), null, { controller: asSw(other) })).toBe(false);
    expect(mayApplyUpdate(asSw(w), { waiting: null }, { controller: asSw(other) })).toBe(false);
    expect(mayApplyUpdate(asSw(w), { waiting: asSw(other) }, { controller: asSw(other) })).toBe(false);
    expect(mayApplyUpdate(asSw(w), { waiting: asSw(w) }, { controller: asSw(w) })).toBe(false);
    expect(mayApplyUpdate(asSw(w), { waiting: asSw(w) }, { controller: null })).toBe(false);
    const active = new FakeWorker();
    active.state = 'activated';
    expect(mayApplyUpdate(asSw(active), { waiting: asSw(active) }, { controller: asSw(other) })).toBe(false);
  });
});
