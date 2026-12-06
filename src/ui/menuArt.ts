// Drawings for the new home menu (#136): one stroke icon per game and per category sign (24x24 grid,
// round strokes, like src/ui/world/icons.ts), and a little scenery per theme. The icon paths come from
// the owner-approved prototype. Everything is static: no motion, so Calm mode and reduced motion need
// nothing special here (the CSS also drops the one press transition).

const NS = 'http://www.w3.org/2000/svg';

/** Stroke icon paths by game id. A game this table does not know falls back to its own icon. */
export const GAME_ICONS: Record<string, string> = {
  name: 'M9 18V5l11-2v13M9 18a3 2.5 0 1 1-6 0a3 2.5 0 1 1 6 0M20 16a3 2.5 0 1 1-6 0a3 2.5 0 1 1 6 0',
  place: 'M3 7h18M3 12h18M3 17h18M16 12a3 2.4 0 1 1-6 0a3 2.4 0 1 1 6 0',
  words: 'M4 5h16v14H4zM8 15V9h3a2 2 0 0 1 0 4H8M14 15l2-6 2 6',
  catch: 'M3 5h18v14H3zM9 12v7M15 12v7M7.5 5v7h3V5M13.5 5v7h3V5',
  find: 'M10.5 17a6.5 6.5 0 1 1 0-13a6.5 6.5 0 0 1 0 13zM15.5 15.5L21 21',
  k2s: 'M4 8h15l-4-4M20 16H5l4 4',
  letters: 'M4 8h8M8 4v8M15 8h5M5 20l6-6M15 15h5M15 19h5',
  steps: 'M3 20h5v-5h5v-5h5V5h3',
  snow: 'M12 22a4.5 4.5 0 1 1 0-9a4.5 4.5 0 0 1 0 9zM12 13a3.5 3.5 0 1 1 0-7a3.5 3.5 0 0 1 0 7zM12 6a2 2 0 1 1 0-4a2 2 0 0 1 0 4z',
  keysig: 'M9 3v18M15 3v18M5 9.5l14-2M5 16.5l14-2',
  echo: 'M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',
  songs: 'M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1c3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14',
  compose: 'M4 20l1-4L16 5l3 3L8 19z',
  melody: 'M4 17l-1-9 5 4 4-7 4 7 5-4-1 9zM5 20.5h14',
};

export const LOCK_PATH = 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3';

/** Category sign icons by group id (the same ids as MODE_GROUPS). */
export const GROUP_ICONS: Record<string, string> = {
  read: 'M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12zM12 15a3 3 0 1 0 0-6a3 3 0 0 0 0 6z',
  keys: 'M2 6h20v12H2zM7 6v7M12 6v7M17 6v7',
  alphabet: 'M3 18L7 6l4 12M4.5 14h5M14 6h4a3 3 0 0 1 0 6h-4zM14 12h4.5a3 3 0 0 1 0 6H14z',
  ear: 'M7 9a5 5 0 0 1 10 0c0 4-4 4.5-4 8a2.5 2.5 0 0 1-5 .5M9.5 9.5a2.5 2.5 0 0 1 5 0c0 1.5-1.5 2-2 3',
  music: 'M4 9c0-2 3.6-3.5 8-3.5S20 7 20 9s-3.6 3.5-8 3.5S4 11 4 9zM4 9v7c0 2 3.6 3.5 8 3.5s8-1.5 8-3.5V9M15 5l6-3',
};

/** The five headings of the new menu (the old menu's own headings are not touched). */
export const GROUP_TITLES: Record<string, string> = {
  read: 'Read notes',
  keys: 'Find keys',
  alphabet: 'Letters and chords',
  ear: 'Listen',
  music: 'Make music',
};

export function strokeIcon(path: string, cls = ''): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `nm-icon ${cls}`.trim());
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

/** Hill silhouettes for the five rows, stretched to the row (viewBox 1180x190, preserveAspectRatio none). */
export const HILLS = [
  'M0 34C200 4 420 4 620 24S1000 40 1180 12V190H0z',
  'M0 14C240 44 460 40 680 16S1020 2 1180 30V190H0z',
  'M0 32C180 6 440 0 640 22S980 42 1180 16V190H0z',
  'M0 12C220 40 500 38 720 18S1040 4 1180 26V190H0z',
  'M0 30C260 2 480 8 700 26S1000 36 1180 14V190H0z',
];

/** A small scenery piece: art on a 48x48 grid, drawn in the theme's own colors (not tokens: it is picture, never text). */
export interface Ornament {
  art: string;
}

