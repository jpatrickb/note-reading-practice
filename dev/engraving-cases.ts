// Engraving gallery cases (issue #128): tunes in the text form of src/core/tune.ts, each chosen to show one
// thing a music engraver checks. Used by the dev page (dev/engraving.html), the render tests and the e2e spec.

export interface EngravingCase {
  id: string;
  title: string;
  /** What to look for. */
  look: string;
  text: string;
}

export const ENGRAVING_CASES: readonly EngravingCase[] = [
  {
    id: 'eighth-pairs',
    title: 'Eighth pairs, treble',
    look: 'Pairs beamed within each beat; low notes stems up, high notes stems down; the lone eighth gets a flag.',
    text: 'treble 4/4 80 C4e D4e E4e F4e G4e A4e B4e C5e | D5e C5e B4e A4e G4e F4e E4q | G4e Re A4q B4h',
  },
  {
    id: 'eighth-bass',
    title: 'Eighths, bass clef',
    look: 'Same rules in bass: beams slant gently with the melody; stems flip at the middle line (D3).',
    text: 'bass 4/4 80 C3e E3e G3e E3e C3e G2e C3q | D3e F3e A3e F3e D3e A2e D3q | B3e A3e G3e F3e E3h',
  },
  {
    id: 'sixteenths',
    title: 'Sixteenths',
    look: 'Two beams. A dotted eighth with a sixteenth gets a partial second beam on the sixteenth.',
    text: 'treble 4/4 80 C4s D4s E4s F4s G4e A4e B4q C5q | C5e. B4s A4e. G4s F4e E4e D4q | C4s Rs E4e G4s C5s G4e C5h',
  },
  {
    id: 'dotted',
    title: 'Dotted notes',
    look: 'Dots sit in the space beside the head: above a line note, level with a space note.',
    text: 'treble 4/4 80 E4q. F4e G4q. A4e | B4h. Rq | C5h. D5q | G4q. F4e E4h',
  },
  {
    id: 'rests',
    title: 'Rests of every value',
    look: 'Whole rest hangs from the 4th line; half rest sits on the middle line; quarter, eighth and sixteenth rests are centred.',
    text: 'treble 4/4 80 E4q Rq G4q Rq | E4h Rh | Rw | E4e Re E4e Re E4s Rs E4e Re Rs Rs | Rq. E4e Rh',
  },
  {
    id: 'dotted-rests',
    title: 'Dotted rests',
    look: 'The dot sits right after the rest, in the space above the middle line.',
    text: 'treble 3/4 80 E4q Rq. G4e | Rh. | E4q Re Re G4q',
  },
  {
    id: 'ties',
    title: 'Ties, including across bar lines',
    look: 'Arcs curve away from the stems and cross the bar line; the tied note repeats no accidental.',
    text: 'treble 4/4 80 E4h~ E4q F4q | B4q~ B4q G4h | C5h~ C5q A4q | D4q~ D4e E4e F4h',
  },
  {
    id: 'tie-accidentals',
    title: 'Ties and accidentals',
    look: 'The second F# of a tie shows no sharp; a new F# after it does.',
    text: 'treble 4/4 80 F#4h~ F#4q G4q | Bb4q~ Bb4q A4h | F#4q F#4q C#5h',
  },
  {
    id: 'six-eight',
    title: '6/8: beams by the dotted beat',
    look: 'Three eighths beamed together; the bar divides into two groups of three.',
    text: 'treble 6/8 90 E4e F4e G4e A4e G4e F4e | E4q. C4q. | G4e A4e B4e C5e B4e A4e | G4q. Rq.',
  },
  {
    id: 'three-four',
    title: '3/4',
    look: 'Beams stay within each beat; a half-note plus eighths fills the bar.',
    text: 'treble 3/4 90 G4q E4e F4e G4q | G4q E4e F4e A4q | G4e A4e B4e C5e D5q | E5h.',
  },
  {
    id: 'pickup',
    title: 'Pickup (upbeat)',
    look: 'The pickup eighth stands alone before the first bar line; beams still follow the beat.',
    text: 'treble 4/4 96 pickup=0.5 D4e | G4q G4e A4e B4q G4q | A4e B4e A4e G4e F4h',
  },
  {
    id: 'ledgers',
    title: 'Ledger lines with eighths',
    look: 'Beams clear the ledger lines; far-away notes set the stem direction of the group.',
    text: 'treble 4/4 80 A3e C4e A3e C4e C6e A5e C6e A5e | A3e A5e C4e C6e G5q E4q',
  },
  {
    id: 'zigzag',
    title: 'Wide leaps in a beam',
    look: 'A beam over a leap stays gentle (never steeper than one space); a zigzag stays flat.',
    text: 'treble 4/4 80 C4e G4e C5e A4e E4h | E4e B4e C5e E4e G4h | G4e C5e F4e A4e C5h | C5s E5s G5s C6s B5q G5h',
  },
  {
    id: 'frere',
    title: 'Frère Jacques (proposed rhythm)',
    look: 'Line three as written in the tradition: four eighths, then two quarters.',
    text: 'bass 4/4 100 C3q D3q E3q C3q | C3q D3q E3q C3q | E3q F3q G3h | E3q F3q G3h | G3e A3e G3e F3e E3q C3q | G3e A3e G3e F3e E3q C3q | C3q G2q C3h | C3q G2q C3h',
  },
];
