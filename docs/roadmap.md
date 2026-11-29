# Roadmap

## Phase 0: Prototype v0 (built 2026-11-24, awaiting play-testing)

A small slice that tests the riskiest ideas, not a polished product. A single static page tested on an
iPad (served over a tunnel during early work).

1. **Name It** drill (staff → name), treble and bass, naturals only. A–G buttons plus typed letters.
   Sound always on. Mnemonic and landmark hints. "?" button.
2. **Adaptive engine** in the browser: per-item mastery with spacing, targeting ~85% success, plus a
   confusion matrix.
3. **Mastery map:** keys turn gold; rewards come only from new mastery.
4. **Local persistence** (localStorage for now; IndexedDB in Phase 1) plus progress-code export/import
   with a QR code.
5. **Debug panel** (adults only, `?debug`) showing the model's estimates, with a time-travel button
   to test next-day gold.

**Next step:** play-test with real kids, then tune the parameters in `PARAMS` (`src/core/engine.ts`).

## Phase 1: Core game (in progress)

Done 2026-11-24: Letter Math; generic multi-mode engine; 6 themes; installable offline PWA; CI/CD +
Terraform (staging live).

Done 2026-11-26 to 2026-11-29: Word Decoder; Place It; Note Catcher; placement round (#73, #83, #96, #98);
mode registry; per-mode import; fast pacing (#55); ledger lines (#71); Find All (#92); Key to Staff (#94);
accidentals in Name It (#97) and the accidental input (#91); enharmonics in Letter Math (#101); black keys
in Note Catcher and Find All (#106); QR fallback for progress codes (#104); informed-guesser guardrail for
every core mode (#114).

Remaining:

- First production release (`release/0.1.0`)
- Find All 60-session informed-guesser gap (#115)

## Phase 2: Sync & teacher page

Done: sync infrastructure (#105, #113): one D1 database per environment, migrations in deploy, the
pepper, 400-day retention, and the `/api/*` rate-limit rule. The rule is off until the API token has the
Zone WAF permission (a human task).

Remaining:

- Anonymous sync codes on a Cloudflare Worker (KV/D1, free tier)
- Teacher page showing students' progress
- Weekly goals

## Phase 3: Theory & musicianship

Done: Step or Skip (#108); Snowman Chords (#110); Echo (relative pitch, #111); Melody Boss core: tune
format, phrase grading and gating (#116).

Remaining:

- Step or Skip by-ear lane, without making it guessable (#109)
- Melody Boss UI and registry (#49)
- Echo: black keys, 4ths and 6ths as appended rungs
- Unlockable songs, compose sandbox
- Key signatures, phrases
