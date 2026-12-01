# Roadmap

Status as of 2026-11-30, from `develop` at b2188c3. "Done" means merged to `develop`; it does not mean
released. The first production release is still pending (#37).

## Phase 0: Prototype v0 (built 2026-11-24, awaiting play-testing)

A small slice that tests the riskiest ideas. Name It drill, adaptive engine, mastery map, local persistence
with progress codes, and a debug panel (`?debug`).

**Next step:** play-test with real kids, then tune the parameters in `PARAMS` (`src/core/engine.ts`).

## Phase 1: Core game (done on `develop`; release pending)

Done 2026-11-24: Letter Math; generic multi-mode engine; six themes; installable offline PWA; CI/CD and
Terraform (staging live).

Done 2026-11-26 to 2026-11-30: Word Decoder; Place It; Note Catcher; placement round; mode registry; per-mode
import; fast pacing (#55); ledger lines (#71); Find All (#92); Key to Staff (#94); accidentals in Name It
(#97) and the accidental input (#91); enharmonics in Letter Math (#101); black keys (#106); QR fallback for
progress codes (#104); informed-guesser guardrail for every core mode (#114); feedback sound fix (#130);
sound on iPad (#129); real piano samples (#131); the e2e flake fixes (#144).

Remaining:

- First production release, `release/0.1.0` (#37, human-only)
- Find All 60-session informed-guesser gap (#115): open PR #149 covers it with #141 and #147
- Confirm the owner's iPad checks for sound in silent mode (#132, human-only)

## Phase 2: Sync & teacher page (mostly done)

Done: sync infrastructure (#105, #113): one D1 database per environment, migrations in deploy, the pepper,
400-day retention, and the `/api/*` rate-limit rule (see D209 for its value). Sync server (#107) and sync client
(#124): the sync code on the Save screen, merge, and QR join. Teacher page: roster and class overview (#143),
then student detail, lesson summary and roster backup (#145). Weekly goals count practice in any mode (D59).

Remaining:

- Restore the pre-sync backup from the Save screen (#138, blocked)
- Two-device sync check on staging (#142, human-only)
- The `/api/*` WAF rate-limit status: confirm it is live (#112, human-only)
- Teacher check of the song arrangements and hint wording (#100, #127, human-only)

## Phase 3: Theory & musicianship (in progress)

Done: Step or Skip (#108); Snowman Chords, spelling and building (#110), then major vs minor (#123); Echo
(relative pitch, #111); Melody Boss core (#116), mode (#120) and playback fix (#133); key signatures with the
`name` and `inKey` rungs (#118); the songs library (#125) and play-along (#135); the compose sandbox (#126);
the new home menu behind `?menu=new` (#136, PR #140) and Both with a gentle start (#137, PR #139).

Remaining:

- Owner's iPad trial of the new menu, then decide when it replaces the old one (#146, human-only; #103
  records the owner's design decisions and is still open for that trial)
- Step or Skip by-ear lane, without making it guessable (#109, blocked)
- Snowman quality lane: make it guess-proof with more options (#122)
- Staff engraving: eighths, sixteenths, dots, rests and ties, for songs, compose and Melody Boss (#128,
  PR #148)
- Compose: taps pick the nearest ghost note on tiny phone rows (#134)
- Echo: black keys, 4ths and 6ths as appended rungs
- Key signatures beyond six accidentals, and minor keys
- Letter Math 2nds and 3rds: the transfer question in D210 is unresolved
- Ship it: the first production release (#37)
