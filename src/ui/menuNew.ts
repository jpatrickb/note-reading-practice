// The new home menu (#136): every game on one screen, in five labelled categories drawn as scenery, and
// ONE TAP on an open game starts it (no start panel). It is the default home screen; `?menu=old` brings the
// old one back for now (src/core/menuSwitch.ts).
//
// What it decides: the tiles, their notes (why a game is locked, a suggestion, "Start here"), the clef
// switch, the "Coming up" / "Almost yours" strip. What it does NOT decide: how a game starts. The app does that
// (`onPlay`), so placement offers, sessions and saving behave exactly as they do from the old menu.
//
// Safety rules:
//  - A tap starts a game exactly once, and the clicks that follow it (a double tap) are swallowed for a
//    moment, so the second tap can never answer the first question of the game it just opened.
//  - Only `click` starts a game, so a scroll or a swipe never does.
//  - A locked game stays on screen with its reason, is announced, and does nothing (like a locked piano key, D75).

import type { Profile } from '../core/codec';
import { MODE_GROUPS, type UiMode, modeIcon } from './mode';
import { type ClefChoice, CLEF_CHOICES, clefBlockedReason, clefsOfChoice } from '../core/menuClef';
import { closestUnlocks } from '../core/menuUnlocks';
import { hasEarned, isNewPlayer, suggest } from '../core/menuSuggest';
import { SONGS, songUnlocked } from '../core/songs';
import type { Clef } from '../core/music';
import { h } from './dom';
import { GAME_ICONS, GROUP_ICONS, GROUP_TITLES, HILLS, LOCK_PATH, ORNAMENTS, ORNAMENT_SPOTS, ornamentSvg, strokeIcon } from './menuArt';
import { getTheme } from '../core/themes';
import { renderMascot } from './world/mascots';
import { icon } from './world/icons';
import './menuNew.css';

export interface NewMenuOptions {
  modes: readonly UiMode[];
  profile: Profile;
  now: number;
  /** The chosen clef (Treble / Bass / Both), and how to remember a new choice. */
  clef: ClefChoice;
  onClef(choice: ClefChoice): void;
  /** A song or more just opened (told once): the Songs tile wears a small badge. */
  newSongs: number;
  /** Start a game. Called once per tap. */
  onPlay(mode: UiMode): void;
  onSongs(): void;
  onCompose(): void;
  onMap(): void;
  onTheme(): void;
  onSave(): void;
  onDebug?: (() => void) | undefined;
  /** Made fresh on every draw (they hold state: the sound toggle, this week's dots). */
  muteButton(): HTMLElement;
  weeklyGoal(): HTMLElement;
  medalPill(): HTMLElement;
  banners(): HTMLElement;
}

interface Tile {
  id: string;
  title: string;
  /** The sentence a screen reader hears after the name. */
  blurb: string;
  path: string;
  /** Visible words under the name: a reason, a suggestion, "Start here", a count. */
  note: string;
  /** Short word for a small screen's corner chip: "Review", "New", "Start here". */
  chip: string;
  kind: 'open' | 'locked' | 'review' | 'fresh' | 'start';
  /** What a tap does; absent for a locked tile. */
  go?: () => void;
}

const BLOCK_MS = 300;

