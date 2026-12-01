# Decision Log

Append-only. Each entry: date, decision, why. If a decision is reversed, add a new entry; don't edit
the old one.

---

### 2026-11-24: Initial design session

**D1. The objective is long-term musical understanding; enjoyment is a constraint.**
We optimize for retained fluency across staff/name/keyboard/sound, not engagement.
*Why:* games optimized for engagement get gamed and teach little. The goal is better musicians, not
key-pushers.

**D2. Staff → name is the primary skill in v1; keyboard location is second.**
*Why:* names are the vocabulary of theory, sight-reading, and other instruments. It's the teacher's
current focus and the weakest link she sees.

**D3. No perfect-pitch tasks. Ear training always gives a reference pitch.**
*Why:* perfect pitch is rare. Testing it would be unfair even though it's easy for computers.

**D4. Sound is always on.**
*Why:* free ear training; it links symbol to sound on every question.

**D5. Add a Musical Alphabet / Letter Math game.**
*Why:* forward/backward/skip fluency is the foundation of intervals and chords.

**D6. The content ladder includes accidentals and enharmonic equivalents.**
*Why:* naturals are only the start; students need to level up to real music.

**D7. Local-first architecture with a $0 hosting target and no accounts.**
All learning logic runs in the browser. Optional anonymous sync on Cloudflare's free tier, with a
teacher page built on top.
*Why:* minimal barriers for families, no auth to maintain, privacy by default.

**D8. A QR handoff to the teacher is rejected as the teacher-dashboard mechanism.**
*Why:* kids leave their devices at home, so they can't bring a QR code to lessons. The teacher page
relies on optional sync instead. QR/code export stays as a device-transfer and backup tool.

**D9. iPad storage eviction must be mitigated** (Add to Home Screen prompt, `storage.persist()`,
sync/backup).
*Why:* Safari deletes site data after 7 days without a visit, and iPads are expected to be common.

**D10. No guessing detection or speed thresholds.** Use asymmetric scoring so guessing has negative
expected value.
*Why:* we have no data, and heuristics would punish genuinely fast kids. A scoring structure that makes
honest effort the best strategy needs no classifier.

**D11. Add a "?" (I don't know) button.**
*Why:* rewards honesty and gives the model cleaner data than guesses.

**D12. Reward new mastery only, not activity. Kids choose what to practice, not difficulty.**
*Why:* self-selected easy mode then earns nothing new, which closes the exploit without forcing.
Placement replaces the difficulty menu.

**D13. Weekly goals, not daily streaks. No cross-kid leaderboards.**
*Why:* kids don't control their schedules; broken streaks and comparison across levels demotivate.

**D14. Rewards are musical and informational, to avoid the overjustification effect.**
*Why:* many students are made to take piano. The goal is for them to enjoy it.

**D15. Feedback hints combine mnemonics and landmarks.**
*Why:* the teacher uses Faber + mnemonics; landmark thinking adds speed and leads into intervals.

**D16. Real-piano mic detection is parked; MIDI is not a focus.**
*Why:* we can't gather test data on real pianos, pianos can be out of tune with themselves, and we
won't collect audio data from users. MIDI is too niche and unsupported on iPad.

**D17. Multiple kid-selectable visual themes, as a separate lane of work.**
*Why:* ages span ~5–17 with varied tastes.

**D18. Documentation lives in the git repo; decisions are recorded here.**
*Why:* chat sessions are lost and people forget. Undocumented decisions don't exist.

---

### 2026-11-24: Engineering process

**D19. Git flow: `feature/*` → `develop` (staging) → `release/*` → `main` (prod). Hotfixes branch from
`main`, merge into `main`, then `main` is merged back into `develop`.** During the prototype phase we
commit directly to `develop`. See CONTRIBUTING.md.
*Why:* the team's standard flow; staging verification before every release.

**D20. Commits are brief, simple, and clear.** No strict convention.

**D21. Tests: Vitest unit + Playwright e2e (Chromium + WebKit/iPad viewport), with enforced coverage.**
*Why:* the user experience is crucial; WebKit is our proxy for iPad Safari.

**D22. Infrastructure is Terraform; hosting is Cloudflare (free tier); CI/CD is GitHub Actions.**
CI must be thorough but not redundant: the full suite runs on PRs, and post-merge runs only deploy +
smoke tests.

**D23. The repo is public.** No secrets, no student data, licensed third-party assets only.

**D24. Domain: a subdomain of jpatrickbeal.com** (exact names TBD).

**D25. v0 stack: Vite + TypeScript, no UI framework; hand-drawn SVG staff using Bravura glyph outlines
(SIL OFL).**
*Why:* a tiny bundle and fast on old iPads. Custom SVG gives exact hit areas for later modes (Place It)
and easy theming. Bravura is the reference SMuFL font and renders the same everywhere (unlike Unicode
music symbols). We'll revisit a framework if UI complexity grows.

---

### 2026-11-24: Prototype v0 build

**D26. v0 learner model:** a per-item Elo-style recall logit that decays with time
(`logit − log2(1 + hours/stability)`). Stability grows only with *spaced* correct reviews (cramming
barely helps). Step sizes are asymmetric: correct +1.4·(y−p), wrong −2.0·p, "?" −1.0·p. Speed is
judged only against the kid's own baseline (fluency factor ≥ 0.6, never a penalty for fast answers).
Selection targets ~80% predicted success. See `src/core/engine.ts`.
*Why:* simple, explainable, and runs in the browser. Simulations in the unit tests verify that a
random masher earns no mastery and settles around 10% estimated recall, while an honest learner earns
silver in about 4 correct answers per known note.

**D27. Reward tiers:** **silver** = recall estimate ≥ 0.85, ≥ 3 correct, fluent for this kid;
**gold** = still silver on a *later calendar day*; **polish** = a mastered note that had faded
(recall < 0.6) is fresh again. Levels never go down. Faded keys look dim ("needs a polish") instead of
being taken away.
*Why:* gold measures retention, not cramming. Polish rewards spaced review without punishing the kid.

**D28. New notes unlock one at a time** once ≥ 80% of the clef's unlocked notes have been seen at least
twice and have recall ≥ 0.75. Order: guide notes first, then outward by distance from the nearest guide
note.

**D29. Teach before testing:** the first time a note appears, it's introduced ("Meet G!") with its
name and hints before being quizzed.

**D30. Correct answers auto-advance; wrong answers and "?" wait for "Got it".**
*Why:* the kid has to actually see the explanation; there's no extra friction when they're right.

**D31. The progress code omits the confusion matrix and recent errors** (short-term diagnostics).
The item order in `ITEMS` is append-only because the code format depends on it.

**D32. e2e on hosts without Playwright WebKit:** `NO_WEBKIT=1` swaps the iPad project to emulated
iPad (viewport + touch) on Chromium. CI always runs real WebKit.
*Why:* the dev machine (Arch) lacks the Ubuntu libraries Playwright's WebKit build needs.

---

### 2026-11-24: First play-test fixes

Play-test feedback: *"Pacing is too slow at the very beginning, then too fast in the middle, and then
I just got stuck getting the 3 different octaves of C … 18-19 out of 20 questions would be C. Becomes
very easy to game, and very boring."* A simulation reproduced it (18/20 C picks in session 1; bass
notes abandoned at ~0.1 recall). There were three causes, fixed below.

**D33. Hand-written teaching order; the first 7 notes of each clef cover all 7 letters.**
Treble: G4 C4 A4 F4 E4 B4 D4, then C5 D5 E5 F5 G5 A5. Bass: F3 G3 E3 A3 D3 C3 B2, then G2 A2 C4 B3 F2 E2.
Replaces the computed "guide notes first" order.
*Why:* starting from all the guide notes put 4 Cs among 6 starter notes. Since answers are letters,
pressing "C" was right two-thirds of the time. The order lives in `src/core/items.ts` for the teacher
to review.

**D34. Selection weights notes by need (1 − recall); weak notes are never abandoned.** It replaces
"closest to 80% predicted success", which penalized weak notes as much as easy ones and made them
vanish. Additions:
- a success controller (rough patch → lean on known notes; cruising → harder notes);
- the same answer letter twice in a row is discouraged;
- with both clefs, attention is split by clef first, and the weaker clef gets the bigger share.

Unlocking now requires every open note to be solid (seen ≥ 2×, recall ≥ 0.7), allowing 1 weak note per
8 open notes so one stubborn note can't block progress forever.
*Why:* this fixes "too fast in the middle" (new notes used to stack on top of weak ones) and the
abandoned-notes bug. Regression tests cover each failure mode.

**D35. New notes are quizzed first, then taught on "?" or a miss (supersedes D29).**
*Why:* the meet card made the start slow, especially for kids who already know their notes. The
pretesting effect says attempting before seeing the answer helps retention even when the attempt is
wrong, and the "?" button makes not knowing cost little.

