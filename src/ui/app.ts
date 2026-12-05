import { Synth } from '../audio/synth';
import { installUnlock } from '../audio/unlock';
import { type DecodedCode, type Profile, ProgressCodeError, decodeProfileSections, encodeProfile, mergeImport } from '../core/codec';
import { type MasteryEvent, PARAMS, WEEKLY_GOAL, daysThisWeek, isDusty, level, recall, stripStyle } from '../core/engine';
import { codeFromHash, codeFromPasted, scannableQr, syncCodeFromHash } from '../core/progress-qr';
import type { Clef } from '../core/music';
import { type PlacementRun, MAX_ANSWERS, applyPlacement, startPlacement } from '../core/placement';
import { gentleClefs, joiningClef, openGentleStart } from '../core/gentleClef';
import { setNameItSource } from '../core/wordDecoder';
import { placementLane } from '../core/placementFlow';
import { type Session, startSession, summarize } from '../core/session';
import { SYNC_KEY, type SyncDeps, type SyncOutcome, backupProfile, joinSync, startSync } from '../core/syncClient';
import { SyncManager } from '../core/syncManager';
import { PlayGate } from '../core/playGate';
import { PLAY_KEY, PlayLock } from '../core/playLock';
import { ProfileStore, progressKeys } from '../core/profileStore';
import { restoreBackup, restoreOffer } from '../core/syncRestore';
import { keepUndoCopy, readUndoCopy, undoLoad } from '../core/undoLoad';
import {
  DEFAULT_MODE,
  type Settings,
  lanesFor,
  loadSettings,
  refreshSettings,
  requestPersistence,
  saveSettings,
  setLanes,
} from '../core/storage';
import { localStore } from '../core/safeStorage';
import { parseShare } from '../core/compose';
import { inferMenuClef, loadMenuClef, saveMenuClef } from '../core/menuClef';
import { resolveMenuSwitch } from '../core/menuSwitch';
import type { Tune } from '../core/tune';
import { renderCompose } from './compose';
import { clear, h } from './dom';
import { hasProgress, modeIcon, type UiMode } from './mode';
import { renderModeChooser } from './modeChooser';
import { renderNewMenu } from './menuNew';
import { renderPlacementOffer, renderPlacementResult } from './placementScreens';
import { modeById, registeredModes } from './modes';
import type { PlayHost, PlayShell } from './playShell';
import { renderRestoreCard } from './restoreCard';
import { renderJoinScreen, renderSyncCard } from './syncCard';
import { recordClean } from '../core/songPlay';
import { newlyUnlocked, SONGS, type Song, songUnlocked } from '../core/songs';
import { type SongScreen, renderSongLibrary, renderSongScreen } from './songs';
import { renderThemePicker } from './themePicker';
import { applyTheme } from './theme';
import { buildStamp, durabilityCard, homeBanners } from './pwa';
import { getTheme } from '../core/themes';
import { clearFx, summaryShower } from './world/fx';
import { type IconName, icon, medal } from './world/icons';
import { renderMascot, setMood } from './world/mascots';
import type { Medal } from './world/playChrome';
import { setCalm, setWorldMode } from './world/world';

const BUILD_TIME = typeof __BUILD_TIME__ === 'number' ? __BUILD_TIME__ : 0;

type Screen = 'compose' | 'home' | 'play' | 'summary' | 'map' | 'save' | 'import' | 'undo' | 'join' | 'debug' | 'theme' | 'offer' | 'placed' | 'songs' | 'song';
type ClefChoice = 'treble' | 'bass' | 'both';

const STORE = localStore();
const OFFSET_KEY = 'nrp:debug:clockOffset';
/** The screens of a game session (or a placement round): the window on one of these holds the play lock. */
const PLAY_SCREENS = ['offer', 'play', 'placed'];

const clefsFor = (c: ClefChoice): Clef[] => (c === 'both' ? ['treble', 'bass'] : [c]);
const choiceOf = (clefs: readonly Clef[]): ClefChoice => (clefs.length === 2 ? 'both' : clefs[0]!);

export class App {
  /** Every mode's learner model, by mode id (see CORE_MODES). */
  private profile: Profile;
  private readonly modes: readonly UiMode[];
  /** The mode being played (or just played, for the summary) and the clefs it was started with. */
  private active: { mode: UiMode; clefs: Clef[] } | null = null;
  private play: PlayShell | null = null;
  private settings: Settings;
  private synth = new Synth();
  private session: Session<string> | null = null;
  /** Progress shared with other tabs of this browser (#154): saves merge, replacements win. */
  private readonly ps = new ProfileStore(STORE.store);
  /** Another tab saved, and this one has not taken it up yet (it waits for a moment that is not mid-question). */
  private pendingRefresh = false;
  /** Progress was replaced in another tab while a session ran here: the session ends at its next safe point. */
  private interrupt = false;
  /** The family has already been told about that (so the later refresh does not say it again). */
  private noted = false;
  /** Numbers changed from another tab while this one showed them: repaint when this tab is looked at again (never on every answer elsewhere). */
  private viewStale = false;
  /** One window plays at a time (see playLock.ts). */
  private readonly lock: PlayLock;
  private readonly gate: PlayGate;
  /** Closes the "Play here instead?" choice, when it is showing. */
  private closeAsk: (() => void) | null = null;
  /** What the family has been told about saving (once each, until it works again). */
  private notes = new Set<string>();
  /** How to start again, for "Play here instead". */
  private lastStart: (() => void) | null = null;
  private importCode = '';
  /** Optional sync (#41): off unless the family turned it on on the Save screen. */
  private readonly sync: SyncManager;
  /** What a restore just did, shown on the Save screen until it is left. */
  private restoreNotice = '';
  private readonly syncDeps: SyncDeps;
  /** A sync code from a scanned link, waiting for the family to confirm joining it. */
  private joinCode = '';
  /** A placement round in progress (or just finished, for its result screen), and the lane it places. */
  private placing: { run: PlacementRun; lane: string; applied: boolean } | null = null;
  private readonly debug: boolean;
  /** The new home menu (#136) is the default; `?menu=old` keeps the old one on this device (#146). */
  private readonly newMenu: boolean;
  /** A tune opened from a #tune= link (read-only player on the Compose screen). */
  private sharedTune: Tune | null = null;
  /** The song on the listening screen, and its live controls. */
  private song: { song: Song; screen: SongScreen | null } | null = null;

