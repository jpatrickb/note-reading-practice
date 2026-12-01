# Open Questions, Parked Ideas & Risks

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
- **Find All 60-session gap:** informed guesser at about 0.12 silver per run (Name It 0.04); tracked in #115 (D176).
  Open PR #149 also covers #141 and #147.
- **Letter Math 2nds and 3rds transfer:** the owner's 2026-11-24 direction (transfer from the matching
  next-letter and skip items) conflicts with D62 (transfer only within a rung). The owner has not yet
  confirmed which stands. See D210.
- **When the new menu replaces the old:** the owner tries the new menu (`?menu=new`) on an iPad, then decides
  when it becomes the default and the old menu is removed (#146, #103). D192 to D194 describe what it is.
- **Song corrections:** the teacher's check of the song arrangements (#127) may need note corrections in the
  Songs library (D202).
- **Snowman quality lane:** a context-aware guesser earns about 0.07 to 0.09 silver per run, above the 0.05
  bar. The fix (more options than two or three spellings) is #122 (D196).
- **WAF rate limit status:** D190 and D209 say the owner enabled the `/api/*` rule and it is applied at the
  first production deploy. #112 is still open and human-only, so the live state is unverified.
- **Audio on iPhone:** the silent-mode keep-alive now covers all iOS and iPadOS devices (D201). The iPad check
  is open (#132). The iPhone check is not done.
- **iPad hand-checks pending:** Add to Home Screen icon/name; offline play in airplane mode; the update
  banner never appears mid-session; whether Safari progress carries over to the installed app
  (believed separate); Share button location wording; Save screen ✅/⚠️; sync on two devices (#142).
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
