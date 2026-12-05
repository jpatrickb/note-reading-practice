# Note Reading Practice

A web game that helps piano students (ages ~5–17) learn to read music: fluent, automatic links between
**the note on the staff, its name, its key on the piano, and its sound**, building toward intervals,
chords, and real musicianship.

It started as a tool for one piano teacher's ~20 students. Kids practice at home on an iPad or computer
through a website.

## Status

**Phase: Phases 1 to 3 built on `develop`** (as of 2026-12-05); the first production release (v0.1.0) is still
pending, and the owner's and teacher's checks are open. The new home menu is the default (`?menu=old` brings the
old one back for now). `/sound-check.html` is an owner-only page for diagnosing "no sound" on an iPad. The game has a "Name It" drill (staff → note name), an
in-browser adaptive engine, a mastery keyboard, progress codes, optional anonymous sync with a teacher page, and
modes for letters, placement, key signatures, intervals, chords, relative pitch (including by-ear lanes), phrases,
songs and a free composition sandbox. See [docs/roadmap.md](docs/roadmap.md).

**Letter Math** (tap it on the home menu) drills the musical alphabet with no staff: next letter
up and down, skips, then 2nd–8th intervals. It uses the same adaptive engine: each game mode supplies
an item set (`src/core/itemset.ts`) and gets its own engine from `createEngine` in
`src/core/engine.ts`. The Letter Math ladder lives in `src/core/letters.ts` for teacher review.

**Word Decoder** shows a phrase of notes that spells a word (ACE, BADGE, CABBAGE); the student names each
note in turn. It unlocks once a clef has a few silver notes in Name It. The word lists live in
`src/core/words.ts` for teacher review.

**Echo** is relative-pitch ear training: the app plays a named reference note (glowing on the piano), then a
second note, and the kid taps the second key. A ladder of steps, skips, leaps and octaves, then leaps of 4ths and 6ths, black-key half steps (a black key answers on its
second tap) and wider references, shut until the original forty are silver (`src/core/echo.ts`).
It always gives a reference first and never asks for a note from sound alone.

**Note Catcher** shows a note on the staff and the kid taps its exact key on an on-screen piano
(octave matters; a right letter in the wrong octave is a kind, specific miss). Its items live in
`src/core/noteCatcher.ts`.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173 (also on your LAN IP, for testing on an iPad)
npm test           # unit tests
npm run test:e2e   # end-to-end tests (set NO_WEBKIT=1 if Playwright's WebKit can't run on your OS)
```

Add `?debug` to the URL for the learner-model panel (with time travel to test next-day gold keys).

See [CONTRIBUTING.md](CONTRIBUTING.md) for branching, testing, and CI conventions.

## Documentation

| Doc | What's in it |
|---|---|
| [docs/design.md](docs/design.md) | The product design: goals, skills, game modes, adaptive engine, incentives, persistence, input, themes |
| [docs/decisions.md](docs/decisions.md) | Dated log of decisions and *why* we made them. Append-only. |
| [docs/open-questions.md](docs/open-questions.md) | Unresolved questions, parked ideas, and risks |
| [docs/roadmap.md](docs/roadmap.md) | Phases and what's in each |

**Rule:** if a decision only lives in a chat session or someone's head, it doesn't exist. Record it in
`docs/decisions.md`.

## License

MIT (see [LICENSE](LICENSE)). Third-party asset licenses are in `licenses/`.

**Piano sound credits.** The note sounds are samples of the *Salamander Grand Piano V3* (Yamaha C5) by
Alexander Holm, licensed [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), source
<https://archive.org/details/SalamanderGrandPianoV3>. The samples in `public/audio/piano/` are a
processed subset (mono, trimmed, normalized, MP3); they are **CC BY 3.0, not MIT**. See
[public/audio/piano/LICENSE](public/audio/piano/LICENSE) for attribution and the changes made.

## Credits

Music glyphs come from the [Bravura](https://github.com/steinbergmedia/bravura) font by Steinberg
Media Technologies, licensed under the SIL Open Font License 1.1 (`licenses/Bravura-OFL.txt`).
