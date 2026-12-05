# Open Questions, Parked Ideas & Risks

Status as of 2026-12-05. The owner decisions still pending are listed first. Each one names the issue
that holds it and the decision entry that records the measurements.

## Pending owner decisions

- **Minor-key accidental coin guesser (D234, #163).** A child who knows the minor key's letter but coin-flips the
  accidental earns about 1 to 2 minor silver in 10 sessions, above the 0.05 bar. The lead recommends leaving it; the
  owner may veto. Fixes are listed in D234 and each changes what a minor question is.
- **First production release (#37).** The `release/0.1.0` cut and the go-live are human-only. Remove the old menu
  (`?menu=old`) after v0.1.0.
- **Lead decisions the owner may veto.** These exceptions to D174 and related rules are recorded as "lead decision,
  owner informed, may veto": the Step or Skip contour-listener residual (D221), the Snowman pair residual (D222), the
  Snowman single-chord introduction (D223; with D196), the minor-key coin guesser (D234), reloading an earlier code (#161, D250), and the sync limits (D241: a
  PUT on the wire cannot be recalled, and a lower code loaded with sync on comes back at the next sync).
- **Frère Jacques eighths and song arrangements (#127, #100).** The teacher's check of the song arrangements
  and of the hint wording. The proposed eighth-note Frère Jacques line (D211) waits for this check.
- **Cloudflare Browser Cache TTL (D242), optional.** "Respect Existing Headers" (`infra/README.md`) would stop hashed
  files getting `max-age=14400`; harmless, so not needed (`sw.js` is already `no-store`).

Decided on 2026-12-05: middle C stays early in the treble order (#100, D249); Echo's slow replay after a miss rather than rule changes (#171, D246); #161 accepted as an exception (D250, lead; owner may veto).

Decided on 2026-12-01 and no longer pending: one-clef opening of 5 notes (#141, D229), the end-of-session revisit for
Letter Math (#147, D230), Letter Math 2nds and 3rds left as they are (#25, D231; D210's open conflict is settled), and
the new menu as the default (#146, D237). The owner's check results the same day: sync works, two windows ask, switching
apps works, Compose works, the menu is approved.

## Human checks pending

- **iPad check: sound in silent mode (#132, D201).** The keep-alive covers every iPhone, iPod and iPad. The iPad
  check is open, and so is the iPhone check. The cause of the silent Safari tab is not confirmed (D239): read the
  build line on Save / load and run the sound check page (D228) in a Safari tab and in the home-screen app. The audio
  self-repair is not tried on a real iPad.
- **Echo on a real iPad:** listen to D2 and G2 (stage 3 low references) before stage 3 ships; they may be too faint
  (D235).
- **WAF rate limit status (#112, D190 and D209).** D190 and D209 say the owner enabled the `/api/*` rule and
  that it is applied at the first production deploy. #112 is still open and human-only, so the live state is
  unverified.
- **iPad hand-checks:** Add to Home Screen icon/name; offline play in airplane mode; the update banner never
  appears mid-session; whether Safari progress carries over to the installed app (believed separate); Share
  button location wording; Save screen ✅/⚠️.
- **Teacher:** song arrangements and hint wording (#127, #100), and whether the new "Quick check" wording (D245) reads right; tell the teacher that a treble-only student may now
  see Both and a Bass placement check at the first game (D238).

## Open questions

- **Play-test findings:** do the tuned pacing and silver rules feel right with real kids (unlock speed,
  silver after a few correct answers, session length)? Do kids understand silver, gold and polish?
- **Scoring constants:** the exact asymmetric weights, the mastery thresholds, and the "?" cost. Tune
  with real kids.
- **Teacher's method:** confirm Faber's "guide notes" and align the landmark set and hint wording with
  the books she uses. Teacher review of hints, teaching orders, word list and songs is tracked in #100.
- **Devices:** survey students' families about iPad vs laptop and acoustic vs digital piano.
- **Theme lane:** how many themes, who designs them, and whether themes are pure skins or also change
  characters and sounds.
- **Snowman guessers that remain above the bar:** a context-aware guesser on the single-chord quality lane
  earns 0.07 to 0.09 (D196), and one who knows every fifth exactly earns 0.07 to 0.08 on the pair lane
  (D222). Both are documented; the pair lane's three-chord option would close the second (D222).
- **Reloading an old progress code (#161, D250):** a guesser who reloads earlier progress after bad sessions earns
  0.045 silver per run at 10 sessions (bar 0.05) and 0.113 at 60 (bar about 0.087). Accepted as an exception. A
  mistaken load can now be undone for a week (D248).
- **Echo for 75 to 80% listeners (#171, D246):** the slow replay is built, but its effect is unmeasured; they may still
  not finish the original forty in 100 sessions. Revisit "up to 4 weak" (c1) only after real students have played.
- **Reload of lower progress with sync on (D241):** the next sync brings back the higher record (sync never lowers a
  level). The Load screen could say so when sync is on; not built.
- **Tests that pass only on retry (#178, D240, D251):** kept as traces, not called flakes. Unexplained: `find-all.spec.ts:34`
  (once). #173 was a real reload (D244); whether it is gone shows in later iPad WebKit runs.
- **Mixed-persona peak:** under fast pacing, one seed of a kid who knows next-letter/skips but not intervals peaked at 16 open-but-weak items (median ~5). Capping open-unseen items at 7 cut it to 9 but slowed knowers a lot; not adopted. Revisit with real play data.

## Parked

- **Real piano via microphone.** Checking an expected note is easier than identifying an unknown one,
  and octave-agnostic matching helps, but pianos can be out of tune with themselves, there's background
  noise, and we can't test on real pianos or collect user audio. If ever attempted: optional only, and
  it must never mark a kid wrong when unsure (fall back to tapping).
- **MIDI input.** Niche, not supported on iPad Safari.

## Risks

- **Echo slow replay (D246):** its effect on honest listeners is assumed, not measured.
- **iPad 7-day storage eviction:** see design §6. Mitigation required, not optional.
- **Losing progress when switching devices** without sync. Accepted for tier 0; mitigated by the
  progress code and optional sync.
- **Reward design gets gamed** in ways we haven't predicted. Watch real kids play.
- **Blank page after a deploy (D242):** fixed in code; the mechanism was seen live, but that it caused the two earlier failures is not proven.
- **Sync free-tier writes:** one client can use the free-tier write quota without the edge rule.
  The edge rule (D209) is the first defence and is not verified live (see above).
- **Sync storage growth:** the "about 5 days to fill a 500 MB database" estimate in #158 (D218) is from memory
  and unverified. The 8,000-character limit itself is measured.