  constructor(private root: HTMLElement) {
    this.profile = this.ps.load();
    this.settings = loadSettings(STORE.store, undefined, this.profile);
    this.synth.muted = this.settings.muted;
    setCalm(!!this.settings.calm);
    this.debug = new URLSearchParams(location.search).has('debug');
    const menu = resolveMenuSwitch(location.search, STORE.store);
    this.newMenu = menu.on;
    if (menu.cleaned !== null) history.replaceState(null, '', location.pathname + menu.cleaned + location.hash);
    this.modes = registeredModes(this.debug);
    document.addEventListener('keydown', (e) => this.onKey(e));
    installUnlock(this.synth);
    void requestPersistence();
    this.syncDeps = {
      fetch: (input, init) => fetch(input, init),
      now: () => this.now(),
      getProfile: () => this.profile,
      applyProfile: (p) => {
        this.profile = p;
        this.ps.saveAll(p);
      },
      // Not under a game, and not if sync was turned off (in this tab or another) while the round was on the wire.
      canApply: () => this.canSync() && this.sync.code !== null,
      isCurrent: () => !this.ps.isStale(),
      generation: () => this.ps.generation,
      backup: (p) => backupProfile(STORE.store, p, this.now()),
    };
    this.sync = new SyncManager({
      store: STORE.store,
      deps: this.syncDeps,
      canSync: () => this.canSync(),
      onChanged: () => {
        // Show new numbers on screens that list progress (not the Save screen: it may hold typing).
        const screen = this.root.dataset.screen;
        if (screen === 'home' || screen === 'map') this.go(screen);
      },
    });
    window.addEventListener('online', () => this.sync.request('online'));
    this.lock = new PlayLock(
      {
        ...(typeof navigator !== 'undefined' && 'locks' in navigator ? { locks: navigator.locks as never } : {}),
        store: STORE.store,
        now: () => Date.now(),
        setInterval: (fn, ms) => window.setInterval(fn, ms),
        clearInterval: (hd) => window.clearInterval(hd as number),
      },
      () => this.playTakenOver('You started playing in another window, so this practice ended here.'),
    );
    this.gate = new PlayGate(
      this.lock,
      { setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (hd) => window.clearTimeout(hd as number) },
      {
        ask: (takeOver, decline) => this.askPlayHere(takeOver, decline),
        start: () => {
          this.closeAsk?.();
          this.lastStart?.();
        },
        leave: () => this.go('home'),
      },
    );
    const watched = [...progressKeys(), 'nrp:v1:settings'];
    window.addEventListener('storage', (e) => {
      // Another tab turned sync off (or restored): follow it, so this tab never syncs a code that was turned off.
      if (e.key === null || e.key === SYNC_KEY) this.sync.reload();
      if (e.key === PLAY_KEY) this.lock.check();
      if (!STORE.persistent || e.storageArea !== window.localStorage || (e.key !== null && !watched.includes(e.key))) return;
      this.pendingRefresh = true;
      if (!this.canRefresh()) return; // go() takes it up when the screen is not mid-decision
      // Only the numbers: nothing is rebuilt under a kid who is looking at this screen (no focus jump, no moment used up).
      if (this.takeUpStorage()) this.viewStale = true;
    });
    const repaint = () => {
      if (!this.viewStale || !this.canRefresh() || document.visibilityState !== 'visible') return;
      this.viewStale = false;
      const screen = this.root.dataset.screen;
      if (screen === 'home' || screen === 'map') this.go(screen);
    };
    document.addEventListener('visibilitychange', repaint);
    window.addEventListener('focus', repaint);
    // A window that is leaving (or going into the back/forward cache) lets go of the play lock; coming back takes it again.
    window.addEventListener('pagehide', () => this.lock.release());
    window.addEventListener('pageshow', (e) => {
      if (!e.persisted || !PLAY_SCREENS.includes(this.root.dataset.screen ?? '')) return;
      // Back from the cache: if another window played meanwhile (or has the lock now), this window's session is old: end it calmly.
      void this.lock.acquire().then((r) => {
        if (r === 'busy') this.playTakenOver('You started playing in another window, so this practice ended here.');
        else if (this.ps.behind()) this.playTakenOver('Your progress was updated in another window, so this practice ended here.');
      });
    });
    this.sync.request('start');

    this.sharedTune = parseShare(location.hash);
    const linkedSync = syncCodeFromHash(location.hash);
    const linkedCode = linkedSync ? null : codeFromHash(location.hash);
    if (this.sharedTune) this.go('compose');
    else if (linkedSync) {
      this.joinCode = linkedSync;
      history.replaceState(null, '', location.pathname + location.search);
      this.go(this.sync.code === linkedSync ? 'home' : 'join');
    } else if (linkedCode) {
      this.importCode = linkedCode;
      history.replaceState(null, '', location.pathname + location.search);
      this.go('import');
    } else this.go('home');
    // The browser blocks storage (#172): the game plays from memory; say so once, kindly.
    if (!STORE.persistent) this.noteOnce('blocked', 'Your progress can’t be saved in this browser, so it will be forgotten when you close it. Try a window that isn’t private browsing, or save a progress code to keep it.');
  }

  /** Sync never swaps progress under a game, a placement round or a screen that is mid-decision. */
  private canSync(): boolean {
    return this.canRefresh() && !this.ps.isStale();
  }

  /** Not a game, a placement round or a screen that is mid-decision: progress may change under this screen. */
  private canRefresh(): boolean {
    return !['play', 'offer', 'placed', 'import', 'join', 'song', 'compose'].includes(this.root.dataset.screen ?? '');
  }

  /**
   * Fold in what other tabs saved (see ProfileStore.refresh): silently, with no toasts, medals or summary. Only on a screen
   * where nothing is mid-question. Progress that was replaced elsewhere takes over here with a short, kind note.
   * Returns whether the numbers on screen changed.
   */
  private takeUpStorage(): boolean {
    this.pendingRefresh = false;
    const outcome = this.ps.refresh(this.profile);
    const before = JSON.stringify([this.settings.muted, this.settings.calm, this.settings.theme]);
    const settingsChanged = refreshSettings(STORE.store, this.settings);
    if (settingsChanged && JSON.stringify([this.settings.muted, this.settings.calm, this.settings.theme]) !== before) {
      this.synth.muted = this.settings.muted;
      setCalm(!!this.settings.calm);
      if (this.root.dataset.screen !== 'theme') applyTheme(getTheme(this.settings.theme));
    }
    if (outcome === 'replaced') {
      if (!this.noted) this.toast('Your progress was updated from another window.', 'unlock');
      this.noted = false;
      this.interrupt = false;
    }
    if (outcome !== 'same') this.sync.resume();
    return outcome !== 'same';
  }

  private syncMessage(outcome: SyncOutcome | { kind: 'started' }): string | null {
    switch (outcome.kind) {
      case 'started':
      case 'synced':
        return null;
      case 'offline':
        return 'Couldn’t reach the sync service. Check the internet connection and try again.';
      case 'not_found':
        return 'There is no progress saved under that code. Check the words and the number, and try again.';
      case 'limited':
        return 'That was too many tries in a short time. Wait a minute and try again.';
      case 'clock':
        return 'Couldn’t check the time with the sync service, so nothing was changed. Your progress is safe on this device. Try again later.';
      case 'too_large':
        return 'Your progress is now too big to save online. Nothing is lost: it is all safe on this device. Saving online will start again after an update to the app.';
      case 'unavailable':
        return 'Sync isn’t available right now. Your progress is safe on this device. Try again later.';
      default:
        return 'Couldn’t sync just now. Your progress is safe on this device. Try again.';
    }
  }

  /** Turn sync on with a new code. Returns a message for the family on failure. */
  private async startSyncing(): Promise<string | null> {
    const out = await startSync(this.syncDeps);
    if (out.kind !== 'started') return this.syncMessage(out);
    this.sync.enable(out.code);
    return null;
  }

  /** Join a code that already exists: pull, merge, push, then remember it. Returns a message on failure. */
  private async joinSyncing(code: string): Promise<string | null> {
    const out = await joinSync(code, { ...this.syncDeps, canApply: () => true }); // the family asked for this, on a screen that is not a game
    if (out.kind !== 'synced') return this.syncMessage(out);
    this.sync.enable(code);
    if (out.changed) this.toast('Joined! Your progress is combined.', 'unlock');
    this.go('home');
    return null;
  }

  /** Save the settings (merged with what other tabs saved, see saveSettings) and apply what the merge brought in. */
  private saveSettings(): void {
    saveSettings(STORE.store, this.settings);
    this.synth.muted = this.settings.muted;
  }

  private now(): number {
    return Date.now() + Number(STORE.store.getItem(OFFSET_KEY) ?? 0);
  }