/** After a start, swallow the taps that are still on their way (a double tap) so they hit nothing on the new screen. */
function swallowTaps(ms = BLOCK_MS): void {
  const until = performance.now() + ms;
  const kinds = ['click', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend'];
  const stop = (e: Event) => {
    if (performance.now() >= until) return;
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  };
  for (const k of kinds) document.addEventListener(k, stop, true);
  // Tests wait for this to go (e2e/support/menu.ts), so they never tap into the swallowed moment.
  document.documentElement.dataset.tapsHeld = 'true';
  window.setTimeout(() => {
    for (const k of kinds) document.removeEventListener(k, stop, true);
    delete document.documentElement.dataset.tapsHeld;
  }, ms + 30);
}

export function renderNewMenu(opts: NewMenuOptions): HTMLElement {
  const { modes, profile, clef } = opts;
  const clefs = clefsOfChoice(clef);
  const theme = getTheme(document.documentElement.dataset.theme);
  const newPlayer = isNewPlayer(profile);
  let started = false;
  let hintTimer = 0;

  const say = (text: string) => {
    hint.textContent = text;
    strip.dataset.hint = 'true';
    window.clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => {
      hint.textContent = '';
      delete strip.dataset.hint;
    }, 5000);
  };
  const once = (go: () => void) => () => {
    if (started) return;
    started = true;
    swallowTaps();
    go();
  };

  // ── the tiles ──
  const playable = (m: UiMode) => m.availability(profile).ok && !blockedIn(m);
  const open = (m: UiMode): Clef[] => (m.lanes === 'clefs' ? (['treble', 'bass'] as Clef[]).filter((c) => m.clefOpen(profile, c)) : []);
  const blockedIn = (m: UiMode): string | null => (m.lanes === 'clefs' && m.availability(profile).ok ? clefBlockedReason(clefs, open(m)) : null);
  const picks = suggest(
    modes.map((m) => ({ id: m.core.id, playable: playable(m) })),
    profile,
    opts.now,
  );

  const gameTile = (m: UiMode): Tile => {
    const avail = m.availability(profile);
    const blocked = blockedIn(m);
    const base = { id: m.id, title: m.title, blurb: m.blurb, path: GAME_ICONS[m.id] ?? '' };
    if (!avail.ok) return { ...base, note: avail.reason, chip: '', kind: 'locked' };
    if (blocked) return { ...base, note: blocked, chip: '', kind: 'locked' };
    const go = once(() => opts.onPlay(m));
    if (newPlayer && m.id === 'name') return { ...base, note: 'Start here', chip: 'Start here', kind: 'start', go };
    if (picks.review === m.core.id) return { ...base, note: 'Good one to review', chip: 'Review', kind: 'review', go };
    if (picks.fresh === m.core.id) return { ...base, note: 'Something new', chip: 'New', kind: 'fresh', go };
    return { ...base, note: '', chip: '', kind: 'open', go };
  };
  const songsOpen = SONGS.filter((s) => songUnlocked(s, profile['name'])).length;
  const songsNote = opts.newSongs > 0 ? (opts.newSongs === 1 ? 'New song!' : `${opts.newSongs} new songs!`) : `${songsOpen} of ${SONGS.length} open`;
  const fixed: Record<string, Tile[]> = {
    music: [
      { id: 'songs', title: 'Songs', blurb: 'Listen and play along', path: GAME_ICONS['songs']!, note: songsNote, chip: opts.newSongs > 0 ? 'New!' : '', kind: 'open', go: once(opts.onSongs) },
      { id: 'compose', title: 'Compose', blurb: 'Write your own tune', path: GAME_ICONS['compose']!, note: '', chip: '', kind: 'open', go: once(opts.onCompose) },
    ],
  };

  const rows = MODE_GROUPS.map((g) => {
    const tiles = [...(fixed[g.id] ?? []), ...modes.filter((m) => m.group === g.id).map(gameTile)];
    return { id: g.id, tiles };
  }).filter((r) => r.tiles.length > 0);

  const tileButton = (t: Tile, mode: UiMode | undefined) => {
    const locked = t.kind === 'locked';
    return h(
      'button',
      {
        type: 'button',
        class: `nm-game nm-game--${t.kind}${t.chip ? ' nm-game--chip' : ''}`,
        // The words are in the name, so a screen reader hears the reason or the suggestion even where a small screen hides them.
        'aria-label': `${t.title}. ${t.note ? `${t.note}. ` : ''}${t.blurb}`,
        'data-game': t.id,
        'aria-disabled': locked ? 'true' : undefined,
        onClick: () => (locked ? say(`${t.title}: ${t.note}`) : t.go?.()),
      },
      h('span', { class: 'nm-game__disc' }, locked ? strokeIcon(LOCK_PATH) : t.path ? strokeIcon(t.path) : mode ? modeIcon(mode) : null),
      h(
        'span',
        { class: 'nm-game__text' },
        h('span', { class: 'nm-game__name' }, t.title),
        t.note && h('span', { class: 'nm-game__note' }, t.note),
      ),
      t.chip && h('span', { class: 'nm-chip', 'aria-hidden': 'true' }, t.chip),
    );
  };

  const ornaments = ORNAMENTS[theme.id] ?? [];
  // The mascot lives in the emptiest row, if one has room for it (two games or fewer): no clutter anywhere else.
  const roomy = rows.reduce((a, b) => (b.tiles.length < a.tiles.length ? b : a));
  const rowEls = rows.map((r, i) => {
    const headingId = `nm-group-${r.id}`;
    const spots = ORNAMENT_SPOTS[i % ORNAMENT_SPOTS.length]!;
    const hill = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    hill.setAttribute('class', 'nm-land');
    hill.setAttribute('viewBox', '0 0 1180 190');
    hill.setAttribute('preserveAspectRatio', 'none');
    hill.setAttribute('aria-hidden', 'true');
    hill.innerHTML = `<path d="${HILLS[i % HILLS.length]}"/>`;
    return h(
      'section',
      { class: 'nm-row', 'data-group': r.id, 'aria-labelledby': headingId, style: `--row:${i}` },
      hill,
      ...spots.map((x, k) => {
        const o = ornaments[(i + k) % ornaments.length];
        const el = h('span', { class: 'nm-deco', style: `left:${x}%` });
        if (o) el.innerHTML = ornamentSvg(o.art);
        return el;
      }),
      h('h2', { class: 'nm-sign', id: headingId }, strokeIcon(GROUP_ICONS[r.id] ?? '', 'nm-sign__icon'), h('span', {}, GROUP_TITLES[r.id] ?? r.id)),
      h(
        'div',
        { class: 'nm-games' },
        ...r.tiles.map((t) => tileButton(t, modes.find((m) => m.id === t.id))),
        r === roomy && r.tiles.length <= 2 && renderMascot(theme.id, { mood: 'idle', alive: true, label: theme.mascot, cls: 'nm-mascot' }),
      ),
    );
  });

  // ── the "Coming up" / "Almost yours" strip ──
  // "Almost yours" is only true once the kid has earned something; before that these are just what is ahead.
  const unlocks = closestUnlocks(profile);
  const stripTitle = hasEarned(profile) ? 'Almost yours' : 'Coming up';
  const hint = h('p', { class: 'nm-hint', role: 'status' });
  const strip = h(
    'section',
    { class: 'nm-strip', 'aria-labelledby': 'nm-strip-title' },
    h('h2', { class: 'nm-strip__title', id: 'nm-strip-title' }, stripTitle),
    unlocks.length > 0
      ? h(
          'ul',
          { class: 'nm-unlocks' },
          ...unlocks.map((u) =>
            h(
              'li',
              { class: 'nm-unlock', 'data-unlock': u.id },
              h('span', { class: 'nm-unlock__text' }, h('strong', {}, u.title), ' ', u.need),
              h('span', { class: 'nm-bar', role: 'img', 'aria-label': `${u.have} of ${u.of}` }, h('i', { style: `width:${Math.round((100 * u.have) / u.of)}%` })),
            ),
          ),
        )
      : h('p', { class: 'nm-unlock__text nm-unlocks--none' }, 'Everything is open. Keep reading!'),
    hint,
  );

  // ── the top bar ──
  const clefBtn = (c: ClefChoice) =>
    h(
      'button',
      {
        type: 'button',
        class: `nm-seg${clef === c ? ' nm-seg--on' : ''}`,
        'aria-pressed': String(clef === c),
        'data-clef': c,
        onClick: () => {
          if (c === clef) return;
          opts.onClef(c);
          const next = renderNewMenu({ ...opts, clef: c });
          root.replaceWith(next);
          next.querySelector<HTMLElement>(`[data-clef="${c}"]`)?.focus();
        },
      },
      c === 'treble' ? 'Treble' : c === 'bass' ? 'Bass' : 'Both',
    );
  const toolsId = 'nm-tools';
  const menuBtn = h(
    'button',
    { type: 'button', class: 'nm-menu-btn', 'aria-expanded': 'false', 'aria-controls': toolsId, onClick: () => toggleTools() },
    icon('palette', 'nm-btn-icon'),
    h('span', {}, 'Menu'),
  );
  const tools = h(
    'div',
    { class: 'nm-tools', id: toolsId, 'data-testid': 'menu-tools' },
    opts.weeklyGoal(),
    toolBtn('star', 'My progress', opts.onMap, opts.medalPill()),
    toolBtn('palette', 'Theme', opts.onTheme),
    toolBtn('save', 'Save / load', opts.onSave),
    opts.onDebug && toolBtn('wrench', 'Debug', opts.onDebug),
  );
  function toggleTools(force?: boolean, refocus = false): void {
    const on = force ?? menuBtn.getAttribute('aria-expanded') !== 'true';
    menuBtn.setAttribute('aria-expanded', String(on));
    tools.classList.toggle('nm-tools--open', on);
    if (!on && refocus) menuBtn.focus();
  }

  const root = h(
    'main',
    { class: 'screen nm', 'data-testid': 'menu-new', 'data-theme-scene': theme.id },
    h(
      'header',
      { class: 'nm-top', onKeydown: (e: Event) => (e as KeyboardEvent).key === 'Escape' && toggleTools(false, true) },
      h('h1', { class: 'nm-title' }, h('span', { class: 'logo' }, icon('note')), h('span', { class: 'nm-title__text' }, 'Note Reader')),
      h('div', { class: 'nm-clef', role: 'group', 'aria-label': 'Clef for reading games' }, ...CLEF_CHOICES.map(clefBtn)),
      opts.muteButton(),
      menuBtn,
      tools,
    ),
    opts.banners(),
    h('div', { class: 'nm-rows', onKeydown: onArrows }, ...rowEls),
    strip,
  );
  return root;
}