const tree = (crown: string, trunk: string) => `<rect x="21" y="28" width="6" height="18" rx="2" fill="${trunk}"/><circle cx="24" cy="21" r="14" fill="${crown}"/><circle cx="18" cy="17" r="5" fill="#fff" opacity=".25"/>`;
const pine = (a: string, b: string) => `<rect x="22" y="38" width="4" height="8" fill="#7a5230"/><path d="M24 4l11 16H13zM24 14l13 18H11zM24 26l15 15H9z" fill="${a}"/><path d="M24 4l-11 16h5zM24 14l-13 18h6z" fill="${b}" opacity=".5"/>`;
const flower = (petal: string) => `<path d="M24 46V26" stroke="#4f9a3c" stroke-width="3" stroke-linecap="round"/><g fill="${petal}"><circle cx="24" cy="18" r="6"/><circle cx="17" cy="24" r="6"/><circle cx="31" cy="24" r="6"/><circle cx="19" cy="12" r="6"/><circle cx="29" cy="12" r="6"/></g><circle cx="24" cy="19" r="5" fill="#fcc419"/>`;
const bubble = `<circle cx="16" cy="30" r="9" fill="none" stroke="#fff" stroke-width="3" opacity=".9"/><circle cx="33" cy="16" r="6" fill="none" stroke="#fff" stroke-width="3" opacity=".9"/><circle cx="35" cy="36" r="4" fill="#fff" opacity=".8"/>`;
const weed = (c: string) => `<path d="M14 46C6 36 22 30 14 20S22 6 20 2M28 46c-8-10 8-16 0-26" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round"/>`;
const shell = `<path d="M6 40C6 24 14 12 24 12s18 12 18 28z" fill="#ffd8a8"/><path d="M24 12v28M15 16l4 24M33 16l-4 24" stroke="#e8590c" stroke-width="2" fill="none" opacity=".6"/>`;
const mushroom = `<rect x="20" y="28" width="9" height="16" rx="3" fill="#f3e9d2"/><path d="M5 30C5 14 17 6 24 6s20 8 20 24z" fill="#e03131"/><circle cx="16" cy="20" r="3.5" fill="#fff"/><circle cx="28" cy="14" r="3" fill="#fff"/><circle cx="34" cy="24" r="3" fill="#fff"/>`;
const lollipop = (a: string, b: string) => `<rect x="22" y="24" width="4" height="22" rx="2" fill="#f1e4d0"/><circle cx="24" cy="17" r="13" fill="${a}"/><path d="M24 17m-8 0a8 8 0 1 1 16 0a5 5 0 1 1-10 0a2 2 0 1 1 4 0" fill="none" stroke="${b}" stroke-width="3" stroke-linecap="round"/>`;
const cupcake = `<path d="M9 28h30l-4 18H13z" fill="#c2255c"/><path d="M13 28c-4-2-4-9 2-10 0-7 9-10 14-6 6 0 9 7 6 11 2 3 0 5-3 5z" fill="#fcc2d7"/><circle cx="24" cy="9" r="3" fill="#e03131"/>`;
const cane = `<path d="M14 46V16a8 8 0 0 1 16 0" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"/><path d="M14 46V16a8 8 0 0 1 16 0" fill="none" stroke="#e03131" stroke-width="7" stroke-linecap="round" stroke-dasharray="5 7"/>`;
const star = (c: string) => `<path d="M24 2l5 14 15 1-12 9 4 15-12-8-12 8 4-15L4 17l15-1z" fill="${c}"/>`;
const planet = (a: string, ring: string) => `<ellipse cx="24" cy="24" rx="22" ry="7" fill="none" stroke="${ring}" stroke-width="3" transform="rotate(-20 24 24)"/><circle cx="24" cy="24" r="12" fill="${a}"/><path d="M13 22a12 12 0 0 1 22 0 20 7 -20 0 0-22 0z" fill="#fff" opacity=".18"/>`;
const moon = `<circle cx="24" cy="24" r="16" fill="#ced4da"/><circle cx="18" cy="20" r="4" fill="#adb5bd"/><circle cx="30" cy="30" r="5" fill="#adb5bd"/><circle cx="29" cy="16" r="2.5" fill="#adb5bd"/>`;
const noteArt = (c: string) => `<path d="M18 36V10l20-4v26" fill="none" stroke="${c}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><ellipse cx="13" cy="36" rx="6" ry="4.6" fill="${c}"/><ellipse cx="33" cy="32" rx="6" ry="4.6" fill="${c}"/>`;
const vinyl = `<circle cx="24" cy="24" r="20" fill="#27272a"/><circle cx="24" cy="24" r="13" fill="none" stroke="#52525b" stroke-width="1.5"/><circle cx="24" cy="24" r="7" fill="#e4e4e7"/><circle cx="24" cy="24" r="2" fill="#27272a"/>`;
const speaker = `<rect x="8" y="4" width="32" height="40" rx="5" fill="#3f3f46"/><circle cx="24" cy="29" r="9" fill="#18181b" stroke="#71717a" stroke-width="2"/><circle cx="24" cy="29" r="3" fill="#71717a"/><circle cx="24" cy="13" r="3.5" fill="#18181b" stroke="#71717a" stroke-width="2"/>`;

/** Scenery per theme: a few pieces that stand on the hills, used in turn along the rows. */
export const ORNAMENTS: Record<string, Ornament[]> = {
  sunny: [{ art: tree('#6fb85a', '#9c6b3c') }, { art: flower('#ff6b6b') }, { art: tree('#5aa64a', '#9c6b3c') }, { art: flower('#f783ac') }],
  ocean: [{ art: bubble }, { art: weed('#2f9e44') }, { art: shell }, { art: weed('#e8590c') }],
  forest: [{ art: pine('#2f6b2f', '#7fb069') }, { art: mushroom }, { art: pine('#3b7d3b', '#8cc084') }, { art: mushroom }],
  candy: [{ art: lollipop('#f06595', '#fff') }, { art: cupcake }, { art: lollipop('#9775fa', '#fff') }, { art: cane }],
  space: [{ art: star('#ffd43b') }, { art: planet('#f783ac', '#ffd43b') }, { art: moon }, { art: star('#74c0fc') }],
  studio: [{ art: noteArt('#3f3f46') }, { art: vinyl }, { art: speaker }, { art: noteArt('#71717a') }],
};

/** Where the scenery stands along a row (percent from the left), by row; two pieces per row, away from the sign. */
export const ORNAMENT_SPOTS: readonly (readonly [number, number])[] = [
  [30, 84],
  [24, 70],
  [36, 90],
  [18, 64],
  [28, 78],
];

export function ornamentSvg(art: string): string {
  return `<svg viewBox="0 0 48 48" focusable="false" aria-hidden="true">${art}</svg>`;
}