  /** Save one mode's learner model (a play screen saves after every answer; only its own mode changed). */
  private saveMode(mode: UiMode): void {
    // A running session is never changed from here: other tabs' progress goes to storage now and into memory later.
    const outcome = this.ps.saveMode(this.profile[mode.core.id]!, mode.core, this.root.dataset.screen === 'play');
    if (outcome === 'stale' && !this.interrupt) {
      // Told at once, and the session ends at its next safe point: at most this one answer is lost.
      this.interrupt = true;
      this.noted = true;
      this.showNotice('Your progress was replaced in another window, so this practice isn’t being kept. Let’s start again from there.');
    }
    // Progress that cannot be saved is said once, kindly (it stays in memory and is never written over a newer game's).
    if (outcome === 'newer') this.noteOnce('newer', 'This device has progress from a newer version of the game, so playing here isn’t being saved. Please update the game, or ask a grown-up.');
    else if (outcome === 'failed') this.noteOnce('failed', 'Your progress couldn’t be saved on this device just now. It may be full: please ask a grown-up to free up some space.');
    else if (outcome === 'saved') this.notes.delete('failed');
  }

  private noteOnce(key: string, text: string): void {
    if (this.notes.has(key)) return;
    this.notes.add(key);
    this.notice(text);
  }

  /** Notices said while a session runs wait until it is over: never over a question. */
  private queued: string[] = [];
  private notice(text: string): void {
    if (PLAY_SCREENS.includes(this.root.dataset.screen ?? '')) this.queued.push(text);
    else this.showNotice(text);
  }

  /**
   * A longer note (about 25 words): it stays until the OK is tapped, or for a reading time of at least 8 s, and is
   * announced politely (the toasts host is a polite live region). The short celebration toasts are unchanged.
   */
  private showNotice(text: string): void {
    let host = document.querySelector('.toasts');
    if (!host) document.body.append((host = h('div', { class: 'toasts', 'aria-live': 'polite' })));
    const note = h(
      'div',
      { class: 'toast toast--unlock toast--notice', 'data-testid': 'notice' },
      icon('lock', 'toast__icon'),
      h('span', {}, text),
      h('button', { class: 'secondary toast__ok', 'data-testid': 'notice-ok', onClick: () => note.remove() }, 'OK'),
    );
    host.append(note);
    const readMs = Math.max(8000, text.split(/\s+/).length * 400 + 4000);
    window.setTimeout(() => note.classList.add('toast--out'), readMs);
    window.setTimeout(() => note.remove(), readMs + 600);
  }

  /** Another window took the play lock (the family chose to play there), or progress moved on while this page was away: this session ends calmly, with what it saved. */
  private playTakenOver(note: string): void {
    if (!PLAY_SCREENS.includes(this.root.dataset.screen ?? '')) return;
    const answered = this.session && !this.placing ? summarize(this.session).total > 0 : false;
    this.go(answered ? 'summary' : 'home');
    this.showNotice(note); // after the screen changed: it is read on the summary or home, not over a question
  }