### 2026-11-24: Owner decisions

**D36. License: MIT.**

**D37. Hostnames: `notepractice.jpatrickbeal.com` (prod) and `notepractice-staging.jpatrickbeal.com`
(staging).** "musicnotes" was avoided because Musicnotes is an established sheet-music brand.

**D38. Terraform state lives in Cloudflare R2** (S3-compatible backend, free tier).

### 2026-11-24: CI/CD and infrastructure

**D39. Branch protection on `develop` and `main`, enforced for admins:** PRs only, required check
`ci-ok`, the branch must be up to date, 0 required approvals (solo team), no force pushes or deletions.

**D40. One required check, `ci-ok`**, which always runs and fails only if a needed job failed or was
cancelled. Jobs skip by path (docs-only → no tests; infra plan only when `infra/` or workflows change).
*Why:* required checks combined with workflow-level path filters would leave docs-only PRs blocked
forever.

**D41. A separate Pages project per environment** (`notepractice`, `notepractice-staging`), direct
upload via wrangler from Actions (no Cloudflare Git integration). One state file per environment in
R2, with native S3 lock files.
*Why:* each environment has its own custom domain and production deployment, with no reliance on
Pages branch-alias routing. CI stays the only path to deploy.

**D42. Deploys run `terraform apply` every time,** then build → deploy → `@smoke` tests against the
live URL. Production also tags `v<package.json version>`.
*Why:* apply is a cheap no-op when nothing changed, guarantees the project exists, and surfaces drift.
Smoke tests (not the full suite) avoid repeating what the PR already proved.

**D43. Supply chain:** actions are pinned to commit SHAs; Dependabot sends weekly grouped updates to
`develop`; the provider lock file has hashes for Linux, macOS, and Windows; Node is pinned in
`.node-version`.

**D44. Security headers via `public/_headers`** (nosniff, frame deny, referrer policy, permissions
policy denying camera/mic/geolocation). Staging adds `X-Robots-Tag: noindex`.

**D45. Staging's noindex header goes inside the existing `/*` block of `_headers`.** The smoke test
checks headers only our file sets (X-Frame-Options, Permissions-Policy).
*Why:* the first deploy appended a second `/*` block, which silently replaced the first, so our
security headers were dropped. The original smoke test checked `nosniff`, which Pages sends by default,
so it passed without proving anything.

---

### 2026-11-24: Parallel feature work (PRs #4 PWA, #5 Themes, #6 Letter Math)

Built by three engineers in separate git worktrees; decisions are recorded here by the lead at merge.

