# Roadmap

Status as of 2026-12-01, from `develop` at 8b2e1ce (after PR #156). "Done" means merged to `develop`; it does not
mean released. Every item with an issue or a decision to build it is built on `develop`. What remains is the list of human-only issues
below (owner, teacher or device checks, and the first release), plus #161, a small guesser fix that is not
human-only. Items with no open issue are listed under "Not built and not scheduled".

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

Done 2026-11-30 to 2026-12-01: end-of-session revisit for near-perfect sessions (#149, D215; Letter Math
excluded pending the owner); Find All's 60-session gap closed as inside the margin (#115, D217).

Remaining (human-only):

- First production release, `release/0.1.0` (#37)
- Letter Math: the duplicated 2nd and 3rd rungs (#25; D210 records the open transfer conflict)
- Letter Math: whether the end-of-session revisit is switched on for it (#147; D215)
- Single-clef opening of 5 notes (#141; D216, pending owner, not decided)
- Confirm the owner's iPad checks for sound in silent mode (#132)

## Phase 2: Sync & teacher page (done on `develop`; checks pending)

Done: sync infrastructure (#105, #113): one D1 database per environment, migrations in deploy, the pepper,
400-day retention, and the `/api/*` rate-limit rule (see D209 for its value). Sync server (#107) and sync client
(#124): the sync code on the Save screen, merge, and QR join. Teacher page: roster and class overview (#143),
then student detail, lesson summary and roster backup (#145). Weekly goals count practice in any mode (D59).
Restore from before the last sync (#138, D214). Sync size limit 8,000 with a CI gate and `too_large` handling
(#158, D218, D219). Two tabs no longer overwrite each other's progress (#154, D224, D225).

Remaining (human-only):

- Two-device sync check on staging (#142)
- The `/api/*` WAF rate-limit status: confirm it is live (#112)
- Teacher check of the song arrangements and hint wording (#100, #127)

## Phase 3: Theory & musicianship (done on `develop`; trial pending)

Done: Step or Skip, including the by-ear lane (#108, #109; D221); Snowman Chords, spelling and building (#110),
major vs minor (#123), and the quality ladder with chord pairs (#122; D222, D223); Echo (relative pitch, #111);
Melody Boss core (#116), mode (#120) and playback fix (#133); key signatures with the `name` and `inKey` rungs
(#118); the songs library (#125) and play-along (#135); the compose sandbox (#126), with eighths and the staff
engraving rules (#128, #148; D211) and nearest-ghost taps with paging (#134, #153; D212, D213); the new home menu
behind `?menu=new` (#136, PR #140) and Both with a gentle start (#137, PR #139); the by-ear sound-off rule
(#159, D220).

Remaining (human-only):

- Owner's iPad trial of the new menu, then decide when it replaces the old one (#146; #103 records the owner's
  design decisions and is still open for that trial)
- Teacher check of the song arrangements (#127), including the proposed Frère Jacques eighths (D211)

## Other open work (not human-only)

- Reloading an old progress code can erase bad sessions, a small guesser gain (#161). Options are in the issue;
  honest restore and device moves must not get worse.

## Not built and not scheduled

These were named in earlier versions of this roadmap. No open issue covers them, and no decision schedules them.

- Echo: black keys and 4ths and 6ths as appended rungs (the code says black keys "come later")
- Key signatures beyond six accidentals, and minor keys (D197: "no more than six for now")

## Ship it

The first production release (#37) is the one step between this roadmap and real children.