  /**
   * "You're playing in another window. Play here instead?" A real modal: the page behind is inert (and hidden from
   * screen readers), Tab stays on the two buttons, Escape is "Not now".
   */
  private askPlayHere(takeOver: () => void, decline: () => void): void {
    this.closeAsk?.();
    const before = document.activeElement as HTMLElement | null;
    this.root.setAttribute('inert', '');
    this.root.setAttribute('aria-hidden', 'true');
    const yes = h('button', { class: 'primary', 'data-testid': 'play-here' }, 'Play here instead') as HTMLButtonElement;
    const no = h('button', { class: 'secondary', 'data-testid': 'play-not-now' }, 'Not now') as HTMLButtonElement;
    const box = h(
      'div',
      { class: 'lock-ask', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Playing in another window', 'data-testid': 'play-elsewhere' },
      h('section', { class: 'card' }, h('p', {}, 'You’re playing in another window. Play here instead?'), h('div', { class: 'row' }, yes, no)),
    );
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        no.click();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const order = [yes, no].filter((b) => !b.disabled);
        const at = order.indexOf(document.activeElement as HTMLButtonElement);
        order[(at + (e.shiftKey ? order.length - 1 : 1)) % order.length]?.focus();
      }
    };
    const close = (): void => {
      document.removeEventListener('keydown', onKey, true);
      this.root.removeAttribute('inert');
      this.root.removeAttribute('aria-hidden');
      box.remove();
      this.closeAsk = null;
      if (before?.isConnected) before.focus();
    };
    this.closeAsk = close;
    document.addEventListener('keydown', onKey, true);
    yes.addEventListener('click', () => {
      yes.disabled = true;
      no.disabled = true;
      yes.textContent = 'One moment…';
      takeOver(); // the session starts here within a second, whatever the browser answers; start() closes this
    });
    no.addEventListener('click', () => {
      close();
      decline();
    });
    document.body.append(box);
    yes.focus();
  }

  /** The mode the home screen has chosen: the saved one if it is known and open, else Name It. */
  private chosenMode(): UiMode {
    const mode = modeById(this.modes, this.settings.mode);
    return mode.availability(this.profile).ok ? mode : modeById(this.modes, DEFAULT_MODE);
  }

  /** Gold and silver across every mode with progress. */
  private totalCounts(): { gold: number; silver: number } {
    const total = { gold: 0, silver: 0 };
    for (const m of this.modes) {
      const state = this.profile[m.core.id];
      if (!state) continue;
      const c = m.counts(state);
      total.gold += c.gold;
      total.silver += c.silver;
    }
    return total;
  }

  private go(screen: Screen): void {
    if (screen !== 'save') this.restoreNotice = '';
    this.play?.dispose();
    this.play = null;
    this.song?.screen?.dispose();
    if (this.song) this.song.screen = null;
    // Placement state lives only on the offer, the round and the result; any other screen drops it.
    if (screen !== 'offer' && screen !== 'play' && screen !== 'placed') this.placing = null;
    this.synth.stopAll(); // nothing keeps sounding on another screen, whatever the screen was
    clearFx();
    clear(this.root);
    this.root.dataset.screen = screen;
    delete this.root.dataset.layout;
    if ((this.pendingRefresh || this.ps.isStale()) && this.canRefresh()) this.takeUpStorage();
    if (PLAY_SCREENS.includes(screen)) this.gate.enter();
    else this.gate.exit();
    setWorldMode(screen);
    // A finished session is the moment to sync (debounced; never during a game). Leaving a game runs what waited.
    if (screen === 'summary' || screen === 'placed') this.sync.request('session-end');
    else if (this.canSync()) this.sync.resume();
    const render = {
      home: () => this.renderHome(),
      compose: () => this.renderCompose(),
      play: () => this.renderPlay(),
      summary: () => this.renderSummary(),
      map: () => this.renderMap(),
      save: () => this.renderSave(),
      import: () => this.renderImport(),
      undo: () => this.renderUndo(),
      join: () => this.renderJoin(),
      debug: () => this.renderDebug(),
      offer: () => this.renderOffer(),
      placed: () => this.renderPlaced(),
      songs: () => this.renderSongs(),
      song: () => this.renderSong(),
      theme: () =>
        renderThemePicker({
          settings: this.settings,
          save: () => {
            this.saveSettings();
            setCalm(!!this.settings.calm);
          },
          onDone: () => this.go('home'),
        }),
    }[screen];
    this.root.append(render());
    // A note never follows the child into a game (on a phone it covers the question): it is put away when a play screen
    // opens and shown again afterwards.
    if (PLAY_SCREENS.includes(screen)) {
      for (const n of document.querySelectorAll('.toast--notice')) {
        const text = n.querySelector('span')?.textContent;
        if (text && !this.queued.includes(text)) this.queued.push(text);
        n.remove();
      }
    } else if (this.queued.length > 0) for (const q of this.queued.splice(0)) this.showNotice(q);
    (this.root.querySelector('[data-autofocus]') as HTMLElement | null)?.focus();
  }

  private renderCompose(): HTMLElement {
    return renderCompose({
      name: this.profile.name,
      synth: this.synth,
      store: STORE.store,
      ...(this.sharedTune ? { shared: this.sharedTune } : {}),
      onBack: () => {
        if (this.sharedTune) history.replaceState(null, '', location.pathname + location.search);
        this.sharedTune = null;
        this.go('home');
      },
    });
  }

  // ───────────────────────── shared bits ─────────────────────────

  private muteButton(): HTMLElement {
    return h(
      'button',
      {
        class: 'icon-btn',
        'aria-label': this.settings.muted ? 'Turn sound on' : 'Turn sound off',
        'aria-pressed': String(this.settings.muted),
        onClick: (e: Event) => {
          this.settings.muted = !this.settings.muted;
          this.synth.muted = this.settings.muted;
          this.saveSettings();
          const btn = e.currentTarget as HTMLElement;
          btn.replaceChildren(icon(this.settings.muted ? 'soundOff' : 'soundOn'));
          btn.setAttribute('aria-label', this.settings.muted ? 'Turn sound on' : 'Turn sound off');
          btn.setAttribute('aria-pressed', String(this.settings.muted));
        },
      },
      icon(this.settings.muted ? 'soundOff' : 'soundOn'),
    );
  }

  private backButton(): HTMLElement {
    return h('button', { class: 'icon-btn', 'aria-label': 'Back', onClick: () => this.go('home') }, icon('back'));
  }

  private weeklyGoal(): HTMLElement {
    const days = daysThisWeek(Object.values(this.profile), this.now());
    const dots = Array.from({ length: WEEKLY_GOAL }, (_, i) =>
      h('span', { class: `dot ${i < days ? 'dot--on' : ''}`, 'aria-hidden': 'true' }),
    );
    return h(
      'div',
      { class: 'weekly', 'data-testid': 'weekly-goal' },
      h('span', { class: 'weekly__label' }, 'This week'),
      h('span', { class: 'weekly__dots' }, ...dots),
      h('span', { class: 'weekly__text' }, days >= WEEKLY_GOAL && icon('star', 'weekly__star'), days >= WEEKLY_GOAL ? `Goal met! (${days} days)` : `${days} of ${WEEKLY_GOAL} days`),
    );
  }

  private toast(text: string, kind: string): void {
    let host = document.querySelector('.toasts');
    if (!host) document.body.append((host = h('div', { class: 'toasts', 'aria-live': 'polite' })));
    const badge = kind === 'gold' || kind === 'silver' ? medal(kind, 'toast__medal') : kind === 'polish' ? icon('sparkle', 'toast__icon') : kind === 'unlock' ? icon('lock', 'toast__icon') : kind === 'clef' ? icon('note', 'toast__icon') : null;
    const t = h('div', { class: `toast toast--${kind}` }, badge, h('span', {}, text));
    host.append(t);
    window.setTimeout(() => t.classList.add('toast--out'), 2600);
    window.setTimeout(() => t.remove(), 3200);
  }

  private announce(events: MasteryEvent[]): void {
    const { mode } = this.active!;
    const key = mode.words.medal ? ` ${mode.words.medal}` : '';
    for (const e of events) {
      const label = mode.itemLabel(e.itemId);
      if (e.kind === 'silver') this.toast(`Silver${key}: ${label}!`, 'silver');
      if (e.kind === 'gold') this.toast(`Gold${key}: ${label}! You remembered it on a new day.`, 'gold');
      if (e.kind === 'polished') this.toast(`Polished: ${label}`, 'polish');
    }
    // One answer can open several items (the fast track): one toast, one screen-reader announcement.
    const unlocked = events.filter((e) => e.kind === 'unlocked');
    if (unlocked.length > 0) {
      const noun = mode.words.item;
      this.toast(
        unlocked.length === 1 ? `A new ${noun} is coming up!` : `${unlocked.length} new ${noun}s are coming up!`,
        'unlock',
      );
    }
    if (events.some((e) => e.kind === 'gold')) this.synth.fanfare(true);
    else if (events.some((e) => e.kind === 'silver')) this.synth.fanfare(false);
  }

  // ───────────────────────── home ─────────────────────────

  private renderHome(): HTMLElement {
    if (this.newMenu) return this.renderNewHome();
    const totals = this.totalCounts();
    const fresh = this.takeNewSongs();
    const theme = getTheme(document.documentElement.dataset.theme);
    const navBtn = (name: IconName, label: string, onClick: () => void, ...extra: (Node | false)[]) =>
      h('button', { class: 'secondary', onClick }, icon(name, 'btn-icon'), h('span', {}, label), ...extra);

    return h(
      'main',
      { class: 'screen home' },
      h('header', { class: 'topbar' }, h('h1', { class: 'title title--brand' }, h('span', { class: 'logo' }, icon('note')), 'Note Reader'), this.muteButton()),
      fresh.length > 0 &&
        h(
          'section',
          { class: 'card home-banner--song', 'data-testid': 'new-song', role: 'status' },
          icon('sparkle', 'title__icon'),
          h('strong', {}, fresh.length === 1 ? `New song unlocked: ${fresh[0]!.title}!` : `${fresh.length} new songs unlocked!`),
          h('button', { class: 'secondary', onClick: () => this.go('songs') }, 'See songs'),
        ),
      homeBanners({ hasProgress: Object.values(this.profile).some((s) => hasProgress(s)), onLoadCode: () => this.go('save') }),
      h(
        'div',
        { class: 'home-main' },
        h(
          'div',
          { class: 'hero' },
          h('p', { class: 'bubble' }, theme.greeting),
          renderMascot(theme.id, { mood: 'idle', alive: true, label: theme.mascot, cls: 'hero__mascot' }),
        ),
        this.renderPractice(),
      ),
      h(
        'nav',
        { class: 'home-nav' },
        navBtn('note', 'Songs', () => this.go('songs'), h('span', { class: 'pill', 'data-testid': 'songs-pill' }, `${SONGS.filter((x) => songUnlocked(x, this.profile['name'])).length}/${SONGS.length}`)),
        navBtn('star', 'My progress', () => this.go('map'), this.medalPill(totals.gold, totals.silver)),
        navBtn('save', 'Save / load progress', () => this.go('save')),
        navBtn('note', 'Compose', () => this.go('compose')),
        navBtn('palette', 'Theme', () => this.go('theme')),
        this.debug && navBtn('wrench', 'Debug', () => this.go('debug')),
      ),
    );
  }

  /** The new menu (#136): one tap starts a game; one clef switch for every clef-based game. */
  private renderNewHome(): HTMLElement {
    this.root.dataset.layout = 'menu';
    const totals = this.totalCounts();
    return renderNewMenu({
      modes: this.modes,
      profile: this.profile,
      now: this.now(),
      clef: this.menuClef(),
      onClef: (c) => saveMenuClef(STORE.store, c),
      newSongs: this.takeNewSongs().length,
      onPlay: (mode) => this.startPlay(mode),
      onSongs: () => this.go('songs'),
      onCompose: () => this.go('compose'),
      onMap: () => this.go('map'),
      onTheme: () => this.go('theme'),
      onSave: () => this.go('save'),
      onDebug: this.debug ? () => this.go('debug') : undefined,
      muteButton: () => this.muteButton(),
      weeklyGoal: () => this.weeklyGoal(),
      medalPill: () => this.medalPill(totals.gold, totals.silver),
      banners: () => homeBanners({ hasProgress: Object.values(this.profile).some((s) => hasProgress(s)), onLoadCode: () => this.go('save') }),
    });
  }

  /** The one clef switch of the new menu; until it is touched, every clef this player has used (see inferMenuClef). */
  private menuClef(): ClefChoice {
    return loadMenuClef(STORE.store, inferMenuClef(this.settings, this.profile));
  }

  /** The clefs a game starts with: the new menu's one switch for a clef-based game, else the mode's own saved choice. */
  private clefsFor(mode: UiMode): Clef[] {
    return this.newMenu && mode.lanes === 'clefs' ? clefsFor(this.menuClef()) : lanesFor(this.settings, mode.id);
  }

  /**
   * The "what do you want to practice?" card: the mode chooser, the clef picker for modes that have
   * clef lanes, and Start. Choosing redraws only this card (so a long list keeps its scroll place).
   */
  private renderPractice(): HTMLElement {
    const mode = this.chosenMode();
    const choice = choiceOf(lanesFor(this.settings, mode.id));
    const refresh = (focus: string) => {
      const next = this.renderPractice();
      practice.replaceWith(next);
      next.querySelector<HTMLElement>(focus)?.focus();
    };
    const clefBtn = (c: ClefChoice, label: string) =>
      h(
        'button',
        {
          class: `seg ${choice === c ? 'seg--on' : ''}`,
          'aria-pressed': String(choice === c),
          'data-clef': c,
          onClick: () => {
            setLanes(this.settings, mode.id, clefsFor(c));
            this.saveSettings();
            refresh(`[data-clef="${c}"]`);
          },
        },
        label,
      );

    const practice = h(
      'section',
      { class: 'card practice' },
      this.weeklyGoal(),
      h('h2', {}, 'What do you want to practice?'),
      renderModeChooser({
        modes: this.modes,
        profile: this.profile,
        selected: mode.id,
        onSelect: (id) => {
          this.settings.mode = id;
          this.saveSettings();
          refresh(`[data-mode="${id}"]`);
        },
      }),
      h(
        'div',
        { class: 'practice__go' },
        h('span', { class: 'practice__picked' }, mode.title),
        mode.lanes === 'clefs' && h('div', { class: 'segmented', role: 'group', 'aria-label': 'Clef' }, clefBtn('treble', 'Treble'), clefBtn('bass', 'Bass'), clefBtn('both', 'Both')),
        h('button', { class: 'primary big start', 'data-autofocus': true, onClick: () => this.startPlay(mode) }, h('span', {}, 'Start'), icon('play', 'btn-icon')),
      ),
    );
    return practice;
  }

  /** Songs that opened since the kid last saw the home screen: told once, then recorded so it never repeats. */
  private takeNewSongs(): Song[] {
    const fresh = newlyUnlocked(this.profile['name'], this.settings.songsSeen);
    if (fresh.length > 0) {
      this.settings.songsSeen = [...(this.settings.songsSeen ?? []), ...fresh.map((x) => x.id)];
      this.saveSettings();
    }
    return fresh;
  }

  // ───────────────────────── songs (#51) ─────────────────────────

  private renderSongs(): HTMLElement {
    return renderSongLibrary({
      name: this.profile['name'],
      onOpen: (song) => {
        this.song = { song, screen: null };
        this.go('song');
      },
      onBack: () => this.go('home'),
      muteButton: () => this.muteButton(),
    });
  }

  private renderSong(): HTMLElement {
    const screen = renderSongScreen({ song: this.song!.song, synth: this.synth, onBack: () => this.go('songs'),
      muteButton: () => this.muteButton(),
      // Only a remembered clean play (per device, in Settings): no engine, medal or goal is touched (D10-D14).
      onClean: (id) => {
        const r = recordClean(this.settings.songsClean, id);
        this.settings.songsClean = r.played;
        this.saveSettings();
        return r.first;
      },
    });
    this.song!.screen = screen;
    return screen.el;
  }

  private medalPill(gold: number, silver: number): HTMLElement {
    return h(
      'span',
      { class: 'pill', 'aria-label': `${gold} gold, ${silver} silver` },
      medal('gold', 'pill__medal'),
      String(gold),
      medal('silver', 'pill__medal'),
      String(silver),
    );
  }

  // ───────────────────────── play ─────────────────────────

  /** Start practice. A mode that opts in offers placement first, on a lane with no progress only. */
  private startPlay(mode: UiMode, offer = true, offerBoth = false): void {
    this.synth.unlock();
    this.lastStart = () => this.startPlay(mode, offer, offerBoth);
    this.interrupt = false;
    this.takeUpStorage(); // start from the newest progress, whichever tab earned it (a session is not running yet)
    // Both starts gently (#137): the clefs practiced now come from progress; an explicit Treble or Bass is used as chosen.
    // `chosen` is the new menu's one clef switch for a clef-based game (else the mode's own saved choice).
    const chosen = this.clefsFor(mode);
    const state = this.profile[mode.core.id];
    const clefs = mode.lanes ? gentleClefs(chosen, mode.core.engine.set, state, this.profile['name']) : chosen;
    const joining = mode.lanes ? joiningClef(chosen, mode.core.engine.set, state, this.profile['name']) : null;
    this.active = { mode, clefs };
    this.placing = null;
    const lane = offer && mode.placement ? placementLane(mode.core.engine, this.profile[mode.core.id], mode.groups(offerBoth ? chosen : clefs, this.profile)) : null;
    if (lane) {
      this.placing = { run: startPlacement(mode.core.engine, lane), lane, applied: false };
      return this.go('offer');
    }
    // One clef alone (chosen, or Both starting gently): open its first five notes (D104, #141); a fresh lane only.
    if (mode.lanes && clefs.length === 1 && state) {
      setNameItSource(() => this.profile['name']); // Word Decoder's gate reads Name It; its play screen sets this only later
      openGentleStart(mode.core.engine.set, state, clefs[0]!);
      setNameItSource(null);
    }
    // Sound off: the by-ear lanes are left out (they cannot be answered without sound, and a blind guess teaches nothing).
    // A mode that is ear all the way (Echo) keeps its lane and says so on screen.
    const lanes = mode.groups(clefs, this.profile);
    const silent = this.settings.muted ? lanes.filter((g) => !mode.earGroups.includes(g)) : lanes;
    this.session = startSession(silent.length > 0 ? silent : lanes, undefined, mode.session);
    this.go('play');
    // The other clef joins: a kind heads-up in the usual toast style (not a reward), once per clef per mode, shown
    // right away so it is up before the first question and never lands in the middle of an answer.
    const seenKey = joining && `${mode.id}:${joining}`;
    if (joining && seenKey && !this.settings.clefsSeen?.includes(seenKey)) {
      this.settings.clefsSeen = [...(this.settings.clefsSeen ?? []), seenKey];
      this.saveSettings();
      this.toast(`${joining === 'bass' ? 'Bass' : 'Treble'} clef notes are joining in!`, 'clef');
    }
  }

  private renderPlay(): HTMLElement {
    const { mode } = this.active!;
    const host: PlayHost = {
      session: this.session!,
      state: this.profile[mode.core.id]!,
      now: () => this.now(),
      save: () => this.saveMode(mode),
      interrupted: () => this.interrupt,
      announce: (events: MasteryEvent[]) => this.announce(events),
      muteButton: () => this.muteButton(),
      quit: () => this.go('home'),
      finish: () => this.go('summary'),
      stopSound: () => this.synth.stopAll(),
      audioPendingMs: () => this.synth.pendingMs(),
      isMuted: () => this.synth.muted,
      fadeSound: (ms) => this.synth.stopAll(ms),
      fadeAskSound: (ms) => this.synth.fadeAsk(ms),
    };
    if (this.placing && !this.placing.applied) host.placement = { run: this.placing.run, done: () => this.finishPlacement() };
    this.play = mode.createPlay(host, { synth: this.synth, profile: this.profile });
    return this.play.render();
  }

  // ───────────────────────── placement ─────────────────────────

  private renderOffer(): HTMLElement {
    const { mode } = this.active!;
    return renderPlacementOffer({
      mode,
      lane: this.placing!.lane,
      onBack: () => this.go('home'),
      onBegin: () => this.startPlay(mode, false),
      // The round is the play screen with the run attached; nothing is saved until it finishes.
      onPlace: () => {
        this.session = startSession([this.placing!.lane], MAX_ANSWERS, mode.session);
        this.go('play');
      },
    });
  }

  /** The round is over: open the lane up to where the kid placed, then show where they start. */
  private finishPlacement(): void {
    const { mode } = this.active!;
    applyPlacement(mode.core.engine, this.profile[mode.core.id]!, this.placing!.run);
    this.saveMode(mode);
    this.placing!.applied = true;
    this.go('placed');
  }

  private renderPlaced(): HTMLElement {
    const { mode } = this.active!;
    const { run } = this.placing!;
    // A kid placed past the first notes may read the other clef too: offer it right away (only matters for Both).
    return renderPlacementResult({ mode, run, onGo: () => this.startPlay(mode, run.lo >= PARAMS.initialUnlock, true) });
  }

  private onKey(e: KeyboardEvent): void {
    this.play?.onKey(e);
  }

  // ───────────────────────── summary ─────────────────────────

  private renderSummary(): HTMLElement {
    const s = summarize(this.session!);
    const list = (title: string, ids: string[], kind: 'gold' | 'silver' | 'polish') =>
      ids.length > 0 &&
      h(
        'div',
        { class: `achv achv--${kind}` },
        h('h3', {}, kind === 'polish' ? icon('sparkle', 'achv__icon') : medal(kind, 'achv__icon'), title),
        h('ul', { class: 'chips' }, ...[...new Set(ids)].map((id) => h('li', { class: `chip chip--${kind}` }, mode.itemLabel(id)))),
      );
    const anything = s.newGold.length + s.newSilver.length + s.polished.length > 0;
    const big: Medal = s.newGold.length ? 'gold' : s.newSilver.length ? 'silver' : null;
    const { mode, clefs } = this.active!;
    const keys = mode.words.medal ? ` ${mode.words.medal}s` : '';
    const theme = getTheme(document.documentElement.dataset.theme);
    const mascot = renderMascot(theme.id, { mood: 'happy', alive: true, cls: 'summary__mascot' });
    // Celebrate in proportion to real progress: confetti and a cheer only for new silver/gold (D12).
    requestAnimationFrame(() => {
      if (!mascot.isConnected) return;
      if (big) {
        setMood(mascot, 'cheer');
        summaryShower(big);
      } else setMood(mascot, 'happy');
    });
    return h(
      'main',
      { class: 'screen summary' },
      h('header', { class: 'topbar' }, h('h1', { class: 'title' }, 'Nice practice!'), this.muteButton()),
      h(
        'section',
        { class: `card summary-hero${big ? ` summary-hero--${big}` : ''}` },
        h('div', { class: 'summary-hero__art', 'aria-hidden': 'true' }, h('div', { class: 'summary-hero__rays' }), mascot),
        h(
          'div',
          { class: 'summary-hero__text' },
          h('p', { class: 'big-stat', 'data-testid': 'score' }, `${s.correct} of ${s.total} right`),
          anything
            ? h('div', { class: 'achvs' }, list(`New gold${keys}`, s.newGold, 'gold'), list(`New silver${keys}`, s.newSilver, 'silver'), list('Polished', s.polished, 'polish'))
            : h('p', { class: 'muted' }, mode.words.encourage),
          s.unlocked.length > 0 &&
            h('p', { class: 'unlocked' }, icon('lock', 'unlocked__icon'), `You unlocked ${s.unlocked.length} new ${mode.words.item}${s.unlocked.length > 1 ? 's' : ''}.`),
        ),
      ),
      h('section', { class: 'card card--slim' }, this.weeklyGoal()),
      h('section', { class: 'card' }, mode.renderMap(this.profile[mode.core.id]!, this.now(), { lanes: mode.lanes ? clefs : undefined })),
      h(
        'nav',
        { class: 'row' },
        h('button', { class: 'primary big', 'data-autofocus': true, onClick: () => this.startPlay(mode) }, 'Play again'),
        h('button', { class: 'secondary', onClick: () => this.go('home') }, 'Home'),
      ),
    );
  }

  // ───────────────────────── my progress ─────────────────────────

  /** One section per mode the kid has played, each drawing that mode's own map. */
  private renderMap(): HTMLElement {
    const now = this.now();
    const played = this.modes.filter((m) => hasProgress(this.profile[m.core.id]));
    return h(
      'main',
      { class: 'screen map' },
      h(
        'header',
        { class: 'topbar' },
        this.backButton(),
        h('h1', { class: 'title' }, icon('star', 'title__icon'), 'My progress'),
        renderMascot(getTheme(document.documentElement.dataset.theme).id, { mood: 'happy', alive: true, cls: 'topbar__mascot' }),
      ),
      ...played.map((m) => {
        const c = m.counts(this.profile[m.core.id]!);
        return h(
          'section',
          { class: 'card', 'data-mode': m.id },
          h('h2', { class: 'map-head' }, modeIcon(m, 'title__icon'), h('span', {}, m.title), this.medalPill(c.gold, c.silver)),
          m.renderMap(this.profile[m.core.id]!, now, { legend: true }),
        );
      }),
      played.length === 0 && h('section', { class: 'card' }, h('p', { class: 'muted' }, 'Play a game and your progress will show up here!')),
    );
  }

  // ───────────────────────── save / load ─────────────────────────

  private renderSave(): HTMLElement {
    const code = encodeProfile(this.profile, this.now());
    // `nrp:debug:qrBudget` (a character count) lets tests exercise the too-big case without a giant profile.
    const debugBudget = Number(STORE.store.getItem('nrp:debug:qrBudget'));
    const qr = scannableQr(`${location.origin}${location.pathname}`, code, debugBudget > 0 ? debugBudget : undefined);
    const qrHost = qr
      ? h('div', { class: 'qr', 'aria-label': 'QR code with your progress' })
      : h(
          'p',
          { class: 'qr-fallback', 'data-testid': 'qr-fallback' },
          'Wow, you have lots of progress! It is too big for a picture code, so copy the code below instead.',
        );
    if (qr) qrHost.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });

    const msg = h('p', { class: 'msg', 'aria-live': 'polite' });
    const input = h('textarea', { class: 'code-input', rows: 3, placeholder: 'Paste a progress code here', 'aria-label': 'Progress code to load' }) as HTMLTextAreaElement;

    return h(
      'main',
      { class: 'screen save' },
      h('header', { class: 'topbar' }, this.backButton(), h('h1', { class: 'title' }, icon('save', 'title__icon'), 'Save / load')),
      durabilityCard(),
      renderSyncCard({
        manager: this.sync,
        appUrl: `${location.origin}${location.pathname}`,
        now: () => this.now(),
        start: () => this.startSyncing(),
        join: (code) => this.joinSyncing(code),
      }),
      renderRestoreCard({
        offer: () => restoreOffer(STORE.store, this.profile, this.now(), BUILD_TIME),
        syncOn: () => this.sync.code !== null,
        now: () => this.now(),
        restore: () => this.restoreSyncBackup(),
        notice: this.restoreNotice,
        done: (message) => {
          this.restoreNotice = message;
          this.go('save');
        },
      }),
      this.renderUndoCard(),
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Move your progress to another device'),
        h('p', { class: 'muted' }, 'Your progress is saved on this device. To continue on another one, scan the picture code with its camera, or copy the code below.'),
        h('p', { class: 'qr-label', 'data-testid': 'progress-qr-label' }, 'Progress code (a one-time copy of your progress)'),
        qrHost,
        h('textarea', { class: 'code-output', readonly: true, rows: 3, 'aria-label': 'Your progress code', 'data-testid': 'progress-code', value: code }),
        h(
          'button',
          {
            class: 'secondary',
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(code);
                msg.textContent = 'Copied!';
              } catch {
                msg.textContent = 'Select the code above and copy it.';
              }
            },
          },
          'Copy code',
        ),
        msg,
      ),
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Load progress from another device'),
        input,
        h(
          'button',
          {
            class: 'secondary',
            onClick: () => {
              this.importCode = codeFromPasted(input.value);
              if (this.importCode) this.go('import');
            },
          },
          'Load…',
        ),
      ),
      buildStamp(),
    );
  }

  /** Put back the progress from before the last sync (#138), all or nothing. Sync goes off first: on, it would merge straight back. */
  private restoreSyncBackup(): { ok: boolean; message: string } {
    this.takeUpStorage(); // the copy kept first is of what all tabs saved, not just this one
    const out = restoreBackup(STORE.store, this.profile, this.now(), BUILD_TIME, {
      syncOff: () => this.sync.disable(),
      syncReload: () => this.sync.reload(),
      commit: (p) => {
        this.profile = p;
        this.ps.adoptGeneration();
      },
    });
    switch (out.kind) {
      case 'restored':
        return {
          ok: true,
          message: `Restored.${out.syncWasOn ? ' Sync is now off on this device.' : ''} If you turn sync on again, it merges the online progress back in, which largely undoes this restore and replaces the undo copy. To switch back first, use this same button.`,
        };
      case 'failed':
        return { ok: false, message: 'Sorry, that could not be restored, so nothing was changed. Your progress and your sync settings are as they were.' };
      case 'stuck':
        return { ok: false, message: 'Sorry, that could not be restored, and this device is too full to put everything back exactly. The progress you see here is what you had before. Please free up some space on this device (delete photos or apps), then try again.' };
      case 'same':
        return { ok: false, message: 'That copy is the same as your progress now, so nothing changed.' };
      default:
        return { ok: false, message: 'That copy could not be used, so nothing was changed. Your progress is safe on this device.' };
    }
  }

  private undoDate(at: number): string {
    return new Date(at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  }

  /** "Loaded by mistake?" on Save / load, only while a current undo copy exists (#186). */
  private renderUndoCard(): HTMLElement | null {
    const copy = readUndoCopy(localStorage, this.profile, this.now());
    if (!copy) return null;
    return h(
      'section',
      { class: 'card card--slim', 'data-testid': 'undo-card' },
      h('h2', {}, 'Loaded by mistake?'),
      h('p', { class: 'muted' }, `Undo the load. It puts back what was here before, from ${this.undoDate(copy.at)}.`),
      h('button', { class: 'secondary', 'data-testid': 'undo-start', onClick: () => this.go('undo') }, 'Undo the load…'),
    );
  }

  private renderUndo(): HTMLElement {
    const copy = readUndoCopy(localStorage, this.profile, this.now());
    const back = h('button', { class: 'secondary', 'data-testid': 'undo-cancel', onClick: () => this.go('save') }, 'Cancel');
    if (!copy) {
      return h(
        'main',
        { class: 'screen import' },
        h('header', { class: 'topbar' }, h('h1', { class: 'title' }, icon('save', 'title__icon'), 'Undo the load')),
        h('section', { class: 'card' }, h('p', { 'data-testid': 'undo-none' }, 'There is nothing to undo any more.'), back),
      );
    }
    const ms = this.modes.filter((m) => copy.decoded.present.includes(m.core.id));
    const lower = ms.filter((m) => {
      const c = m.counts(copy.decoded.profile[m.core.id]!);
      const d = m.counts(this.profile[m.core.id]!);
      return c.gold < d.gold || (c.gold === d.gold && c.silver < d.silver);
    });
    return h(
      'main',
      { class: 'screen import' },
      h('header', { class: 'topbar' }, h('h1', { class: 'title' }, icon('save', 'title__icon'), 'Undo the load')),
      h(
        'section',
        { class: 'card' },
        h('p', {}, `This puts back the progress that was here before the load, from ${this.undoDate(copy.at)}:`),
        h(
          'ul',
          { class: 'import-modes', 'data-testid': 'undo-modes' },
          ...ms.map((m) => {
            const c = m.counts(copy.decoded.profile[m.core.id]!);
            return h('li', { 'data-mode': m.id }, `${m.title}: 🥇 ${c.gold} gold and 🥈 ${c.silver} silver`);
          }),
        ),
        h('p', { class: 'warn', 'data-testid': 'undo-effect' }, `This swaps your ${ms.map((m) => m.title).join(' and ')} progress for that. Anything you practiced since the load in ${ms.length > 1 ? 'those games' : 'that game'} goes away.`),
        ...lower.map((m) => {
          const c = m.counts(copy.decoded.profile[m.core.id]!);
          const d = m.counts(this.profile[m.core.id]!);
          return h('p', { class: 'muted', 'data-testid': 'undo-less', 'data-mode': m.id }, `Careful: that copy has ${c.gold} gold and ${c.silver} silver in ${m.title}; this device has ${d.gold} and ${d.silver}.`);
        }),
        lower.length > 0 && this.sync.code !== null
          ? h('p', { class: 'muted', 'data-testid': 'undo-sync-note' }, 'Sync is on: the next sync brings back any higher levels already saved with your sync code, because sync never lowers a level.')
          : null,
        h('p', { class: 'muted' }, 'You can only undo once. To use the loaded progress again, load its code again.'),
        h(
          'div',
          { class: 'row' },
          h(
            'button',
            {
              class: 'primary',
              'data-testid': 'undo-confirm',
              onClick: () => {
                this.takeUpStorage();
                const out = undoLoad(localStorage, this.ps, this.profile, this.now());
                if (out.kind === 'undone') {
                  this.profile = out.profile;
                  this.toast('Undone: your earlier progress is back.', 'unlock');
                  this.go('home');
                } else {
                  this.toast(out.kind === 'none' ? 'There is nothing to undo any more.' : 'Couldn’t undo just now. Your progress is safe. Please try again.', 'unlock');
                  this.go('save');
                }
              },
            },
            'Yes, undo the load',
          ),
          back,
        ),
      ),
    );
  }

  private renderJoin(): HTMLElement {
    return renderJoinScreen({
      code: this.joinCode,
      switching: this.sync.code !== null && this.sync.code !== this.joinCode,
      join: (code) => this.joinSyncing(code),
      cancel: () => this.go('home'),
    });
  }

  private renderImport(): HTMLElement {
    let incoming: DecodedCode | null = null;
    let error = '';
    try {
      incoming = decodeProfileSections(this.importCode, this.now());
    } catch (e) {
      error = e instanceof ProgressCodeError ? e.message : 'That code didn’t work.';
    }
    // The modes this code carries progress for (a mode the kid never played has no section).
    const inCode = incoming ? this.modes.filter((m) => incoming!.present.includes(m.core.id)) : [];
    const kept = this.modes.filter((m) => !inCode.includes(m) && hasProgress(this.profile[m.core.id]));
    const names = (ms: readonly UiMode[]) => ms.map((m) => m.title).reduce((a, t, i, all) => (i === 0 ? t : `${a}${i === all.length - 1 ? ' and ' : ', '}${t}`), '');
    const swaps = inCode.filter((m) => hasProgress(this.profile[m.core.id]));
    const adds = inCode.filter((m) => !swaps.includes(m));
    const effect = [
      swaps.length > 0 ? `This swaps your ${names(swaps)} progress for the one in the code.` : '',
      adds.length > 0 ? `This adds ${names(adds)}.` : '',
      kept.length > 0 ? `Your ${names(kept)} progress stays.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    const lessThanDevice = swaps.filter((m) => {
      const c = m.counts(incoming!.profile[m.core.id]!);
      const d = m.counts(this.profile[m.core.id]!);
      return c.gold < d.gold || (c.gold === d.gold && c.silver < d.silver);
    });
    return h(
      'main',
      { class: 'screen import' },
      h('header', { class: 'topbar' }, h('h1', { class: 'title' }, icon('save', 'title__icon'), 'Load progress')),
      h(
        'section',
        { class: 'card' },
        incoming
          ? h(
              'div',
              {},
              h('p', {}, inCode.length > 0 ? 'This code has progress in:' : 'This code has no progress in it yet.'),
              h(
                'ul',
                { class: 'import-modes', 'data-testid': 'import-modes' },
                ...inCode.map((m) => {
                  const c = m.counts(incoming!.profile[m.core.id]!);
                  return h('li', { 'data-mode': m.id }, `${m.title}: 🥇 ${c.gold} gold and 🥈 ${c.silver} silver`);
                }),
              ),
              inCode.length > 0
                ? h('p', { class: 'warn', 'data-testid': 'import-effect' }, effect)
                : h('p', { class: 'muted', 'data-testid': 'import-effect' }, incoming.unreadable > 0 ? 'This code is from a newer version of the game, so this version can’t read it yet.' : 'Nothing on this device would change.'),
              ...lessThanDevice.map((m) => {
                const c = m.counts(incoming!.profile[m.core.id]!);
                const d = m.counts(this.profile[m.core.id]!);
                return h('p', { class: 'muted', 'data-testid': 'import-less', 'data-mode': m.id }, `Careful: this code has ${c.gold} gold and ${c.silver} silver in ${m.title}; this device has ${d.gold} and ${d.silver}.`);
              }),
              lessThanDevice.length > 0 && this.sync.code !== null
                ? h('p', { class: 'muted', 'data-testid': 'import-sync-note' }, 'Sync is on: the next sync brings back any higher levels already saved with your sync code, because sync never lowers a level.')
                : null,
              h(
                'div',
                { class: 'row' },
                inCode.length > 0 &&
                h(
                  'button',
                  {
                    class: 'primary',
                    'data-testid': 'confirm-import',
                    onClick: () => {
                      // Loading a code replaces those modes on purpose: it must win over other tabs, not be merged with them.
                      this.takeUpStorage();
                      const before = this.profile;
                      const next = mergeImport(this.profile, incoming!);
                      if (this.ps.replace(next, incoming!.present) !== 'replaced') {
                        this.toast('Couldn’t load that just now. Your progress is safe. Please try again.', 'unlock');
                        return;
                      }
                      // What the load replaced is kept for a week (or until the next load) so a mistaken load can be undone (#186).
                      keepUndoCopy(localStorage, before, swaps.map((m) => m.core.id), this.ps.generation, this.now());
                      this.profile = next;
                      this.toast(inCode.length > 0 ? `Progress loaded: ${inCode.map((m) => m.title).join(', ')}` : 'Progress loaded!', 'unlock');
                      this.go('home');
                    },
                  },
                  'Load this progress',
                ),
                h('button', { class: 'secondary', onClick: () => this.go('home') }, 'Cancel'),
              ),
            )
          : h('div', {}, h('p', { class: 'warn', 'data-testid': 'import-error' }, error), h('button', { class: 'secondary', onClick: () => this.go('save') }, 'Back')),
      ),
    );
  }

  // ───────────────────────── debug (adults) ─────────────────────────

  private renderDebug(): HTMLElement {
    const now = this.now();
    const offsetDays = Number(STORE.store.getItem(OFFSET_KEY) ?? 0) / 86_400_000;
    const played = this.modes.filter((m) => this.profile[m.core.id]);
    const entries = played.flatMap((m) => m.core.engine.set.items.map((i) => [i.id, this.profile[m.core.id]!.items[i.id]!] as const));
    const rows = entries.map(([label, it]) => {
      return h(
        'tr',
        { class: it.unlocked ? '' : 'dim' },
        h('td', {}, label),
        h('td', {}, level(it)),
        h('td', {}, recall(it, now).toFixed(2)),
        h('td', {}, it.m.toFixed(2)),
        h('td', {}, it.s.toFixed(1)),
        h('td', {}, `${it.c}/${it.n}`),
        h('td', {}, it.rt ? Math.round(it.rt) : '–'),
        h('td', {}, isDusty(it, now) ? 'dusty' : ''),
      );
    });
    const confusions = played
      .flatMap((m) => Object.entries(this.profile[m.core.id]!.confusions).map(([k, v]) => [m, k, v] as const))
      .sort((a, b) => b[2] - a[2])
      .slice(0, 12)
      .map(([m, k, v]) => {
        const [id, ans] = k.split('>');
        return `${m.itemLabel(id!)} → answered ${stripStyle(ans ?? '')} ×${v}`;
      });
    const shift = (days: number) => () => {
      STORE.store.setItem(OFFSET_KEY, String((offsetDays + days) * 86_400_000));
      this.go('debug');
    };
    return h(
      'main',
      { class: 'screen debug' },
      h('header', { class: 'topbar' }, this.backButton(), h('h1', { class: 'title' }, icon('wrench', 'title__icon'), 'Learner model')),
      h(
        'section',
        { class: 'card' },
        h('p', {}, `Personal speed baseline: ${played.map((m) => `${m.title} ${Math.round(this.profile[m.core.id]!.rtBaseline)} ms`).join(', ')} · Clock offset: ${offsetDays} day(s)`),
        h(
          'div',
          { class: 'row' },
          h('button', { class: 'secondary', onClick: shift(1) }, '⏩ +1 day'),
          h('button', { class: 'secondary', onClick: shift(7) }, '⏩ +7 days'),
          h('button', { class: 'secondary', onClick: shift(-offsetDays) }, 'Reset clock'),
          h(
            'button',
            {
              class: 'secondary danger',
              onClick: () => {
                this.ps.reset();
                this.profile = this.ps.load();
                this.go('debug');
              },
            },
            'Reset progress',
          ),
        ),
      ),
      h(
        'section',
        { class: 'card' },
        h(
          'table',
          { class: 'model' },
          h('thead', {}, h('tr', {}, ...['Item', 'Level', 'Recall now', 'Logit', 'Stability h', 'Right/Seen', 'Avg ms', ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, ...rows),
        ),
      ),
      h('section', { class: 'card' }, h('h2', {}, 'Confusions'), confusions.length ? h('ul', {}, ...confusions.map((c) => h('li', {}, c))) : h('p', { class: 'muted' }, 'None yet.')),
    );
  }
}
