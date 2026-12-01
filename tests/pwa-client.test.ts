// Which service worker is an "update"? (#173) The first worker of a first visit must never look like one: it
// claims the page within milliseconds, and the old check ("installed while a controller exists") reloaded the
// page about 150 ms after sw.js was fetched (seen on iPad WebKit). Fakes only; the browser parts are in
// e2e/pwa.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import { mayApplyUpdate, watchRegistration } from '../src/pwa/client';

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
  it('is reported once, for an update and for a first install, and offers nothing', () => {
    for (const hadActive of [true, false]) {
      const t = setup(hadActive);
      if (hadActive) t.reg.active = new FakeWorker();
      t.watch();
      const w = new FakeWorker();
      t.reg.find(w);
      w.set('redundant');
      expect(t.failed).toHaveBeenCalledTimes(1);
      expect(t.found).not.toHaveBeenCalled();
    }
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
