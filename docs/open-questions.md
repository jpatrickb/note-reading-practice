# Open Questions, Parked Ideas & Risks

Status as of 2026-12-01. The owner decisions still pending are listed first. Each one names the issue
that holds it and the decision entry that records the measurements.

## Pending owner decisions

- **Single-clef opening of 5 notes (#141, D216).** With one clef chosen, an informed guesser earns 0.181
  silver per run at 10 sessions in Name It (0.57 at 60), above the bar. Opening 5 notes fixes it, at the
  cost of the first silver arriving about one session later. The owner chooses 3 or 5. Not decided.
- **Letter Math: the end-of-session revisit (#147, D215).** The revisit is on for every other mode. For Letter
  Math it takes a perfect first session from 3.3% to 0% with no silver, and it changes no honest learner's
  milestones. Letter Math stays off until the owner decides. The switch is one line in `src/core/letters.ts`.
- **Letter Math 2nds and 3rds (#25, D210).** The owner's 2026-11-24 direction (transfer from the matching
  next-letter and skip items) conflicts with D62 (transfer only within a rung). The owner has not confirmed
  which stands. #25 also tracks the duplicated 2nd and 3rd rungs.
- **When the new menu replaces the old (#146, #103, D192 to D194).** The owner tries the new menu
  (`?menu=new`) on an iPad, then decides when it becomes the default and the old menu is removed.
- **First production release (#37).** The `release/0.1.0` cut and the go-live are human-only.
- **Lead decisions the owner may veto.** These exceptions to D174 were taken in build PRs and are recorded as
  "lead decision, owner informed, may veto": the Step or Skip contour-listener residual (D221), the Snowman
  pair residual (D222), and the Snowman single-chord introduction (D223; with D196).
- **Frère Jacques eighths and song arrangements (#127, #100).** The teacher's check of the song arrangements
  and of the hint wording. The proposed eighth-note Frère Jacques line (D211) waits for this check.

## Human checks pending

- **iPad check: sound in silent mode (#132, D201).** The keep-alive covers every iPhone, iPod and iPad. The
  iPad check is open. The iPhone check is not done.
- **Two-device sync on staging (#142).**
- **WAF rate limit status (#112, D190 and D209).** D190 and D209 say the owner enabled the `/api/*` rule and
  that it is applied at the first production deploy. #112 is still open and human-only, so the live state is
  unverified.
- **iPad hand-checks:** Add to Home Screen icon/name; offline play in airplane mode; the update banner never
  appears mid-session; whether Safari progress carries over to the installed app (believed separate); Share
  button location wording; Save screen ✅/⚠️; sync on two devices (#142).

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
- **Reloading an old progress code (#161):** a guesser who reloads earlier progress after bad sessions earns
  0.080 silver per run against 0.028. Low priority. Options are in the issue. Honest restore and device
  moves must not get worse.
- **Mixed-persona peak:** under fast pacing, one seed of a kid who knows next-letter/skips but not intervals peaked at 16 open-but-weak items (median ~5). Capping open-unseen items at 7 cut it to 9 but slowed knowers a lot; not adopted. Revisit with real play data.

## Parked

- **Real piano via microphone.** Checking an expected note is easier than identifying an unknown one,
  and octave-agnostic matching helps, but pianos can be out of tune with themselves, there's background
  noise, and we can't test on real pianos or collect user audio. If ever attempted: optional only, and
  it must never mark a kid wrong when unsure (fall back to tapping).
- **MIDI input.** Niche, not supported on iPad Safari.

## Risks

- **iPad 7-day storage eviction:** see design §6. Mitigation required, not optional.
- **Losing progress when switching devices** without sync. Accepted for tier 0; mitigated by the
  progress code and optional sync.
- **Reward design gets gamed** in ways we haven't predicted. Watch real kids play.
- **Sync free-tier writes:** one client can use the free-tier write quota without the edge rule.
  The edge rule (D209) is the first defence and is not verified live (see above).
- **Sync storage growth:** the "about 5 days to fill a 500 MB database" estimate in #158 (D218) is from memory
  and unverified. The 8,000-character limit itself is measured.