**Offline & install (PR #4)**

**D46. Hand-written service worker plus a tiny Vite plugin, not vite-plugin-pwa/Workbox.**
*Why:* the app shell is a few files on one route. About 80 readable, unit-tested lines give exact
control of updates with no runtime dependency shipped to iPads.

**D47. New versions never take over mid-session.** There's no automatic `skipWaiting`. An update found
at launch (before any interaction) applies immediately; otherwise a "tap to refresh" banner shows on
the home screen only.
*Why:* a reload mid-question loses the kid's session and feels broken.

**D48. The service worker serves the page cache-first, from the same version as its assets.**
Freshness comes from a content-hashed `sw.js` (`no-cache`, `updateViaCache: 'none'`) and an hourly
update check when an installed iPad app resumes. The page is precached as `./` because Pages redirects
`/index.html`.

**D49. Stay on localStorage; IndexedDB is deferred.**
*Why:* Safari's 7-day eviction and `persist()` treat both the same, so there's no durability gain. The
state is tiny, and the synchronous API keeps boot simple. Revisit for sync/workers.

**D50. The install tip's "Not now" snoozes for 30 days** (never shown once installed). The Save screen
shows how safe the kid's progress is on this device (`persisted()`, iOS, standalone).
*Why:* installing is the main defense against iPad data loss, so a gentle monthly reminder is
justified.

**Themes (PR #5)**

**D51. Theme tokens live in `src/core/themes.ts`.** Every theme must pass the `CONTRAST_CHECKS` unit
gate: AA text 4.5:1, UI parts 3:1, and a ΔE distance between mastery levels.
*Why:* a single source of truth, so a new theme can't ship unreadable.

**D52. Six launch themes, named by mood and never by gender:** Sunny (default), Ocean, Forest, Candy,
Space (dark), Studio (minimal). Only system fonts and CSS-only decoration (no web fonts, images or
dependencies).

**D53. Mastery levels don't rely on color alone:** locked keys are dashed with no letter, and learning
letters get a halo.

**D54. The theme is applied before the first render, and `theme-color` is set at runtime.**
`Settings.theme` is optional; unknown ids fall back to Sunny.

**Letter Math & engine (PR #6)**

**D55. All modes share one engine** (`ItemSet` + `createEngine`). Each mode keeps its own learner model
and speed baseline. Name It's behavior is unchanged.
*Why:* every future mode gets need-based selection, anti-gaming scoring, and the reward tiers for free.
Letter counting is slower than reading a note, so baselines must not mix.

**D56. Letter Math ladder:** next up → next down → skips (C E G B D F A) → intervals, up then down, in
the order 2nds, 3rds, 8ths, 5ths, 4ths, 6ths, 7ths. Interval start letters follow the circle of
fifths. The first open items have varied answers; G→A (the wrap-around) is the 4th item.

**D57. Interval hints count the starting letter as 1 and show the walk.** After each answer, the start
note then the answer note plays (relative pitch, D3/D4).

**D58. Progress code v2 adds a Letter Math section.** v1 is still written until Letter Math has been
played, and v1 codes always decode.

**D59. The weekly goal counts practice in any mode.**

### 2026-11-25: Phase 1 build loop (PRs #55–#61)

**Faster pacing (PR #55)**

**D60. Fast track: shortcuts need a run of correct answers.** First-try credit needs 2 right in a row first (1 for Name It), and cascades need 4.
*Why:* a guess is right 1 time in 7, so a run is cheap for a kid who knows the material and practically impossible for a guesser. That keeps D10 (no guess detection, no speed limits) intact.

**D61. First-try credit:** a fluent correct first answer during a run sets recall 0.9 and stability 72 h, and counts as solid after one sighting.
*Why:* knowing an item before it is ever taught is strong evidence of long-term knowledge. Requiring two sightings each was most of the early grind.

**D62. Transfer within a Letter Math rung; ace two and the rest of the rung opens.** Siblings count at `min(recall, lifetime accuracy)`, transfer only raises an estimate, and there is no transfer across rungs or between Name It notes.
*Why:* items of a rung are the same skill. Cross-rung transfer (next letter to 2nds) overloaded the kid who knows steps but not interval names, so each rung tests out on its own, which is still quick for 2nds and 3rds.

**D63. A correct answer after a break never counts for less than with no break.**
*Why:* the old update ran on the decayed estimate, so a kid who was always right could sit below the unlock bar indefinitely. Forgetting still drives selection, dusty display and the size of a miss.

**D64. Unlock check (amends D34): weak = struggling on the last evidence (< 0.7) or dusty (< 0.6 with time). At most 2 weak items, plus the 1-per-8 rule.** An open item counts as solid after `minSeen` = 2 answers, or after one if it earned first-try credit (D61).
*Why:* "haven't checked in a day" isn't "piled-up weak". The old rule made the review load grow with the open set. The cap of 2 keeps a large set from carrying many struggling items.

**D65. While cruising, ask brand-new unvouched items first.**
*Why:* they're what holds up the next unlock. It extends D34's "cruising → harder items".

**D66. Silver after 2 correct answers if the item was never missed (amends D27's "≥ 3 correct"), with a run of at least 3 correct in that lane.** Recall >= 0.85 and fluency are still required. The run counts this answer and lives in `state.runs`, which persists across days. After any miss or "?", or without that run, silver takes 3 as before. Strict pacing keeps 3.
*Why:* the fast track spreads a good session over many new items, so a kid who aced everything earned almost no silver in session 1. Two fluent answers in a row with no miss is reliable evidence, and a guesser manages it only rarely. Gold still requires a later day, so retention is still protected.

**Known and accepted (PR #55):** a random guesser can occasionally unlock a Name It note via a lucky streak (2 in 4,000 simulated runs); unlocking adds practice, not reward.

**Accidentals model (PR #56)**

**D67. Accidental ids are `<Letter><#|##|b|bb><octave>`, and naturals never carry an `acc` key.**
*Why:* existing ids (`C4`) and stored progress stay byte-for-byte identical; ASCII ids are safe in progress codes, URLs and CSS selectors.

**D68. Kid text uses real symbols (`displayName`: F♯, B♭, F𝄪, B𝄫); screen readers get words (`spokenName`: "F sharp").**
*Why:* kids should see the symbols they'll see in real music, and screen readers say "#" and "♭" badly.

**D69. `spellings()` lists single accidentals by default and doubles only on request, ordered natural → ♯ → ♭ → 𝄪 → 𝄫.**
*Why:* the enharmonic rung (C♯ = D♭, E♯ = F) needs single accidentals. Doubles are rarer, so they're opt-in for later key-signature or chord-spelling content.

**D70. The accidental is drawn in the note's own color (shares `.staff__note`).**
*Why:* it's part of the note being read, so it should follow correct/wrong/reveal feedback. This also needs no CSS change, so it doesn't collide with the worlds restyle.

**D71. `parseAnswerName` accepts ASCII (`F#`, `Bb`) and Unicode (`F♯`, `B♭`, `𝄪`, `𝄫`, `♮`), letter case-insensitive.**
*Why:* laptop typing (#33) and on-screen buttons can both feed one parser.

**On-screen piano (PR #57)**

**D72. Piano input fires on `pointerdown`, and the click that follows a release is swallowed (600ms window from pointerup).** Enter and Space are handled on `keydown` (auto-repeat ignored), and bare assistive-tech clicks still press.
*Why:* it responds instantly on iPad and gives exactly one press per pointer, however long the key is held, because the click always arrives right after the release. A `pointercancel` opens no window. Keyboard presses bypass the click path, so a pending swallow can never eat them. VoiceOver and switch access only send clicks, so clicks can't simply be ignored.

**D73. While one pointer is down, other pointers are ignored (no chords).**
*Why:* no planned mode needs chords. A palm or second finger shouldn't count as an answer.

**D74. The piano may grow wider than a narrow container, up to the viewport minus 32px, to keep white keys ≥ 44px.**
*Why:* the 960px app column leaves 42px per key for 3 octaves, below our touch-target rule. Breaking out of the column, centered, is less invasive than widening `#app` for every screen. Phones and portrait iPads can't fit 22 keys at 44px, so modes there need smaller ranges.

**D75. Disabled keys use `aria-disabled` and stay focusable, rather than the `disabled` attribute.**
*Why:* focus isn't lost when a mode disables input between questions, and screen readers still announce the keys.

**D76. One tab stop with roving tabindex; arrow keys move by semitone in pitch order.**
*Why:* 49 Tab stops would be unusable, and pitch order matches what a player expects on a piano.

**D77. Mark icons: ✓ right, ✗ wrong, ◎ target, ★ found, ◇ hint (dashed ring, key keeps its own color). The mark is also spoken in the aria-label.**
*Why:* D53 says color alone is never the cue. A hint keeps the key's color so it nudges without looking like the answer. Marks never add letters, so `labels: 'none'` stays answer-free.

**D78. The piano's color pairs are checked in `PIANO_CHECKS` (`tests/piano.test.ts`) for now.** The focus ring uses a per-fill `--ring` color because the existing `reveal` token is too light against `keyWhite` in Space.
*Why:* this avoids a merge conflict on `themes.ts` while still gating every theme. Follow-up: move them into `CONTRAST_CHECKS` after the feature/worlds work lands.

**Progress code v3 (PR #59)**

**D79. Progress code v3 is the only format written. It supersedes D58's "write v1 until Letter Math is played".**
*Why:* old cached builds that receive a v3 code show the friendly "different version" message, and the service worker updates them on their next launch. Keeping v1/v2 writers would mean maintaining two encoders and would keep the 9-byte records that blow the QR budget.

**D80. v3 records are 5-byte bit-packed quantized fields. Counts (n, c) are capped at 15 in codes; nothing kid- or teacher-facing may use c/n from imported codes — teacher statistics come from sync.**
*Why:* this keeps the QR scannable iPad-to-iPad (≤ 1,200 characters fully played) while the engine's behavior is unchanged. Level, unlocking and silver/gold inputs come out identical, and recall stays within ±0.04. The engine only needs n ≥ 2 and c ≥ 3.

**D81. v3 ends with a CRC-8 after the CRC-16. Later versions must keep that last byte.**
*Why:* builds from before v3 check a trailing CRC-8 before they read the version byte. Without it they would tell a kid "typo" instead of "different version".

**D82. Fully played code budget: 1,200 characters, enforced by a unit test over CORE_MODES.**
*Why:* scan reliability between two iPads. Faster pacing (#55) fills profiles sooner.

**Staff tap input (PR #61)**

**D83. Placing a note is press, slide, lift: a ghost shows on press, sliding moves it, lifting commits.**
*Why:* committing on lift turns precision into a visible, correctable choice instead of a one-shot guess. A 6-year-old who lands on the wrong line sees it and slides before letting go.

**D84. Sliding off the staff, or a system `pointercancel`, cancels without answering. Esc does the same for the keyboard.**
*Why:* a kid who changes their mind needs a way out that isn't a wrong answer. Asymmetric scoring (D10) makes an accidental wrong answer costly.

**D85. Only the lift answers, and input locks after `onAnswer` until `reset()`.**
*Why:* one input per tap, whatever the hold length, device or follow-up click. Locking means the mode never has to guard against a second answer while it shows feedback.

**D86. The staff is a single `role="slider"` Tab stop whose value text is the position ("2nd line"), never the note name. The hit bands' `data-note` lives only inside the `aria-hidden` SVG.**
*Why:* Place It asks for a name, so announcing names would give the answer away. A test checks that no note letter is announced before `reveal()`.

**D87. Snapping and placement logic live in `src/core/staffTap.ts` (pure and coverage-gated). The DOM component lives in `src/render/staffInput.ts`.**
*Why:* the logic that decides answers gets the core coverage bar. The DOM glue stays thin.

**D88. The color pairs used here are checked in `tests/staff-input.test.ts` for now.** They move into `CONTRAST_CHECKS` once feature/worlds lands.
*Why:* this avoids a merge conflict on `themes.ts` while still gating every theme.

**D89. Line and space bands are ~22px tall (min 16px), a deliberate exception to the 44px touch-target rule.** Re-check on a real iPad with a 5–6-year-old; no physical device test has been done.
*Why:* lines and spaces are 9px apart on a real staff, so 44px per position would make the staff more than 600px tall. The ghost preview, the gutter pips and the 36px slide-off slack are what make the smaller bands workable.

**D90. `data-note` (the note name) ships in the production DOM**, on the hit bands inside the `aria-hidden` SVG, so e2e can find positions.
*Why:* screen readers don't read it, but anyone inspecting the page can see the answer. That is acceptable for a kids' app.

**Illustrated worlds (PR #58)**

**D91. Each theme is an illustrated world: an inline-SVG ground strip plus a few separate sprites, and one mascot drawn on a shared face rig.**
*Why:* the owner asked for something more engaging than a colored screen. Inline SVG keeps the art original, offline and small (about 20 KB gz in total), and themeable.

**D92. Celebration size follows real progress.** A correct answer gets a small burst under 700 ms; only new silver/gold gets confetti, the flying key and a cheer.
*Why:* D12 and D14. The big moments must mean "you learned something", and nothing can be farmed.

**D93. Wrong and "?" get no particles and a shorter, gentler mascot reaction than a correct answer.**
*Why:* if a miss were more fun than a right answer, kids would miss on purpose.

**D94. Nothing moves over or behind the staff while a question is up.** Sky sprites pause, ground sprites move only when clear of the staff, and leftover particles are cleared.
*Why:* the seductive-details effect. Motion belongs to feedback and reward moments.

**D95. Calm mode is a setting that the OS reduced-motion preference also forces on.** It removes ambient motion, particles, the flying key and the journey and switch slides, but keeps the mascot's expressions.
*Why:* some kids and teachers need less motion, and the feedback should still be understandable.

**D96. The selected control uses its own token (`selected`) and must reach 3:1 against unselected ones and against the card.**
*Why:* the old Space segment was nearly invisible. A rule in the contrast gate keeps any new theme from repeating that.

### 2026-11-26: Phase 1 build loop, batch 2 (PRs #64–#85)

**Play shell (PR #64)**

**D97. Turn-based, one-outcome-per-question modes go through `PlayShell`; a new mode is a `PlayMode` object, not a new flow.** Real-time (Note Catcher timeouts) and multi-pick (Find All) modes may extend it with hooks.
*Why:* the answer and advance guardrails (D11, D15, D30, D35) are enforced in one place for every mode that fits, so they can't drift.

**D98. The shell, not the mode, appends "Got it →" and decides auto-advance vs. wait.**
*Why:* a mode can't auto-advance a wrong answer or skip the explanation. It only picks the correct-answer delay (`correctMs`); silver and gold always get 1600 ms.

**D99. The shell is generic over the answer type; correctness comes only from `engine.grade`.** `AnswerInput<A>` takes item ids and has an optional `dispose()`.
*Why:* Place It, accidentals, Word Decoder and Find All need non-letter answers, partial key entry and listener cleanup.

**D100. `AnswerInput` is the seam for answer UIs** (`setEnabled`, `markRight`, `markWrong`, `fromKey`).
*Why:* accidentals and Word Decoder can swap the pad without touching the flow.

**Engine: generic answers (PR #65)**

**D101. The engine is generic over the answer type; Name It and Letter Math stay letters.** An item's `answerOf` is both its teaching answer and its answer key; `isCorrect` is optional and only for modes with several valid answers.
*Why:* one engine keeps need-based selection, asymmetric scoring and reward tiers (D55) for every answer type, and `answerOf` as the key keeps D33's rule meaningful for all of them.

**D102. Canonical (progress-code) order is declared separately from teaching order, per item set, and is append-only.** `defineItemSet` throws if it isn't exactly the set's items, and `tests/canonical-order.test.ts` pins every index. This supersedes D31's "append to the flattened lanes" convention.
*Why:* appending to the lanes would shift every bass index and silently corrupt saved codes. An explicit order makes a missing append fail loudly at load time, and teaching order can be edited without touching saved progress.

**D103. Every mode must pass the shared guardrail suite (`tests/guardrails.test.ts`) before it ships.** A random guesser unlocks nothing and stays below 50% recall; a button-masher unlocks nothing; "?" costs less than a miss; the first three open items in a lane have different answers; picks go through `engine.selectItem`; replaying mastered material earns nothing.
*Why:* the guardrails (D10, D12, D33, D34) belong to both the engine and the content, so each mode has to prove them in one place.

**D104. Modes should offer at least 5 answers, or add content-level protection.** The suite allows one lucky silver for the 3-answer test mode and none for letter modes.
*Why:* with 3 answers a random guesser stumbled into a silver in 2 of 5 runs of 600 guesses (0 of 5 for 7 letters). A 2-answer mode like step/skip would be easy to game with this engine as tuned.

**D105. The pre-#18 lockstep reference (`tests/reference/`) is temporary.** Whoever next changes the learner model on purpose deletes it and `tests/lockstep.test.ts`. The golden order test is permanent.
*Why:* the lockstep test proves a refactor changed nothing; afterwards it would only block intended tuning.

**Audio (PR #66)**

**D106. Sequences are scheduled on the audio clock with a 0.2 s look-ahead and a 25 ms timer.**
*Why:* setTimeout-based playback drifts and stutters when the main thread is busy (rendering SVG, particles); the audio clock doesn't.

**D107. `stopAll()` is called when a screen closes, and muting calls it too.**
*Why:* a tune must never keep playing after the kid leaves the screen or turns sound off. Wiring it into each screen is a one-line follow-up in `app.ts`.

**D108. Polyphony cap of 16; melody outranks chord, which outranks bass, when voices are stolen.**
*Why:* old iPads stutter with too many oscillators, and losing accompaniment is far less noticeable than losing the tune.

**D109. Chord and bass voices use fewer, rounder partials, a slower attack, a darker filter and lower levels.**
*Why:* accompaniment must support the melody, not compete with it.

**D110. The silent-switch fix is a generated silent WAV looped in an `<audio>` element, started in the unlock gesture and paused while muted.** Not yet checked on a real iPhone.
*Why:* iOS routes media elements through the playback channel, which ignores the ring/silent switch. Generating the clip avoids a binary asset and a precache entry, and D4 (sound always on) is what makes the switch matter.

**Multi-note staff (PR #67)**

**D111. Long phrases scroll, they don't wrap, and are never drawn below 1.8 CSS px per unit.** Past `maxWidth` the SVG sets `data-scroll` inside a focusable, labelled region.
*Why:* wrapping needs a clef per system and breaks stable `data-index` and cursor tracking. Kids follow one line.

**D112. Without `beats`, events are whole notes with no stems.**
*Why:* this matches the Name It look; stems and values appear only when a mode asks for them.

**D113. Note names reach the DOM only after answering.** The group label is "note 3 of 6" until the event is answered, and the SVG label never lists notes. Visible labels are drawn only for events the caller names.
*Why:* the answer must not leak to screen readers or DOM text.

**D114. Stem rule: down from the middle line up; chords use the average of the extreme notes; stems are 3.5 spaces and reach at least the middle line.** Accidentals in chords go into columns top, then bottom, then middle when they would sit under 6 positions apart.
*Why:* standard engraving, so what kids see matches printed music.

**D115. Right and wrong are marked with ✓ and ✗ above the event as well as by color.**
*Why:* D53 says color alone is never the cue.

**D116. The cursor is a tinted box (16% `--primary`) with an outline, and has no animation.**
*Why:* it is visible without relying on color, and there is nothing to gate on reduced motion. A per-theme test checks it against ink, line, right, wrong and reveal.

**Ledger lines (PR #71)**

**D117. A hint counts only from a guide note taught at or before the note.**
*Why:* a hint must never point at a landmark the kid hasn't met.

**D118. High C and Low C are taught first among the far notes** (treble C6 B5 A3 B3; bass D4 E4 C2 D2), with no letter repeated back to back.
*Why:* the guide notes anchor the hints for their neighbours (D33).

**D119. New ledger notes are appended to `CANONICAL_ORDER` at 26–33.**
*Why:* D102 is append-only, so old codes decode unchanged.

**D120. Hint text for all items is pinned by a table test.**
*Why:* a hint change should be deliberate.

**Placement core (PR #73)**

**D121. Placement is a binary search with 2 correct answers per level and spot checks, and takes at most 15 answers.**
*Why:* two right per level makes a lucky guess 1 in 49 per level, and three spot checks below the frontier make a lucky placement about 1 in a few thousand, with no guess detector needed (D10).

**D122. Placement answers are evidence, not play: no run, no first-try credit, no unlock, no silver, gold or polish.**
*Why:* this keeps D12 (rewards only for new mastery in play) and stops the fast track from counting the same answers twice (D101–D105).

**D123. Placed items start at recall 0.75 and unseen, so they stay weak until answered.**
*Why:* a wrong placement is corrected by the normal need-weighted engine within a session, and a right one is confirmed just as fast by first-try credit.

**D124. Placement runs only on a fresh lane, and needs an answer space of at least 5.**
*Why:* it is a start, not a way to reset progress, so it can't farm or wipe anything. A 3-answer mode would make a lucky level 1 about 1 in 9 (D104).

**D125. Placement answers count as practice days and feed `confusions` and `recentErrors` for the items that open.** Answers on items that stay locked above the final open set are not recorded.
*Why:* a placement day is real practice. Locked items keep their intro and transfer prior, which is the simplest option.

**D126. Errors are asymmetric on purpose: under-placement is cheap, over-placement is not.**
*Why:* the fast track climbs quickly from too low, while too high puts struggling items in front of a kid.

**Compact progress codes (PR #74)**

**D127. Compact-gold layout is signalled per section by `recordLen = 0` plus a layout byte, and is written only for sections that contain a gold item.**
*Why:* the decoder already rejects `recordLen < 5` as "different version", so no layout change is ever silent. Sections without gold stay byte-identical.

**D128. Gold records keep m, s, hours since last answer, and n/c, and drop rt and silverDay (decoded as 0 and -1).**
*Why:* the engine never reads rt or silverDay for a gold item, while n and c still feed the transfer prior. Teacher statistics come from sync (D80).

**D129. The QR carries `#import32=` with uppercase base32 as a two-segment (byte + alphanumeric) code. `#import=` base64 links and text codes stay valid.**
*Why:* `#` and `=` aren't QR alphanumeric characters, so the URL stays readable to phone cameras, and a distinct key avoids guessing the encoding.

**D130. Tests keep a frozen copy of the previous codec (`tests/fixtures/codec-v3-frozen.ts`) and golden v3 fixtures. The frozen copy is never edited.**
*Why:* "an old decoder says different version" and "the new codec matches the old one" can only be shown against the real old code.

**D131. From this build on, unknown `#import<key>=` keys say "different version".** Builds from before this change ignore `#import32=` and land on the home screen, silently when offline.
*Why:* when online, the service worker update reloads the app at launch and keeps the fragment, so the new build opens the import screen. This is a known gap until then.

**Mode registry (PR #76)**

**D132. A mode is one `defineMode` file plus one line in `src/ui/modes.ts` (and one permanent `CORE_MODES` entry); the app never names a mode.**
*Why:* parallel modes touch only their own files, and nothing in the app can drift from the mode list.

**D133. The home screen lists modes as cards under fixed group headings. A locked mode is shown with a friendly reason, never hidden, and can't be selected.** The chosen card is marked by a check and outline as well as color.
*Why:* kids should see what is coming and what unlocks it (D12), and D53 says color is never the only cue.

**D134. Choosing a mode or clef redraws only the practice card, and the Start row is sticky.**
*Why:* with about ten modes the list scrolls, and picking a card must not jump the page or hide Start.

**D135. `Settings.mode` is any registered mode id (unknown falls back to Name It); `Settings.lanes` stores each mode's clef choice, with `clefs` kept as the last choice and default.**
*Why:* old settings keep working, and a mode registered later never breaks a saved one.

**D136. `normalize()` repairs rather than rejects.** Missing or malformed fields take the fresh learner's value, sound fields are untouched, and unknown items and fields are kept. A save with items but no `version` is treated as version 1.
*Why:* a kid's progress must never brick the app, whether from an older build, a partial write or a hand edit (#72).

**D137. Only the active mode's state is written after an answer. My progress shows only modes with progress; the home pill and weekly goal count every mode (extends D59).**
*Why:* ten modes would otherwise rewrite ten learner models on every tap, and an empty map for an unplayed mode is noise.

**D138. A test-only locked mode exists behind `?debug`.**
*Why:* the locked state needs an end-to-end test before any real mode is locked.

**Per-mode import (PR #80)**

**D139. Import is per mode, by the sections present in the code.**
*Why:* older codes and codes from kids who never played a mode have no section. Treating a missing section as "reset" would silently destroy progress.

**D140. Practice days are unioned per replaced mode (capped at 21), not replaced.**
*Why:* the weekly goal is device-wide, and a code must never lower it.

**D141. A mode with a section replaces the device's learner model wholesale instead of merging items.**
*Why:* merging item by item would mix two learner models and make the code stop meaning what it says.

**Place It (PR #82)**

**D142. Place It's answer is the staff position, and the wrong octave is wrong.**
*Why:* it's the only reading that tests octave placement. Kids need "the one an octave higher" feedback, not a free pass.

**D143. When a clef offers several of a letter, the prompt says "the lower/higher G" (lowest, middle, highest for three).** The count runs over the whole item list so the wording is stable.
*Why:* otherwise a right placement can be marked wrong for an ambiguous question.

**D144. The question is silent; the pitch plays with the answer.**
*Why:* sound at question time would let a kid with a good ear skip reading. D3 and D4 still hold, since every answer sounds.

**D145. Place It ships 12 notes per clef (24 items), derived from Name It's order.**
*Why:* this keeps the progress code small and hint anchoring in step with Name It.

**D146. Place It owns its canonical order (`place:` ids), tag 3.**
*Why:* it is independent of Name It's list, so editing one never moves indices in the other.

**Placement UI (PR #83)**

**D147. Placement is offered on the first Start of a fresh lane only, as two equal choices, neither focused.**
*Why:* D12 (kids choose what to practice), and "offered, not forced": a kid who wants to begin at the beginning is never nudged.

**D148. During placement every answer gets the same neutral "Thanks!"** There are no right or wrong marks, no teaching and no medals. The ask-time note still plays (D4).
*Why:* answers are evidence, not play. Showing a miss would turn a warm-up into a test.

**D149. With several clefs chosen, only the first fresh lane is placed.**
*Why:* 15 answers per lane would stretch a one-minute warm-up. The other lane starts at the beginning, which errs toward placing low.

**D150. Quitting mid-round discards it; nothing is saved and the offer returns.**
*Why:* a partial round is weak evidence, and a kid who stops isn't asking to be placed.

**D151. The result line is mode-owned (`placedLine`) and never shows a score.**
*Why:* a number would turn placement into a grade. A starting place is all the kid needs.

**Note Catcher (PR #78)**

**D152. Key names aren't spoken while a question is open.** Each key's accessible name is its place ("Piano key 5 of 17"); keys are named again after the answer.
*Why:* the letter-to-key mapping is what this mode teaches, and a spoken name per key would turn it into Name It for a screen reader user.

**D153. Nothing sounds when a question appears.** The pressed key sounds, and after a miss or "?" the right key sounds too.
*Why:* the pitch of the shown note would let a kid hunt for the key by ear. D4 still holds, since every note answered plays.

**D154. Narrow screens show a window of as many white keys as fit at 44px or more (at least 6), at a random offset. Wide screens show the whole range.**
*Why:* keys stay at least 44px at every supported width, and the window's position says little about the answer.

**D155. A black key is not an answer.** It shows a gentle tip and isn't scored, so the answer space is white keys only.
*Why:* black keys are never right here and overlap neighbours on small screens, so a mis-tap should cost nothing.

**D156. The piano shows no middle-C dot during a question; it appears with the answer.**
*Why:* a dot on every C4 question would let a kid mark C4 by its absence.

**D157. A mode carries its own mini-lessons (`SessionMode.lessons`).**
*Why:* five modes are adding lessons, and one shared table would conflict every time.

**Word Decoder (PR #79)**

**D158. Any wrong note makes the whole word wrong, and a wrong note can't be undone.**
*Why:* an undo would let a kid retry into the answer, defeating asymmetric scoring (D10). A mis-tap costs one word, and the hint teaches the note.

**D159. A Word Decoder item is a (clef, word) pair with the typed word as its answer, graded per word.** All notes right is correct; any "?" with nothing wrong is "?"; any wrong note is wrong.
*Why:* one engine answer per question keeps the shared shell and session unchanged, and "?" costs less than a miss (D11).

**D160. A word opens only when every letter has a silver Name It note in that clef.** The mode needs 5 silver notes in a clef, covering the starter words. A fresh model with no Name It source opens only the starters.
*Why:* word mastery must not stand in for note reading. Replaying a mastered word earns nothing (D12).

**D161. Notes for a word are drawn fresh each play from the kid's silver Name It notes, in any octave.** Ledger notes appear only once silver there.
*Why:* the picture can't be memorized, and the kid is never shown a note they haven't earned.

**D162. Later letters of a long word partly measure vocabulary (a kid can predict CABBAGE after C-A-B).** Per-note judging, the silver gate, and one silver and one gold per word bound what that can earn.
*Why:* the design can't stop prediction, so the decision records it and the mitigation.

**D163. Word response time is judged per note (`ItemSet.rtUnits`).**
*Why:* a 7-letter word shouldn't look slower than a 3-letter one against the kid's own baseline (D10, D55).

**D164. Word lists are data in `src/core/words.ts`: only A–G, 3 to 7 letters, original and kid-safe, in Name It's teaching order.** The progress-code order is separate and append-only.
*Why:* a teacher can review and edit words without touching logic or moving saved records (D33 variety).

**D165. Word Decoder's registration uses core tag 7.**
*Why:* it is the number the issue reserved, and tags are permanent (D79).

**Owner decisions**

**D166. Code budget: the progress-code budget is 1,800 characters / QR version 29.** It was set from a real two-iPad camera test on 2026-11-25, where QR codes up to 2,200 characters (v32) all scanned. It keeps one step of margin and supersedes D82's 1,200.

**D167. Phase 2: sync goes ahead after the Phase 1 modes (issue #11).** With sync, the QR will carry only a short sync code. The planner's design (Pages Functions + D1) stands, and it needs D1 → Edit on the Cloudflare token.

**D168. Silver rule: corrupted `best` values clamp to the 0–2 range (3 → 2), so a kid never loses a gold key to corrupted data.**

### 2026-11-29: Catch-up from merged PRs #89–#117

Recorded by the docs scribe from each merged PR's "Proposed decisions" and its review follow-ups, dated by
merge (2026-11-26 to 2026-11-29). Note: PR texts cite the answer-space rule as "D63". In this log D63 is the
first-try break rule. The answer-space rule is D104, refined by D174 below.

**D169. Progress codes: QR only when it fits; the text code always works.** The save screen shows a QR code
only when the code is at most 2,000 characters (QR version 31). The text code is always shown and always works.
The size is a display threshold, not a merge gate, so a new mode can't be blocked by it. Supersedes D166's
1,800-character / v29 budget and turns D82's size limit into a display threshold.
*Why:* the owner's two-iPad test read codes up to 2,200 characters (v32), but a fixed budget gated every new mode,
and a text code has no size limit. About 40 characters of headroom was left after #97, so watch the size as modes grow.
*Source:* #94 (2,000 / v31), #104 (display threshold), #97.

**D170. Note Catcher uses one keyboard, C2 to C6, for both clefs; middle C is the anchor.** The clef changes
only the staff. Middle C is always marked on the keyboard and is never a Note Catcher question. Each question
starts with middle C centered (an instant jump). After a miss the keyboard scrolls to show the tapped key and
the right key together. A touch press scores on release, and only if it was a tap (no travel, no scroll).
Only middle C is named to screen readers during a question. Supersedes D154 and D156, and amends D152.
*Why:* a kid holds one picture of the piano, and switching keyboards by clef hid that. A start position tied to
the answer, or a name on any other key, would reveal the answer. A swipe must scroll and never answer (D10).
*Source:* #90.

**D171. C4 is retired from the keyboard modes that name it.** In Note Catcher and Key to Staff, C4 keeps its
id in `CANONICAL_ORDER` and in `ItemSet.retired` forever. It is never asked and never counts toward unlocking.
Find All is the exception: middle C stays a target there and must still be tapped. Name It and Place It still test C4.
*Why:* a permanent "Middle C" label on a possible answer gives it away. Progress codes index by canonical order,
so these ids can never be removed or reordered.
*Source:* #90, #94, #92.

**D172. The mode chooses the accidental input style, per item.** A mode decides whether an accidental is
answered on the spelling pad (letter plus ♯/♭) or on the 12-key keyboard (pitch), item by item (`styleFor`).
Name It uses pad, pad, keys, keys. A kid's Letters | Keys switch exists only where a mode opts in (`kidChoice`).
A forced style never overwrites the kid's saved preference. The style travels in the answer token (`pad:Db`,
`keys:C#`), so grading stays a pure function of (item, answer). On the pad, an enharmonic spelling is wrong.
*Why:* with a free choice, a kid picks the one-tap keyboard every time and never learns spelling or the
enharmonic rule. A token lets the confusion record tell a spelling error from a key error.
*Source:* #91, #97, #106.

**D173. Black keys are answers only on sharp and flat questions.** A black-key tap on a natural question is
always a no-score tip. Black keys are answers only on sharp or flat questions, and only there do they get the
wide 44px hit area (`bigBlackHit`), because wide areas steal taps from neighbouring white keys. Note Catcher and
Find All grade by key (pitch), not by spelling. Supersedes D155.
*Why:* a tap on a natural question carries no information (the staff says white), and slips are likely, so it
must never cost a kid. On sharp and flat questions the spelling matters, so the black key is the answer there.
*Source:* #106 (the merged rule; the review's blocking item was a scored natural-question tap), #91.

**D174. Answer-space rule: guessers that use what the kid sees must stay near Name It's rate.** Guardrails model
the *effective* answer space, not only the buttons on screen. An informed guesser (uniform over the distinct
answers of the items open so far) and any context-aware guesser (one who uses the lit key, the shown root or the
first note) must earn at most 0.05 silver per run over 10 sessions, and at most Name It plus 0.05 over 60 sessions.
Modes open with at least 5 distinct answers from the first question, where possible. Rates are asserted over many
seeds, never one. This refines D104. Snowman's spell cases have a 0.06 ceiling (see D179).
*Why:* the first open items decide how much a guesser can earn. A guesser who uses the screen answers from a smaller set.
*Source:* #108 (revised after review), #110, #111, #114.

**D175. Letter Math is exempt from the informed-guesser bar; the owner chose its pacing.** The owner kept Letter Math
as it is (#25, 2026-11-29). Its informed-guesser ceiling is asserted rather than met: 0.25 silver per run at 10
sessions and 0.65 at 60, so it cannot quietly get worse. Opening with 4 answers would fix the rate but delay the
slow learner's skip-down mastery to about 61 sessions. D62 (no transfer across rungs) stands.
*Why:* the owner judged the pacing cost too high. Early-rung guessing stays only mildly profitable, and "?" is still the better choice.
*Source:* #25 (owner comment 2026-11-29), #114, #93.

**D176. Find All's 60-session informed-guesser gap is tracked, not exempt.** The 60-session check is marked
`it.fails`: about 0.12 silver per run against Name It's 0.04. It stays open in #115 until a fix or a new decision closes it.
*Why:* unlike Letter Math, nothing has been decided yet, so the gap must stay visible in the suite.
*Source:* #114, #115.

**D177. Find All opens in two stages on the shared keyboard.** Stage 1 is C3 to B4: two keys per letter, one in
each octave. Stage 2 opens only when all seven stage-1 letters are silver. The first wrong tap ends the question
and reveals the targets, with no adjacent-key retry. A "?" after some finds scores as "?", with no partial credit.
Middle C stays a target.
*Why:* the on-ramp is mastered before the wider questions. A "not that one, try again" on near misses would leak
target positions to a guesser. This matches Word Decoder's no-undo rule (D158).
*Source:* #92.

**D178. Snowman Chords: the answer is the two letters above the root.** Spell and build share one key space. The
answer for G is "BD", not the three-letter spelling. The root is given in every question, so the keys stay
distinct across all seven triads. There are two lanes: spell (letters) and build (stacking on the staff). Roots
sit at treble C4 to B4 and bass G2 to F3, so each snowman fits with at most one ledger line and the offered range
is the same for every question. Placement is off, because the answers depend on the root shown. Progress code tag 9 is appended.
*Why:* the real choice is about 49 spellings and about 50 placements, and the guardrails model that. Building trains
the stacking, and spelling trains the letters. A changing range would leak the answer.
*Source:* #110.

**D179. Snowman opens 5 items per lane, with an honest-learner recall floor of 0.69.** The five distinct opening
snowmen keep a guesser near the D174 rate. The honest learner's mean recall is 0.693 with five openers (measured),
which is the floor. Honest silver is the same at 4 and 5 open; unlocks differ only because fewer items stay closed.
Snowman's spell-plus-treble and spell-plus-bass informed-guesser cases have a 10-session ceiling of 0.06. Every
other case keeps 0.05. Measured 0.053 at 150 seeds, within noise of the bar (Name It is 0.034). The guardrail
case takes an optional `itemAnswers` list, because the variety bound assumed chance repeats over the whole space.
*Why:* guessing protection takes priority over the honest learner's mean recall, which moves by about 0.007.
*Source:* #110.

**D180. Step or Skip: interval-number answers, sound after the answer, and the by-ear lane deferred.** Answers are
interval numbers. The two notes play only after the answer, so the sound of a 2nd or a 5th is not a hint before
it. The answer pad shows all of its buttons from the first question. The mode opens five items with five different
answers (`initialUnlock: 5`). This supersedes the earlier "every button from the first question" wording of the
same PR. The by-ear lane is deferred to #109 until it can be made non-guessable.
*Why:* hiding buttons would shrink the guessable space to 2 or 3 answers, which breaks D174. Sound after the answer
keeps D3 and D4 (every answer sounds) without giving the answer away first.
*Source:* #108, #109.

**D181. Echo: relative pitch on the shared keyboard.** The reference note always plays first, and it is shown and
named on the keyboard. Then the target plays. Rounds mix all eight distances (steps, skips, fifths and octaves,
up and down), and the first five open items mix distances across different reference letters. Placement is off,
because ear skill can't be shown at sight. There is no up-or-down rung: two answers are below the 5-answer floor.
With sound off the question can't be answered, and the screen says so. Black keys, 4ths and 6ths, and wider
references are appended rungs after #36. The merged fix holds the reference-aware guesser to 0 silver per run
(it was 4.40 before the fix; `tests/echo-guess.test.ts`).
*Why:* the reference is what makes relative pitch fair (D3). Sound is the content, so muting must not leave a
question silently unanswerable. A guesser who reads the reference and the first few feedbacks must not earn.
*Source:* #111, #106.

**D182. Melody Boss core: tune format, phrase grading and gating.**
- **Tune format:** one clef, a melody with optional chords, and a `credit` with license `original` or
  `public-domain`. Awkward spellings (E♯, B♯, F♭, C♭, double accidentals) are rejected. An optional `key=` is spelling-checked.
- **Grading:** a phrase's answer is the whole note sequence, graded through `submission()`. One slip is allowed
  per 6 notes: `allowedMisses(n) = floor(n / 6)`, so 0 for 3 to 5 notes and 1 for 6 to 8. A slip still shows the
  right note in feedback, and the reward is still earned. More wrong keys than the allowance make the phrase wrong.
  A "?" makes it "I don't know".
- **Gating:** phrases open only when every pitch is silver in Name It (same clef, naturals), and the mode needs 5 silver notes.
  Five phrases open per clef at the start.
- **Registry:** no registry tag until #49.

*Why:* at 97% per-note accuracy an 8-note phrase is right only 78% of the time, so all-or-nothing stalled honest
kids. A guesser still needs all but one note, which stays hopeless. Reading evidence lives in Name It, so no phrase can ask for an unearned note.
*Source:* #116 (update after review).

**D183. Letter Math enharmonics: answered on the pad, rare spellings deferred.** An enharmonic question (another
name for C♯) is answered on the spelling pad only, because the keyboard grades by pitch. E♯, F♭, B♯, C♭ and double
accidentals wait for a later rung. That rung sits at the end of the Letter Math lane, after its earlier rungs.
*Why:* the keyboard can't ask for a different name, and the rare spellings would blur "every black key has two names".
*Source:* #101 (closes #35).

**D184. Name It sharps and flats open after the naturals.** A clef's sharps and flats open only when all of that
clef's naturals are silver. Placement and Word Decoder see naturals only. Both use the input style from D172.
*Why:* sharps and flats are taught once naturals are solid, and they aren't letters for words.
*Source:* #97 (closes #34).

**D185. Placement is offered in Place It, Note Catcher and Key to Staff only.** Find All is not offered placement,
because several taps per question would leak. Word Decoder is not offered it either, because its lane opens only
after Name It silver. Placement "?" and wrong answers on notes the kid hasn't met are not recorded as plays, so
the first session still introduces them.
*Why:* the placement round is a start, not a way to skip the introduction. Recording unmet notes removed it at random.
*Source:* #96, #98 (#84, #95).

**D186. Key to Staff: the clef comes from the lane the kid chose.** Items are (clef, note) pairs from Place It's
notes, minus C4. "Both" lets a kid meet the whole keyboard. Keys are announced by position only during a question,
with the lit key marked "lit up". Hints anchor only to guide notes the kid has already met.
*Why:* the kid never has to pick a clef, which matches the one-keyboard model (D170), and a key name would give the letter away.
*Source:* #94.

**D187. Word Decoder: nearby notes first, and wider leaps as gold grows (amends D161).** Notes are still silver-only
and in any octave. A word starts within 3 steps of the middle line. Each path is drawn at random among the
near-best paths, those whose biggest jump is within 1 step of the smallest possible. The leap allowance grows
with the clef's gold share: each later note has a `goldShare × 0.5` chance of a bigger leap (up to an octave).
*Why:* huge jumps between consecutive notes were the owner's complaint. Random choice among near-best paths keeps
the picture changing, so memorized pictures don't score. Gold share measures reading maturity with no new stored data.
*Source:* #89.

**D188. Sync: one D1 database per environment, and forward-only migrations run in deploy.** Staging and production
each have their own D1 database. Migrations are forward-only (expand, then contract), applied before the new code
ships. A failed or re-run deploy can't corrupt the schema, and the previous deploy keeps working during the rollout.
*Source:* #105.

**D189. Sync: the pepper is generated by Terraform and never rotated.** `SYNC_PEPPER` comes from a Terraform
`random_password` and lives in the private R2 state, so no person handles it. It is never rotated, because
changing the HMAC key would orphan every record. `SYNC_HOST` is set from Terraform, and the Functions refuse any
other Host, so `*.pages.dev` can't be used to get around the zone's WAF rules.
*Source:* #113.

**D190. Sync: the edge rate limit is enabled and is applied at the first production deploy.** The owner added
the Zone WAF Edit permission to the API token and set `ENABLE_API_WAF=true` (2026-11-29, #112). The `/api/*` rule
(60 requests per 10 seconds per IP) is one zone ruleset. It is managed only from production state, because
staging and production share the zone. It is created and verified on the first production deploy (the v0.1.0
release, #37). PR #107 (pending) lowers it to 20 requests per 10 seconds.
*Why:* a zone has one ruleset per phase, so only one state may own it. The rule runs before any Function writes to D1.
*Source:* #113, #112, #37, #107.

**D191. Sync: retention runs as a scheduled job, and URLs stay out of logs.** Records untouched for 400 days are
deleted by a scheduled GitHub Actions job (`retention.yml`, daily against both databases, and on demand). The app
doesn't do it, so it needs no extra token scope or Worker and doesn't depend on traffic. Each run also deletes
expired rate-limit rows. Sync codes are in `/api/sync/<code>` paths, so WAF and Security events and Logpush must
never capture URLs.
*Source:* #105, #113.


### 2026-11-30: Catch-up from merged PRs #107–#145 and owner decisions (#25, #103)

Recorded by the scribe from each PR's "Proposed decisions", its review follow-ups and the code on `develop`
at b2188c3. Where the code and a PR text differed, the code is what is written here. D192–D209 amend or
supersede older entries by number; no older entry was edited.

**D192. Game menu (owner, #103, 2026-11-30): one-tap shelf of every game in five labelled categories, drawn as scenery, with icons on the signs.** Option D won the owner's prototype session. Every game shows on one screen; an "Almost yours" strip lists real next unlocks; one or two suggested games appear as an outline only. One tap starts a game, with no start panel. Locked games stay visible with a kind reason. The owner's "D2" is the scenery version.
*Why not the others:* A (today's picks) hides games a kid has not reached. B (five category doors) takes two or more taps to reach a game. C (an unlock path) is uncategorized, and its artificial locks would turn Name It into a chore and shut weak readers out of ear games (D12, D14).
*Supersedes D133 for the new menu only, when it is switched on (`?menu=new`).* D133 still describes the old menu. Built in #136 (PR #140). The owner's iPad trial and the decision to replace the old menu are open (#146).

**D193. Clef is one global switch in the new menu (Treble / Bass / Both), and Both is the default for new players (owner, #103).** The switch is stored under its own key (`nrp:v1:menu-clef`), so per-game lane choices (D135) are untouched and switching menus loses nothing. Both starts gently (D195). Melody Boss and Word Decoder say "Not open in Bass yet" when a clef is not open. This replaces the earlier Treble default.
*Why:* one switch is one thing to read, and Both matches the owner's suggestion. The gentle start keeps the ladder's "one clef first" rule (design §2).

**D194. The new menu is behind `?menu=new` until the owner has tried it on an iPad; `?menu=old` brings the old one back.** The choice is remembered on the device, and the query is stripped from the address bar. Suggestions: one review game (the most faded mastered notes, at the start of the day) and one new game (never tried, else idle 7+ days), only among games playable in the chosen clef. They are deterministic per day and never scored. "Almost yours" lists only unlocks the existing rules already produce. After a game starts, input is ignored for 300 ms, so a double tap cannot answer the first question.
*Why:* the owner wants to try it on staging before students see it. Suggestions and unlocks reward nothing (D12, D14).

**D195. Both starts gently: one clef alone until that clef has 5 silver notes in the mode, then both (#137, #139).** The clef alone opens 5 notes (D104 and D174: five distinct answers, not three). A joining clef is announced once per clef per mode, by a toast before the first question, which is not a reward (`Settings.clefsSeen`). A clef that Name It already shows the kid reads (5 silver there) counts as known, so a bass reader starts on bass.
*Why:* simulations showed that both clefs at once reaches 5 silver 2 to 5 sessions later than treble alone, and that 3 open answers let an informed guesser earn about five times the silver. 5 was chosen over 3 (too slow for the first clef) and 8 (bass waits 6 to 12 sessions).
*Known gap:* an explicit Treble or Bass alone still opens 3 notes in most modes (untouched, per #139).

**D196. Snowman major vs minor: two appended lanes, not a new mode (#123).** `quality` ("Make D major"): the kid spells the two letters above the root, graded by exact spelling (the same key under another name is wrong, with a gentle note, as in D197). `hear`: three chords play, each from a named root (C, D, E, F, G or A, drawn fresh each question), and the kid marks each major or minor. The six patterns are MMm, mMm, mmM, MmM, mMM and Mmm; all-major and all-minor are never asked. The hear lane is three chords, not four: review showed a four-chord, all-or-nothing pattern stalls an honest listener at 85–92% per-chord accuracy.
*Why:* it is the same skill (stacking thirds), so it is one map and one section in the progress code, and append-only order keeps old codes valid. A bare two-answer choice would be the guessing risk that D174 rules out.
*Known limit (not met):* a context-aware guesser on the quality lane earns about 0.07 to 0.09 silver per run with three candidates, and 0.57 to 0.72 with two in five. These are asserted as measured ceilings in `tests/snowman-quality.test.ts`, not the 0.05 bar. The fix (accidental roots, or diminished and augmented content) is #122.
*Not re-verified:* the rule that both lanes open once the seven natural spelling snowmen are silver is taken from #123's text.

**D197. Key signatures: a key is named by its signature, and the `inKey` rung asks three notes (#118).** Six sharps is F♯ and six flats is G♭. The pad grades the written spelling, and the same key under the other name is wrong, with a gentle "same key, different name" explanation. Keys open by accidental count, alternating sharps and flats (G, F, D, B♭, C, A, E♭, E, A♭), with all nine easy keys open from the start; five and six accidentals come last; no more than six for now. There is no placement round: keys do not predict each other the way adjacent notes do. Two rungs: `name` ("which major key?") and `inKey` (spell three notes written without accidentals, as they sound in the key, for example "F♯ C G♯"). The menu group is "Alphabet & theory".
*Why:* the `inKey` rung was first built with one note. A reviewer measured a guesser who coin-flips it earning about 1.8 `inKey` silver per 10 sessions, so three notes (about 1 in 8 for a guesser) replaced it.

**D198. Melody Boss: a phrase allows one wrong key when it has 5 or more notes (amends D182's slip rule).** `allowedMisses(n) = n >= 5 ? 1 : 0`: phrases of 3 or 4 notes allow none, and phrases of 5 to 8 allow one. D182's `floor(n/6)` is superseded. A slip still shows the right note and still earns the reward; more wrong keys than allowed make the phrase wrong. "?" ends the phrase, and the rest is shown. A black key on a phrase is a tip (it sounds, nothing is scored, the cursor stays). Two stepwise starters (E4 F4 G4 A4 and D3 E3 F3 G3) were retired (their canonical indices stay, never asked) and replaced by E4 F4 A4 G4 and D3 E3 G3 F3, so a stepwise guesser stays at or below the 0.05 bar (#120). The rest of D182 stands.
*Why:* at 97% per-note accuracy an eight-note phrase is right only 78% of the time, and five-note phrases fell to 0.28–0.37 silver for an honest reader at 3% slip. The lead changed the rule after #120's review; the code matches.

**D199. Feedback sound finishes before the next question, in every mode; a right answer in Echo is not replayed (#130, #111).** The shell waits for all sound the question started (`synth.pendingMs()`), so sound and picture agree. A single note counts only 0.5 s toward the wait (`AUDIBLE_TAIL`), because its tail is nearly silent. Echo replays the pair only after a wrong answer or when the kid taps "Hear it again". A reviewer measured Echo at 3.9 s per right answer before this change, and 0.95 s after it.
*Why:* a per-mode patch is how this bug came back. Replaying a right answer would only slow a kid who has already heard the pair.

**D200. Note sounds are real piano samples (Salamander Grand, CC BY 3.0), with the oscillator synth as the always-available fallback (#131).** Samples load on first use and are cached best-effort in their own cache, outside the service worker's install list, so a failed download can never fail an install or update. The piano or the synth is chosen once per note, chord or sequence, so a tune never mixes timbres. Loudness is normalized by RMS across the range, because low notes had vanished on iPad speakers. Attribution is in the README and `public/audio/piano/LICENSE`.
*Not verified:* how the samples sound on a real device. The review ran render tests and e2e, not device listening.

**D201. The silent-mode keep-alive covers every iPhone, iPod and iPad, not only iPhone (supersedes D110's iPhone-only scope) (#129).** iPadOS silent mode mutes Web Audio the same way iPhone does, and the owner confirmed it on a real iPad. Desktop and Android stay excluded, because of the media-notification risk. Audio unlocks on pointerdown, pointerup, touchend and click, and retries `resume()` whenever the context is not running. D110's silent-WAV method stands; only its scope changes.
*Still open:* the iPad silent-mode check is human-only (#132).

**D202. Songs are a reward screen, not a mode (#125).** There are 18 public-domain melodies. A song unlocks when every one of its notes is silver in Name It, in the song's own clef (the same readability gate as Melody Boss, D182). Songs add no learner-model updates, points or weekly-goal credit, and nothing goes in the progress code. Songs avoid accidentals and note values other than quarter, half and whole in v1. "New song" is remembered per device (`Settings.songsSeen`).

**D203. Song play-along has no clock and no score (#135).** A wrong key makes the cursor wait, so the kid finds the right key and the song is always played. Only the first clean play of each song per device earns the fuller celebration (`Settings.songsClean`, per device, not in the progress code). A replay cannot be farmed, and a play with mistakes never earns more than a clean one. On phones songs draw at scale 1.1 instead of 1.8, so 5 or 6 notes are in view.
*Why:* a speed threshold is against D10, and a wrong answer must never be more fun than a right one (D93).

**D204. Compose is a sandbox outside `CORE_MODES` (#126).** It writes with the notes the kid has mastered (silver in Name It). Saved tunes live under their own localStorage key and never in the progress code. Share links carry only the tune text, never a name or an id. The staff shows a ghost head on each open position, with no letter names, because naming them would turn composing into matching labels. The ghost colour is checked to 3:1 in every theme. A saved tune that cannot be opened shows as "Can't open this one", with a two-step delete. Taps on tiny phone rows still need to pick the nearest ghost (#134).

**D205. Sync (client): codes, merge, when it runs, and which server clock to trust (#124).** A sync code is four words from a 512-word list and two digits, about 6 × 10^12 codes. The Save screen's QR holds only `#sync=<code>`, and a joiner pulls the newest progress from the server. Turning sync on and typing a code to join both need the network, and a join never creates a record from a typed code. Sync runs only at start, at session end, on return online, on manual request, and on retry with growing waits (at least Retry-After). It never runs during a game. "Stop syncing" forgets the code on this device only; there is no delete endpoint, and retention cleans up. Merge: the speed baseline comes from the side with more coded answers (tie: the later `last`), and future times are clamped to the server's clock. Both devices must pick the same winner, so the merge works on progress as the code would hold it. `mergeStates` is commutative and idempotent; it is not strictly associative on exact ties (reviewers confirmed the devices still converge).
*Server clock:* dates in a code are written and read against the server's time. The round stops (`clock`: nothing merged, saved or sent) unless the server's `Date` is plausible: no earlier than 30 days before the build's commit date, no later than 5 years after it, and not before the record it just served. If it differs from this device's clock by more than 24 hours, a second health check must agree within 10 minutes. A bad date on a first response stops the round; a bad date on a later response cannot change a round that has already been checked.
*Why:* one wrong `Date` could move every practice day by years, and a device with a wrong clock must still converge rather than ping-pong.

**D206. Sync (server): codes are stored only as an HMAC, and the code travels in a header (#107).** Codes are stored as an HMAC-SHA256 hash with a required `SYNC_PEPPER`, and the code is sent in the `X-Sync-Code` header, never in the URL (URLs are what the logs record). Budgets, per hour: 200 outstanding misses per client and 600 per IPv6 /48, reserved atomically before a lookup, with hits refunded; 5,000 misses overall, which tightens only clients that already have 10+ misses; 60 new codes per client and 1,000 overall. Over budget means 429 for every request, hits included. Unknown and malformed codes get the same 404, and a create on a taken code returns 409 with no record and counts as a miss. Only canonical progress codes are stored (at most 3,600 characters). Stored: the progress code, its version, a timestamp and the HMAC. Records not written for 400 days are deleted by the scheduled job (D191). The request rate is the edge rule (D209).
*Why:* a database dump then holds no usable credentials, and a budget that is charged after the lookup lets parallel requests overspend it (reviewers confirmed the atomic version under concurrency).

**D207. Teacher page (`teacher.html`): online only, unlinked, noindex, and read-only (#143, #145).** It sends only GET and batch POST, so it cannot change a student's progress. The teacher adds each student by name and sync code. Names live only on the teacher's device, and never in a URL, a page title or the history; the detail view is in-page, with no route. A backup import is all-or-nothing, merges by code, keeps existing names, and always asks first. "Remove everyone and forget this device" forgets everything the page stored, and the privacy text says to use it on a shared computer. First look is a baseline: nothing is "new" until the teacher has seen a student once, and marking seen happens on "Got it" or on opening the student, never on refresh. Sorting is by name, or by last practiced (longest ago first), never by score (D13). After a 429 the page waits, as Retry-After says, and keeps that wait across reloads. A doubtful server date shows "Unknown", never a guessed figure.

**D208. Teacher "Worth a look": an item is listed when it is open, answered at least 10 times, has never earned silver or gold, and its learner estimate `m` is below 1.0 (#145).** The list shows up to five items, lowest estimate first, with no percentages. A silver that has faded is a polish, not a tricky item. The code caps the answer and right counts at 15, so right counts are not used: a child who missed 60 times could otherwise read as 100% right. The review asked for this rule, and the code uses `m`.

**D209. The edge rate limit is 20 requests per 10 seconds per IP, not 60 (supersedes D190's 60).** `infra/main.tf` and PR #107 set 20 per 10 s, with a 10 s block, for `/api/*` on both hostnames. The D190 claims that the owner enabled it and that it is applied at the first production deploy are not verified here: #112 is still open and labelled human-only.

**D210. Letter Math 2nds and 3rds (owner, #25): the owner's 2026-11-24 direction, the 2026-11-29 outcome, and a conflict with D62.** On 2026-11-24 the owner decided to keep 2nds and 3rds, delete no item, and let kids move through them quickly, with transfer from the matching next-letter and skip items. D62 (2026-11-25) then allowed transfer only within a rung. #93 found no speed-up that kept the struggle guardrail. On 2026-11-29 the owner decided to keep Letter Math as it is (D175). So the 2026-11-24 transfer idea was not built, D62 stands, and the conflict is not recorded as resolved. The owner should confirm D62 or reopen transfer. #25 is still open with its labels.