function toolBtn(name: Parameters<typeof icon>[0], label: string, onClick: () => void, ...extra: (Node | false)[]): HTMLElement {
  return h('button', { type: 'button', class: 'nm-tool', onClick }, icon(name, 'nm-btn-icon'), h('span', {}, label), ...extra);
}

/** Arrow keys move between games: left and right along the DOM order, up and down to the same place in the next row. */
function onArrows(e: Event): void {
  const k = (e as KeyboardEvent).key;
  const at = document.activeElement as HTMLElement | null;
  if (!at?.classList.contains('nm-game')) return;
  const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.nm-game')];
  let target: HTMLElement | undefined;
  if (k === 'ArrowRight') target = all[all.indexOf(at) + 1];
  else if (k === 'ArrowLeft') target = all[all.indexOf(at) - 1];
  else if (k === 'ArrowDown' || k === 'ArrowUp') {
    const rows = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.nm-games')];
    const row = at.closest('.nm-games') as HTMLElement;
    const col = [...row.children].indexOf(at);
    const next = rows[rows.indexOf(row) + (k === 'ArrowDown' ? 1 : -1)];
    if (next) target = next.children[Math.min(col, next.children.length - 1)] as HTMLElement;
  } else return;
  if (!target) return;
  e.preventDefault();
  target.focus();
}
