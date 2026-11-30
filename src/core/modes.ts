// The game modes whose progress lives in a progress code, each with a permanent numeric tag.
//
// TAGS ARE PERMANENT: a tag is written into every progress code, so never reuse, renumber or remove
// one. A new mode appends one line with the next unused tag (see codec.ts for the v3 format).

import { melodyEngine } from './melodyBoss';
import { type Engine, nameEngine } from './engine';
import { letterEngine } from './letters';
import { keyToStaffEngine } from './keyToStaff';
import { placeEngine } from './placeIt';
import { findEngine } from './findAll';
import { catcherEngine } from './noteCatcher';
import { wordEngine } from './wordDecoder';
import { snowEngine } from './snowman';
import { stepSkipEngine } from './stepSkip';
import { echoEngine } from './echo';
import { keySigEngine } from './keySignatures';

export interface CoreMode {
  /** Key of this mode's learner model in a profile. */
  id: string;
  /** Permanent section tag in progress codes (1–255). */
  tag: number;
  engine: Engine;
}

export const CORE_MODES: readonly CoreMode[] = [
  { id: 'name', tag: 1, engine: nameEngine },
  { id: 'letters', tag: 2, engine: letterEngine },
  { id: 'place', tag: 3, engine: placeEngine },
  { id: 'catch', tag: 4, engine: catcherEngine },
  { id: 'find', tag: 5, engine: findEngine },
  { id: 'k2s', tag: 6, engine: keyToStaffEngine },
  { id: 'words', tag: 7, engine: wordEngine },
  { id: 'steps', tag: 8, engine: stepSkipEngine },
  { id: 'snow', tag: 9, engine: snowEngine },
  { id: 'echo', tag: 10, engine: echoEngine },
  { id: 'keysig', tag: 11, engine: keySigEngine },
  { id: 'melody', tag: 12, engine: melodyEngine },
];

/** A registered mode by id; throws on an unknown id (for a mode file looking up its own entry). */
export function coreMode(id: string): CoreMode {
  const mode = CORE_MODES.find((m) => m.id === id);
  if (!mode) throw new Error(`Unknown mode: ${id}`);
  return mode;
}
