# Roadmap

Status as of 2026-12-05, from `develop` at b591cf3 (after PR #187). "Done" means merged to `develop`; it does not
mean released. Every item with an issue or a decision to build it is built on `develop`. What remains is the list of human-only issues below
(owner, teacher or device checks, and the first release), plus one small open issue that is not human-only (#178). Items with no open issue are listed under "Not built and not scheduled".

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

Done 2026-11-30 to 2026-12-01: end-of-session revisit for near-perfect sessions (#149, D215), now on for Letter Math
too (#165, D230); Find All's 60-session gap closed as inside the margin (#115, D217); a fresh single-clef lane opens 5
notes (#165, D229); the owner's decision to leave Letter Math 2nds and 3rds as they are (#25, D231); the sound check
page (#164, D228); audio self-repair and the build line on Save / load (#169, D239); a real 404, `app-assets`, and a
deploy that waits (#177, D242); five iPad shards and kept reports (#170, #179, D240).

Done 2026-12-02 to 2026-12-05: two e2e races fixed (#181, D243); the first-visit reload fixed, with a loop guard (#182, D244, closes #173); placement now says "Quick check" (#183, D245); Echo's slow replay after a miss, the owner's choice for #171 (#184, D246); play from memory when storage is blocked (#185, D247, closes #172); undo a progress load (#187, D248, closes #186); #161 accepted as an exception (D250); middle C stays early (owner, D249).

Remaining (human-only):

- First production release, `release/0.1.0` (#37)
- Confirm the owner's iPad checks for sound in silent mode, and read the build line on Save / load (#132; the cause of
  the silent Safari tab is not confirmed, D239)

## Phase 2: Sync & teacher page (done on `develop`; checks pending)

Done: sync infrastructure (#105, #113): one D1 database per environment, migrations in deploy, the pepper,
400-day retention, and the `/api/*` rate-limit rule (see D209 for its value). Sync server (#107) and sync client
(#124): the sync code on the Save screen, merge, and QR join. Teacher page: roster and class overview (#143),
then student detail, lesson summary and roster backup (#145). Weekly goals count practice in any mode (D59).
Restore from before the last sync (#138, D214). Sync size limit 8,000 with a CI gate and `too_large` handling
(#158, D218, D219). Two tabs no longer overwrite each other's progress (#154, D224, D225). A sync round that was
already waiting no longer sends progress replaced in its own window (#176, D241). The owner's 2026-12-01 results: sync
works, two windows ask, switching apps works.

Remaining (human-only):

- The `/api/*` WAF rate-limit status: confirm it is live (#112)
- Teacher check of the song arrangements and hint wording (#100, #127); middle C early is decided (D249)

## Phase 3: Theory & musicianship (done on `develop`; trial pending)

Done: Step or Skip, including the by-ear lane (#108, #109; D221); Snowman Chords, spelling and building (#110),
major vs minor (#123), and the quality ladder with chord pairs (#122; D222, D223); Echo (relative pitch, #111);
Melody Boss core (#116), mode (#120) and playback fix (#133); key signatures with the `name` and `inKey` rungs
(#118), now to seven accidentals and minor keys (#166, D232 to D234); the songs library (#125) and play-along (#135); the compose sandbox (#126), with eighths and the staff
engraving rules (#128, #148; D211) and nearest-ghost taps with paging (#134, #153; D212, D213); the new home menu
as the default (#136, #167, D237; the owner approved it on 2026-12-01) and Both with a gentle start (#137, PR
#139, D238); the by-ear sound-off rule (#159, D220); Echo's later rungs and two-tap black keys (#168, D235, D236).

Remaining (human-only):

- Teacher check of the song arrangements (#127), including the proposed Frère Jacques eighths (D211)

## Other open work (not human-only)

- Tests that pass only on retry (#178, D251): `find-all.spec.ts:34` (once) is unexplained; the rest have causes.
- Echo: the slow replay (D246) is not shown to help; watch real students before any rule change (c1, D246).
- #161 is accepted as a documented exception (D250); #171, #172, #173 and #186 are closed.
- Remove the old menu (`?menu=old`) after v0.1.0. Nothing is filed yet.
- Optional: Cloudflare Browser Cache TTL "Respect Existing Headers" (D242, `infra/README.md`); not needed.

## Not built and not scheduled

These were named in earlier versions of this roadmap. No open issue covers them, and no decision schedules them.

- Echo: 7ths (left out on purpose, D235)
- Key signatures: a three-note `inKey` rung for the seven-accidental and minor keys, and a fix for the minor-key
  accidental coin guesser (D233, D234; the owner may veto the exception)

## Ship it

The first production release (#37) is the one step between this roadmap and real children.
