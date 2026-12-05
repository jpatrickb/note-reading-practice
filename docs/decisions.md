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

### 2026-12-01: Catch-up from merged PRs #144 and #148–#160 (D211–D227)

Recorded by the scribe from each PR's "Proposed decisions", its review follow-ups and the code on `develop` at 8b2e1ce.
Where the code and a PR text differed, the code is what is written here, and the difference is noted. D211–D227 do
not edit any older entry. Where a new entry replaces an older one, the older entry is named and left as it was.
Each entry says who decided it: "lead" (taken in a build PR, owner informed) or "owner". Pending owner decisions are
listed in `docs/open-questions.md`, not here.

**D211. Staff engraving: eighths, sixteenths, dots, rests and ties follow fixed rules (lead, #148).** Beams group notes
within one beat (a dotted quarter in 6/8, 9/8 and 12/8), never across the middle of a bar. A beam slants at most one staff
space, and only when the notes move steadily; otherwise it is flat. Stems go down from the middle line and up, and up
below it; a beamed group follows its farthest note. A tie curves away from the stems, crosses bar lines, and its second
note shows no accidental. Whole rests hang from the fourth line, half rests sit on the middle line, others are centred.
Dots sit in spaces, one per distinct space in a chord. Spacing is proportional to duration, with a minimum. A shared
helper, `tuneStaff(t)` (code: `src/core/tuneStaff.ts`; the PR text said `src/render/`), turns a Tune into staff options
for later song and Melody Boss work. Compose splits bars with a dotted-quarter piece only when 1.5 beats remain, so
tunes without eighths split as before. `tests/staff-sequence-baseline.test.ts` pins the output of the existing modes byte
for byte. The proposed Frère Jacques eighths are not applied: they wait for the teacher check (#127).
*Why:* the simplest rules a beginner can read, matching how students count.

**D212. Compose: a tap picks the nearest open ghost note in 2D (lead, #153).** Within a capture radius, the chosen
ghost is the nearest one; the tap shows a ring on it while the finger is down, release places it, sliding to another
ghost changes it, and sliding off the staff cancels. If no ghost is in range, the old rule applies (the row at the tap
height), so "tap anywhere along a line or space" and the locked-position hint still work. A locked row shows the band
only, with no head. The radius in develop is `GHOST_CAPTURE_MIN_PX` 22 to `GHOST_CAPTURE_MAX_PX` 36 CSS px, scaled to the
staff (`captureRadius` in `src/render/staffInput.ts`). The PR text gave one 22 px constant; that is not what develop has.
Other `staffInput` modes (Place It, Key to Staff, Snowman) are unchanged; the behaviour is only in the `pick` option.
*Why:* on phones the rows are 6 px apart, but the ghosts sit in separate columns, so the column carries the intent.

**D213. Compose: open notes are paged on narrow screens, and the mis-tap limits are measured (lead, #153).** Compose
shows 6 open notes per page where the device is touch or narrow (`FINGER_QUERY` in `src/ui/compose.ts`:
`(pointer: coarse), (max-width: 999px)`; the PR text said 700 px, and develop is wider than that) and 9 elsewhere. Notes
are split into evenly sized pages, lowest first, with 44 px Lower and Higher buttons and "Notes 1 of 3". A tap on an
open note on another page still picks it by its row. Measured mis-tap rate (sigma 8 px, aimed at each ghost, 400 taps
per page; `e2e/compose-taps.spec.ts`): the old row rule 32.8% to 63.7%; nearest ghost without paging 1.8% to 26.3%; this
rule 1.5% to 6.2% across 390, 820 and 1180 px and 5, 9 and 17 open. The test fails above 10% or if the gain over the row
rule is under 4x. 44 px targets cannot all fit for 17 notes in 358 px; the phone worst case, 6.2%, is accepted.
*Why:* paging is the only way to keep ghosts far enough apart for a finger; the limits keep future layout changes honest.

**D214. Restore from before the last sync (lead, #152).** The Save screen shows a two-step "Restore from before the last
sync" card, only when the stored backup (`nrp:v1:sync-backup`) is valid and would change something. A restore is exactly
the backup: a game the backup does not mention goes back to not started. The current progress is saved as the new
backup first; if that write fails (quota), nothing changes. If sync is on, it is turned off on this device first and the
card says so, because the next round would merge the restored (lower) progress straight back. If applying the backup
throws, the old backup is put back. A corrupt, oversized or newer-format backup is left in place and the card says it
was left alone. The date is shown only if it is plausible; otherwise the card says the device clock was off.
*Why:* an exact "before the sync" state is the only one a family can reason about, and undo makes it safe. Nothing is dropped.

**D215. End-of-session revisit for a near-perfect session with no silver yet (lead, #149 with #147).** In the last three
questions of a session with at least `REVISIT_MIN` (10) answers and at least `REVISIT_ACCURACY` (85%) right, and no
silver yet, the engine asks an open, never-missed item that was answered at least once and is not yet silver. Otherwise
the usual finish runs. It is `Pacing.revisitNearEnd`: on by default, off in `STRICT_PACING`, and off for Letter Math
(`src/core/letters.ts`). Letter Math stays off pending the owner's decision on #147. Measured: Letter Math's perfect first
session with no silver goes from 3.3% to 0% with the revisit on; 90% learners from 8.2% to 5.7%; no honest learner's
milestone changed in 651 comparisons; the informed guesser's rate is unchanged, because the trigger needs 85% right.
*Why:* a perfect child should not finish with nothing; a guesser cannot reach the 85% trigger.

**D216. Single-clef opening of 5 notes: not decided (pending owner, #141).** Measured: with one clef chosen and the three
usual opening answers, an informed guesser earns 0.181 silver per run at 10 sessions and 0.57 at 60 in Name It, against
the D174 bar of 0.05 and 0.087. Opening 5 notes (`openGentleStart`) brings this to 0.011 and 0.03, at the cost of the
first silver arriving about one session later (a fast learner's first silver moves from 1.00 to 1.86 sessions of
play). Develop applies `openGentleStart` only for Both with one clef already known (`app.ts`, `chosen.length > 1`), so an
explicit single clef still opens 3. Five modes' single-clef guardrails are `it.fails` with a reference, marked UNFIXED.
*Status:* open. The owner has not chosen between 3 and 5. This entry records the measurements only.

**D217. Find All's 60-session informed-guesser rate is inside the margin, not equal to Name It (lead, #149 with #115).**
Over 800 seeds, Find All earns 0.059 ± 0.009 silver per run at 60 sessions, Name It (both clefs) 0.037 ± 0.007, and the
D174 limit is Name It plus 0.05 (0.087). It passes D174, so it is not an exception. The gap is real (about 0.02 to 0.04)
and is recorded as a passing test with 120 seeds. The earlier 0.12 came from 25 seeds (standard error about 0.07). This
closes D176's open gap; D176 is not edited.
*Why:* the margin, not the noise, decides; a 25-seed figure is not evidence.

**D218. Sync size limit is 8,000 characters, with a CI gate at 80% of it (supersedes the 3,600 limit in D206 and
design §6a) (lead, #158).** The worst measured case before this change was 3,991 characters (12 modes, 556 items, a
fully played profile); with the items from #155 and #157 it is about 4,240, and with 50% more about 6,360.
`tests/sync-size.test.ts` fails when the worst case passes 6,400 (80%), so the limit is raised before a child hits it.
`MAX_PUT_BYTES` follows the constant. The stuffing defence compares against the re-encode (plus 16 characters), not the
limit, so the larger limit adds no room to stuff a record. Decode and re-encode cost a median 2.2 ms (p95 3.4 ms) in node,
against the 10 ms Workers free limit.
*Why:* the old limit came from the QR budget, not from the worst case a dedicated child can reach.

**D219. A progress that is too large to sync stops retrying until the next hour (lead, #158).** The sync result `too_large`
is kindly reported: "Nothing is lost: it is all safe on this device. Saving online will start again after an update to the
app." It is also used when the code is over the limit before anything is sent, so nothing is sent. There is no retry
timer. The stored wait `nextAllowedAt` is one hour (`MAX_STORED_WAIT_MS`), which every tab and reload honours, so at
most one attempt an hour, at session end or app start. The pull half still runs. Local progress is never touched.
*Why:* waiting cannot fix a size problem, and retrying only adds load.

**D220. By-ear lanes: left out of muted sessions, never answerable blind, always leavable without a score (lead, #159
with #157, #123 and #111).** A session started with sound off has no by-ear lane (`earGroups` on the mode). Echo, which is
ear all the way, keeps its lane and its own message. If sound goes off while an ear question is up, the kid sees a kind
message, the answer keys and "?" are disabled, and "Skip listening for now" replaces the question with another, with
nothing scored. The rest of that session has no ear questions, even after sound comes back. Turning sound on replays the
question and opens the keys.
*Why:* an ear question is the one place sound is the content; a blind guess teaches nothing, and a locked question
strands a child.

**D221. Step or Skip by ear: a named first note, 14 answers, a gate, and a one-third cap (lead, #157 closing #109).**
A new `hear` lane (canonical items 28 to 41, `ss:hear:<dir><size>`). A natural first note at octave 4, named and shown,
is drawn independently of the item, so its place says nothing. The kid names the interval (2nd to 8th) and the
direction: 14 answers and "?". Replay is unlimited (button and R key). The second note is never shown before the answer.
Order: 2nd, 3rd, 5th and 8th both ways, then the 4th, then 6th and 7th. The lane opens once the reading lane has silver on
2nd, 3rd, 5th and 8th and 12 silver reading items in all (`EAR_GATE_SILVER`); nobody is placed into it. At most a third of
a session's questions are ear questions (`EAR_SHARE` = 1/3). Measured: with the gate, reading silver at 10 sessions is
unchanged (12.6 alone, 12.5 with an ear lane at 60% accuracy). An informed guesser and a single-button masher earn
nothing. **Documented residual (lead decision, owner informed, may veto):** a contour listener, who hears direction and
near versus far and tosses a coin within each, earns 0.91 at 10 sessions and 1.88 at 40, above the 0.05 bar. That is a
real ear skill (register and direction), not a blind guess; ceilings of 1.2 and 2.4 are asserted.
*Why:* ear work needs the interval names first, must not slow reading, and placing sound-only items would be guessing.

**D222. Snowman chord pairs: two chords per answer, all or nothing, are the guess-proof part of the quality ladder (lead,
#155 closing #122).** A new `pair` lane: 12 pairs of two chords, four exact names, canonical items 41 to 52
(`snow:pair:<chord>+<chord>`). They open once ten of the 14 single chords are silver, and never in placement. Pairs mix
roots (B♭, E♭, F♯, A♭, D♭, C♯) and qualities (major, minor, diminished, augmented), with no double accidentals. Both
chords stay on screen while the four notes are entered; a tap on any filled slot clears that note. Measured, pair lane
alone (500 seeds): letters only, third-by-chance with a natural fifth, sign rules, and "fifth follows the root" earn
0.000 to 0.036 silver per run, all at or under the bar. Honest learners who are right on each chord with probability p:
95% earns all 12 pairs by 10 sessions; 90% earns 11.0 by 10 and 12.0 by 40; 85% earns 6.9 by 10 and 11.2 by 40; 80% crawls
(5.8 of 12 at 40 sessions).
*Why:* any single chord is a 1-in-2 guess for a sign-rule guesser; two chords are 1 in 4 or less.
*Residual (lead decision, owner informed, may veto):* a guesser who knows every fifth exactly, and tosses a coin for each
third, earns 0.07 to 0.08 (ceiling 0.12, above the 0.05 bar). Three-chord answers would close it, at the cost of tedious entry.

**D223. Snowman single chords: the introduction is a documented exception to D174 (lead decision, owner informed, may
veto; with D196).** The 14 single natural-root chords stay as the introduction and keep their order and answers. Their
guessers, measured over 150 seeds at 10 sessions alone, are: letters only 0.00; a third-by-chance guesser 0.05; a sign-rule
guesser 0.50; a "fifth follows the root" guesser 1.48. The last two are above the bar and are not met. Their ceilings are
asserted (0.15 and 1.0) so they cannot get worse. The pairs of D222 are what makes the lane guess-proof.
*Why:* a single chord is a 1-in-2 guess for a sign-rule guesser whatever the root; a pair of chords is not.

**D224. One playing window at a time; the play lock fails open (lead, #156).** A session or placement round holds a lock.
A second window asks "You're playing in another window. Play here instead?"; yes takes over, and the first window ends
calmly with a note, keeping what it saved. The lock uses Web Locks where they exist, otherwise a heartbeat key
`nrp:v1:play` (beat 3 s, dead after 10 s). The lock never blocks play: a takeover starts the session within 1 s whatever
the browser does (granted, refused, throws, or never answers), and that start is never asked about again. A play key that
cannot be written means "no lock", not "ended". A property test covers 300 random browser behaviours.
*Why:* this removes concurrent sessions and the multi-tab guessing gain without ever blocking a child.

**D225. Saves merge with what is stored; a deliberate replacement wins through a generation id; unusable stored data is never
overwritten (lead, #156).** A save writes plainly when storage has not changed since this tab's last write; otherwise it
merges per item. A merge keeps the further-along record and never lowers a level; a miss on either side ends a lane's run.
Load a code, reset and restore write a generation id (`nrp:v1:gen`). Only a present, different id means the progress was
replaced; a missing id keeps memory, and nobody writes an id back. A stale tab's session ends between questions, with a
note, after at most one lost answer. Unusable stored text (a newer game, or damaged) is never overwritten: it is kept
aside as up to three copies (`<key>:unreadable[2|3]`), and when there is no room nothing is overwritten. The family is
told once, kindly. Measured: a save costs 2 reads and 1 write (about 0.05 ms plain, 0.34 ms merging). Four tabs answering
at once merge-only earn 0.113 silver per run, against 0.037 with turns, and that gain is what the lock removes.
*Why:* a replacement must win, and no child's data may be lost to a stale or unreadable copy.

**D226. Test stability: the iPad WebKit e2e job runs in three shards, and time budgets scale there (lead, #144, #151, CI).**
The `ipad-webkit` project is split into three shards (`.github/workflows/ci.yml`), and `budget()` (`e2e/support/budget.ts`)
scales the test timeouts by 2.5 there (the project's default is 75 s). `ci-ok` still needs every shard. Other flake fixes
in #144 and #151: Letter Math's steady-reaction session is seeded, so a perfect session always earns silver in CI (about
2.7% of unseeded sessions did not); Compose's button check is one `page.evaluate`, not one round trip per button; and the
teacher add-student form clears only if its fields still hold what was submitted (a real app race, fixed in
`src/teacher/main.ts`, not a test race).
*Why:* the iPad job takes about 2.5x as long as desktop Chromium, and the race was in the app.

**D227. No absolute time or CPU assertions in CI tests; time-dependent e2e tests run on a fixed clock (lead, #160, #151,
#149).** The sync CPU-time assertions moved to `tests/measure/sync-cpu.measure.ts` (not in CI); the size gates and an exact
count of codec operations stay in `tests/sync-size.test.ts`. Time-dependent e2e tests use `e2e/support/fixedClock.ts`
(one instant and time zone for the page, the mocked server and the fixtures); the teacher cases use two zones and assert
the exact label. Fixed dates in 2029 are valid for builds from mid-2024 to mid-2029. Long-horizon guardrail rates use at
least 100 seeds: 25 seeds gave a standard error of 0.04 and a false alarm (#115). Other e2e specs use `Date.now()` only
relatively; the scan found no day-name or week assertions.
*Why:* CI machines are loaded unevenly; a fixed clock and enough seeds make the same test mean the same thing every run.

**D228. A sound check page, built separately from the kids' app (lead, #164).** `/sound-check.html` is an owner-only
page for "no sound on the iPad": noindex, unlinked, not precached, nothing sent anywhere. It runs 10 numbered tests, each
about 1 s and then "Did you hear it? Yes/No" (an `<audio>` beep, Web Audio direct, `audioSession` set before and after the
context, the limiter, a decoded sample, the real `Synth` with and without the sampler, after the idle release, and after
leaving and returning). It has a live readout (Safari tab or home-screen app, `audioSession`, context state, whether the
clock moves, the page's build commit against the newest deployed commit, the app's offline copy version), a watch mode, and
a copy-results and compare view for Safari against the home-screen app. It is a second build
(`vite.sound-check.config.ts`), so the kids' build stays byte-identical (verified file by file). Unit and e2e tests run in
CI (chromium and iPad WebKit); nothing is audible there.
*Why:* it lets the owner tell a stuck context from an old cached build without guessing, and without touching what
children load.

**D229. A fresh single-clef lane opens 5 notes, in every lane mode (owner, #141; built in #165; settles D216).** The owner
chose "yes" on 2026-12-01, on the lead's recommendation. `openGentleStart` now runs for every one-clef start; it touches
only a lane where every item is unanswered and only the first notes are open, so no existing player's open items change,
and nothing new is stored. Informed guesser, one clef, 10 sessions: Name It, Place It, Note Catcher and Key to Staff go from
0.18 to 0.02 (60 sessions: 0.61 to 0.02); Word Decoder, with five silver Name It notes, 0.13 to 0.02 (review found its gate
needed the Name It source set around the call). Honest learners: the first silver comes about one session later (fast
1.02 to 1.88; two exposures 1.02 to 2.00; slow 1.83 to 2.65), and every later milestone is equal or earlier (5 silver for
two exposures: 4.07 to 2.95). A perfect first session with no silver: 0 in every mode.
*Why:* D104 and D174 need five answers from the first question.
*Limit:* with one clef, the first silver arrives about one session later.

**D230. The end-of-session revisit is on for Letter Math too (owner, #147; built in #165; amends D215).** The owner chose
"yes" on 2026-12-01, on the lead's recommendation; the `revisitNearEnd: false` opt-out in `src/core/letters.ts` is gone.
Letter Math's honest milestones are identical to the last digit with it on or off (first silver, 5 silver, silver at 10
and 30 sessions, three learner types), and its guesser is unchanged (0.14 and 0.55). A perfect first session with no
silver goes from 3.1% to 0%; 90%-right learners from 7.8% to 4.9%. The pacing test's per-seed bound became a rate over 100
seeds (more than 6 struggling items in at most 15%, none above 10, median at most 4), because the revisit changes later
picks and about 8% of seeds top 6 either way.
*Why:* a child who answers everything right should not finish with nothing.

**D231. Letter Math 2nds and 3rds stay as they are (owner, #25 closed as is; settles D210).** On 2026-12-01 the owner
accepted the lead's recommendation: no change. D62 stands (transfer only within a rung) and the 2026-11-24 idea of transfer
from the matching next-letter and skip items is dropped. No item is deleted. D210's "conflict not recorded as resolved" is
resolved by this; D210 is not edited.
*Why:* #93 found no speed-up that kept the struggle guardrail.

**D232. Key signatures go to seven sharps and seven flats; the 7th flat is F♭ in the space below the bass staff (lead,
#166, part of #163).** C♯ major and C♭ major are drawn in both clefs and asked as two appended `name` items per clef.
Treble sharps F5 C5 G5 D5 A4 E5 B4, bass F3 C3 G3 D3 A2 E3 B2; treble flats B4 E5 A4 D5 G4 C5 F4, bass B2 E3 A2 D3 G2 C3
F2 (no ledger line). Checked by hand against standard practice and a reference table written apart from the code (pinned in
a test); a few scores put the bass F♭ elsewhere. The bass shape is the treble shape two octaves lower, so one transform
serves both clefs. This lifts D197's "no more than six for now". The #163 note "the 7th flat is engraved differently per
clef" was true only of the staff position, not of a different rule.
*Why:* it finishes the circle of keys with the usual layout.

**D233. Minor keys are a third rung, asked "Which minor key is this?", and open in bundles (lead, #166, part of #163).**
15 items per clef: A E B F♯ D G C, then C♯ G♯ D♯ F B♭ E♭, then A♯ and A♭ minor (seven accidentals); canonical items 42 to 75,
appended, so no id, answer or code changes. Same 21-name pad, exact spelling (the same key under another name is wrong,
gently). After the answer: the signature, "D♭ major and B♭ minor share this signature", and "start on D♭ and go down a minor
third"; a minor triad sounds (relative pitch only; nothing sounds on ask). Kind feedback for the mix-up in both directions.
Minors open only when every major up to six accidentals in that clef is silver, as `ItemSet.bundleOf` bundles (seven, six,
then the last four), so the first minor question has seven different answers; nothing else sets `bundleOf`. No `inKey`
rung for the new keys: with seven accidentals "add the accidental to everything" is always right, and minor spelling needs a
natural-or-harmonic decision. Measured (150 seeds, 10 sessions, majors silver first): uniform guess 0.03; answers the
major they read 0; goes a third above 0; honest learners 9 of 15 minors at 0% slips, 7.5 at 3%, 3.8 at 15%. Worst-case
progress code 4,400 of 8,000 characters (55%).
*Why:* it is the same skill, and the bundle keeps D104 and D174 true for the first minor question.

**D234. Exception: the minor-key accidental coin guesser (lead decision, owner informed, may veto; with D233).** A child
who knows the minor key's letter by the "third below" rule but flips a coin for the accidental earns about 1 to 2 minor
silver in 10 sessions (builder 2.0; reviewer 1.3 treble, 0.9 both clefs), above the 0.05 bar. This is partial knowledge, not
guessing, and a single-answer rung cannot tell it from knowing the key. The ceilings are pinned in tests, not passed. A
child who never writes an accidental earns the seven natural-letter minors honestly (A E B D G C F). The lead recommends
leaving it. Options, each of which changes what a minor question is: pair two accidental-bearing minors in one question
(estimate 0.03; the eight make four pairs), a three-note minor-triad spelling rung, or ask the reverse ("B♭ minor: how many
flats?").
*Why:* the cost is a change to the question itself, for about one silver in ten sessions.

**D235. Echo's later rungs are three appended stages, each shut until everything before it is silver (lead, #168, closing
#163's Echo half; merged).** 68 new items (canonical 40 to 107): stage 1, 20 items, leaps of three keys (a 4th) and five
keys (a 6th), up and down, from C G F D A, in rounds of four (5 answers per rung); stage 2, 8 items, black-key targets (a
half step up from C D F G A, down from D G A; 5 distinct answers); stage 3, 40 items, the first eight rungs from wider
references (E and B, G3 and D3, C5; 10 answers per rung; every target stays on C2 to C6). 3rds are already the "skip" rung;
7ths are left out (hard to hear, not a new kind of question). The reference still sounds first and is named and lit (D3);
low or high references say "a low G" or "a high G". Because `canUnlock` needs all 40 earlier items silver, the original
rungs' pacing is exactly unchanged (same seeds, same engine path). Guessers (informed over all offsets, reference-aware,
direction-only, uniform over every key; 30 seeds at 10 sessions, 12 at 60, and the reviewer's own seeds) earn 0.00 silver on
the new rungs at every stage, and a guesser who has not earned the original forty never sees a later item. Worst-case
progress code 4,634 of 8,000 characters (58%); with D233 about 4,880 (61%).
*Why:* it keeps the original rungs' pace and lets no guesser reach a new item.
*Limits:* honest listeners finish late. With realistic confusions a 90% listener reaches stage 1 after about 46 sessions
and stage 3 after about 120; an 80 to 85% listener often does not finish the original forty in 80 sessions (a pre-existing
gate; #171 tracks it; a 32-of-40 gate was suggested). The lowest tones (D2 at 73 Hz, G2, C3) are faint on an iPad
speaker and appear only in stage 3; the reviewer asks that they be heard on a real iPad before stage 3 ships (no issue yet).

**D236. Echo: a black key answers on its second tap, and the first tap is silent (lead, #168).** While no black target is
open, a black tap is the unscored "that's a white key" tip. Once one is open, every black key is a real answer on every
question, so no question reveals whether its answer is black (D174). A white-key mis-tap near the black keys cost 75% of
taps in the first version, so a black key now needs two taps: the first only picks the key (a ring and "Tap the black key
again to answer"), is silent, and scores nothing; the second scores. A second tap within 400 ms of the first is ignored (a
stutter), measured by the input events' own timestamps, not by the page clock; the pick expires after 5 s, and any other
key, "?", a white key, or the next question clears it. A wrong black answer is told in half steps. With sound off nothing is
answered, black taps included (D220). Review found a silent first tap is needed: when it sounded, a child could try each
black key near the reference and match by ear, which makes black questions easier than white ones.
*Why:* the first tap's sound would turn "hear the half step" into "find the matching key".
*Limits:* independent re-tap mis-taps remain. Re-measured after the 400 ms guard (builder, 3,000 trials per row at 390,
820 and 1180 px, aimed mid-key between two black keys): a quick double tap meant for a white key scored a wrong black key
0% (finger error 8 px) and 0.6 to 0.9% (14 px), against 8 to 17% before; an independent second tap scored it 3.9 to 5.5%
and about 13%, against 7 to 18% before. (The reviewer's 35% and 56% used a different trial structure.) Later the pick
expiry became 5 s and the guard reads the input event's own timestamps. Answer time runs to the second tap; with 500 or
900 ms added to black answers only, honest listeners' first silver did not move (6.7 and 6.1 sessions).

**D237. The new menu is the default (owner, #146 with #103; built in #167).** The owner tried it on an iPad and decided on
2026-12-01: "looks good; promote it to the default". A device with nothing stored, or a stored `new`, gets the new menu; a
stored `old` stays old; unreadable storage gets the new menu; nothing is written for the default. `?menu=old` brings the old
menu back and is remembered per device (`nrp:v1:menu`); `?menu=new` returns. The old menu can be removed after v0.1.0
(nothing is filed for it). The bottom strip is headed "Coming up" until the player has a note at silver or better in any
game, then "Almost yours". A game start sets `data-taps-held` on `<html>` for the 300 ms tap guard (D194), so tests wait for
it. Specs start games through `e2e/support/menu.ts`; the old chooser's checks moved to `e2e/menu-old.spec.ts`, no assertion
dropped. This replaces D194's "behind `?menu=new`". Owner results the same day: sync works, two windows ask, switching apps
works, Compose works.
*Why:* owner decision; two menus cost a second code path in `app.ts`, a spec and CSS.

**D238. The clef switch is Both unless the child really chose; saves write defaults, so a default never counts (lead,
owner informed; #167; refines D193).** `Settings.clefs` is not a choice: `loadSettings` fills it with a default (Both for a
new player, Treble once something was answered) and every later save of anything writes it back. Only `setLanes`, called by
the old menu's clef buttons, is a real choice. Rule (`inferMenuClef`, `src/core/menuClef.ts`): a `lanes` entry means the
union of its lanes plus every clef answered in; no lanes and `clefs` exactly Bass (never a default) means Bass plus any clef
answered in; anything else is Both. The gentle start plays the clef already practised first (bass-only progress plays
bass) and the other joins once it is solid. A tap on the new switch is stored (`nrp:v1:menu-clef`) and wins. Review found the
first rule flipped a new child from Both to Treble after a few answers, so bass never joined; the same happened on develop
behind `?menu=new`. Fixed, with a regression spec (answer, reload three times with settings saves, still Both).
*Why:* it never drops a clef a child uses, and a written default cannot narrow the switch.
*Consequence for teachers:* a player who only played treble and never picked a clef now sees Both and may be offered a Bass
placement check at the first game; one tap on Treble keeps treble only.

**D239. Audio self-repair: rebuild a stuck context at a tap, tuned to prefer doing nothing (lead, #169; cause NOT
confirmed; not tried on a real iPad).** On a `pointerup`, `touchend` or `click` (never a press-down), with sound wanted, the
page visible, repair on (off under `navigator.webdriver`), at least 400 ms since the last rebuild, and at most 3 in a row
before one per 30 s, the `Synth` replaces its context when it is closed; suspended past a start wait of 5 s counted from
the resume ask (doubling to 10, 20, 30 s per rebuild in a row); interrupted for 30 s; or running with a clock unmoved for
1 s while something was scheduled to sound the whole time (it needs two taps). A song or Melody Boss playback ends calmly,
not restarted; the wall-clock backstop ends a sequence only when the audio clock has not moved for 5 s (review fixes: a
1.8 s resume no longer rebuilds, and a 12 s song started 7 s late, or paused 10 s, plays whole). `audioSession` is set to
`playback` before the context exists, and the idle release never fires while something sounds. Save / load shows a muted
`Build <commit>` line and the offline copy version. The cause of the owner's silent Safari tab is not confirmed; it may be an
old cached build, which the build line and D228 would show. Only a real iPad can tell: whether an idle running Safari clock
stands still (it would churn contexts, not lose sound), whether iOS reports `interrupted` or a frozen clock as modelled,
real first-resume times, sampler buffers at another sample rate, and whether the `audioSession` order matters (#132).
*Why:* a needless rebuild costs sound on a slow or interrupted device; a missed one costs "no sound" until a reload.

**D240. CI: the iPad WebKit job runs in five shards with a time limit on the test step only; reports are kept (lead, #170,
#179; amends D226).** Package downloads (WebKit's system libraries took 15.5 min on one run) shared one 20-minute limit
with the tests, and two shards were cancelled while still installing; the first of three shards took 14 to 19 min even when
it passed. Now: five shards, 20 minutes on the test step, 50 minutes for the job; `ci-ok` still needs every shard. The
Playwright report is uploaded unless the job was cancelled (kept 7 days), so a test that failed once and passed on retry
leaves a trace. Tests that pass only on retry are tracked in #178 and are not called flakes until a cause is found: the
two-window "on the wire" test failed intermittently at 2 workers locally but two reviewers could not reproduce it on
develop, and #173 (the `menu-new` WebKit error, "execution context was destroyed") has an unverified cause. Shard times
before #167 were 15, 5.7 and 9.8 min for three shards and unbalanced (one was 4x another).
*Why:* cancelled jobs hid real results, and unlabelled retries hide real races (D226 found one in the app).

**D241. A sync round is bound to the generation and the code it read (lead, #176, closing #175).** A round notes the
profile generation (`nrp:v1:gen`) when it reads the progress, and the sync code it started with. It is current only while
both are unchanged and no other window replaced the progress; this is checked before the first write, before applying a
merge, before each PUT (also after a 409 retry) and after a PUT succeeds. A round that finds a change sends and applies
nothing and ends `deferred`; a fresh round follows after the debounce (one extra GET, no loop). Cause: the window that
replaces progress sets its own generation, so it never saw itself as stale, and a round already waiting at its GET sent the
older progress 40 to 100 ms after it returned (the e2e failed 5, 5 and 3 of 24 runs on develop). Tests: 21 unit cases (14
fail without the fix) and two e2e cases with both launch rounds held on purpose (48 of 48 pass; 24 of 24 fail with the check
removed).
*Why:* a deliberate replace (load, restore, reset) must not be undone by a round that was already waiting.
*Limits (lead decision, owner informed, may veto):* a PUT already on the wire cannot be recalled; it reaches the service and
the next round merges it back. A lower progress code loaded with sync on comes back up at the next sync, because sync never
lowers a level (max-merge); the Load screen does not yet say so (the reviewer suggested one sentence, shown only when sync
is on). A tab from an older build, with no generation, is not detectable. Restore turns sync off, and turning it on again
merges the online progress back in.

**D242. A missing file is a real 404; built files live in `app-assets/` and are never `immutable`; the worker validates; a
deploy waits until it is served whole (lead, #177, closing #174).** Staging answered a missing `/assets/*.js` with 200
text/html under `max-age=31536000, immutable` (the SPA fallback plus our rule), and Cloudflare kept it (MISS then HIT); the
worker's precache checked only the status. Now: `public/404.html` stops the fallback (the app has no path routes); built
files moved from `assets/` to `app-assets/`, so no old name an edge may have cached wrongly is reused; `/app-assets/*` and
`/audio/*` are `no-cache`, `/sw.js` is `no-store`; the worker refuses a non-200, a content type that does not match the
extension, or a short body, so a bad install fails and the old version keeps working, and it fetches with `?v=<version>` and
`cache:'reload'`; `index.html` has a small inline recovery script (after 3 s it re-fetches the failed files and reloads once
with `?_r=`, guarded by the URL, then shows a "Try again" message; it touches no saved data); `scripts/wait-for-deploy.mjs`
waits up to 5 min until `/`, `sw.js`, the manifest, every precached file and every asset the page names are byte-identical
and of the right type, using throwaway queries. Live evidence (#174's comments): on the first deploy with it, two new files
were served as HTML at 0.7 s and 6.0 s and the deploy was ready at 11.3 s, so the start of a deploy does serve HTML for new
files; missing paths gave 404 `no-store` (BYPASS, twice); `sw.js` was `no-store`, so the four-hour update delay is gone on
staging; the offline copy installed and worked offline. A second deploy had old and new mixed for 32.5 s and missing files
were 404, not HTML. The mechanism was observed live; that it caused the two earlier blank-page failures is not proven (no trace was kept). The
key-signatures retry in that period was confirmed as a test race, not this bug (right answers move on).
*Why:* a wrong answer cached for a year cannot be undone, and blank pages must fail loudly instead of being stored.
*Limits:* hashed files still get `max-age=14400` from the zone (harmless, names change with content; live after #177 `sw.js`
is `no-store`, BYPASS). Setting Browser Cache TTL to "Respect Existing Headers" is optional (`infra/README.md`). A poisoned
edge copy under a plain URL is not healed by the recovery script, only avoided by the rename and the worker's `?v=` fetch;
`/audio/piano/nope.mp3`, a made-up name asked during testing, still answers from the old cache; without the worker, a repeat
visit costs a revalidation round trip (0.26 s against 0.30 to 0.35 s for a full file).

**D243. Two e2e races on the iPad engine were test races, fixed in the tests (lead, #181, part of #178).** Causes from the
recordings of #168's run (iPad WebKit shard 1 of 5). `openTool` asked `isVisible` for Menu once, got false, and then waited
75 s for a tool folded behind it, although Menu is in the screenshots from about that time and at the end. Why the first
look said false is not established. The helper now waits for Menu or the tool and presses Menu at most once, so a menu that
closes by itself still fails. The Echo stutter test (D236) sent its two "instant" taps after a real tap; on that run they
came about 1.5 s after it, more than the 400 ms guard, so the first rightly counted as the answer. It now makes a fresh pick
and the stutter in one task. Checked on Chromium: with a 700 ms delay before the stutter the old test failed 4 of 4 and the
new one passed 4 of 4; with the 400 ms guard set to 0 the new one failed 4 of 4; both specs passed 12 repeats on Chromium
and emulated iPad. No app code changed.
*Why:* a retried test is a trace of a real cause (D240); these two had causes in the tests, not the app.
*Limits:* the first-look `isVisible` false on Menu is unexplained; the app was not shown to be at fault.

**D244. An update is a worker that installed while another was active, never "a controller exists now"; one automatic apply
per waiting worker (lead, #182, closing #173; amends D47).** A trace of #181's iPad WebKit run (menu-new.spec.ts:617) showed,
on a first visit and with no taps, `GET /` at 09.232, `sw.js` at 09.844, then a second `GET /`, the manifest and all four
built files at 09.993. Every response was 200, the URL had no `_r=` and no file failed, so #177's recovery script (D242) is
ruled out; `sw.js` has no reload code; the page's only `location.reload()` calls are in `applyUpdate()`. The first worker
installs, activates and claims the page within milliseconds; if the page handled its `installed` event after the claim,
"installed and a controller exists" was true, so the first worker looked like an update and the untouched home page reloaded
(the 150 ms gap is the precache). A child could have seen one extra load in the first second, or, after a tap, a false "A new
version is ready" banner and one more reload when tapped. Never mid-session, and no data was lost. Now (`src/pwa/client.ts`):
`hadActive` is read before `register()`; at `updatefound` `reg.active` must exist and differ from the new worker; a worker at
launch must be `reg.waiting` and differ from `reg.active` and the controller; `watchRegistration` offers a worker only if it
is still `reg.waiting` at `installed`; `applyUpdate` and the banner need `mayApplyUpdate` (the registration's waiting worker,
installed, a different worker controls the page), so there is no dead banner. Review found that a waiting worker which never
takes over made an untouched page reload every 3 s without end (also with the old code; no shipped `sw.js` does this). Loop
guard: an automatic apply is allowed once per waiting worker (a mark in `sessionStorage`; blocked storage means the banner is
offered instead), and the mark is cleared at startup when nothing is waiting or installing, i.e. after an apply evidently
worked, because iPad tab sessions last weeks and "once per session" would stop later updates. The failed-install flag is set
only for a real update that failed. Kept (D47): updates apply at home with no interaction; a child who tapped gets the
banner, never a reload. Tests: 16 cases in `tests/pwa-client.test.ts` (every order of installed, activated and claim; late
`register()`; real updates; two tabs; guard table), plus an e2e of successive updates in one tab; mutants of the old rule and
of each check fail a test; `e2e/pwa.spec.ts` asserts one document load and no banner after 4 s on a first visit in every
project, so on WebKit in CI. A two-build run on Chromium gave the same outcome before and after for every real update.
*Why:* a first worker claims the page within milliseconds, so "a controller exists now" cannot tell a first install from an
update.
*Limits:* the mechanism is code-proven and a unit test reproduces the ordering; it was not reproduced in a real WebKit, and
that it caused every past "Execution context was destroyed" failure is not proven. Later iPad WebKit runs will show whether
#173 is gone. A worker activated by another tab before this tab looked is not offered; the page loads it next time.

**D245. The placement round says "Quick check" and that it gives no marks (lead, #183; amends the wording of D148).** Teacher
feedback of 2026-12-05: on the placement round she got answers wrong, nothing said so, and she thought the game was broken.
D148 (no right or wrong marks) stands; only the words change. Offer text: "A quick check: I won't say right or wrong. Just
do your best, and I'll start you in the right place. Not sure? Tap ?." Offer button "Quick check" (was "Show me what you
know"); "Start from the beginning" is unchanged and both buttons stay the same size (D147). The steady label on every
question: "Quick check · no marks · Not sure? Tap ?" (was "Warm-up: not sure? Tap ?"). "Thanks!" between questions and the
result screen are unchanged; no right or wrong signal was added. Checked at 390x844, 820x1180 and 1180x820 in Name It, Place
It and Key to Staff (the offer wraps to 3 lines at 390). e2e asserts both phrases for Name It, Place It, Note Catcher and Key
to Staff.
*Why:* a child or adult who is not told "no marks" can read the silence as a broken game.
*Limits:* the builder chose the wording; the teacher has not seen it.

**D246. Echo replays slowly after a wrong answer; no rule changed (owner, 2026-12-05, #171; built in #184).** #171: Echo
listeners who are right 80 to 85% take very long to finish the original 40 questions (simulated listeners; so before #168
too). Median sessions to all 40 silver, 60 seeds, no rules changed. Today: 75% and 80% over 150, 85% 83, 90% 46. Options
measured: later rungs at 32 of 40 (85 at 85%, 49 at 90%; guesser 0.077 against the 0.05 bar, fails); c1, the next question
opens with up to 4 weak ones (124, 64 and 39 at 80, 85 and 90%; direction-only guesser at stage 3, 60 sessions, 0.073 against
0.057, a small miss); c2, up to 8 weak (84 at 80%, 51, 36; the same small miss; 17 to 30% of questions on stuck items); a miss
costs half or a quarter (73 or 48 at 80%; fails clearly); slow replay (71 or 57 at 80%, with an ASSUMED effect of 3% or 6% of
the gap per replay; guessers unchanged). The first report's summary said c passes; its own table shows the small miss. Main
cause: a miss pulls a question back below silver; second, the next opens only when nearly all are solid. Under today's rules
68% of the first 60 sessions of a 75% listener, and 50% at 80%, earn no new silver or gold. The lead recommended the slow
replay; the owner chose it over the rule changes. After a wrong answer (not "?", not a right answer) the tapped key rings
first as before, then, 1.2 beats later at 60 bpm (a question is 80 bpm): the reference, the right note (0.8 s gap, was 0.375
s), a 1.5 s pause, the reference, the child's own note; total 8.7 s, 9.9 s from the tap; keys lit in turn, the glow returns to
the reference. "Hear it again" and R replay that slow sequence after a miss; the words are "Listen to the right note, then to
yours. Tap 'Hear it again' to hear it once more." The reference sounds before every second note (D3); nothing is revealed
before the answer. Nothing waits on the replay ("Got it" stops it at once); a right answer, "?" and sound off are unchanged
(D199). Added time for a child who listens to the end, per 20-question session: about 25 s expected (50 s at most) at 75%, 15
s (30 s) at 85%, 5 s (10 s) at 95%. Scoring, selection, unlocking, pacing and stored data are untouched, so guessers are
unchanged by construction; the guardrail tests pass.
*Why:* hearing both intervals side by side is the cheapest help that changes no rule, and right answers and "?" stay brisk.
*Limits:* the benefit is NOT measured; the table assumed it, and only real students can show it. Honest 75 to 80% listeners
may still not finish the original forty in 100 sessions, so they never see D235's later rungs. The owner will revisit c1 only
after real students have played; it needs an accepted guesser exception (0.073 against 0.057). This answers D235's note that
#171 tracks the gate.

**D247. When the browser blocks storage, play from memory and say so once (lead, #185, closing #172).** Reading
`window.localStorage` throws when site data is blocked; `new ProfileStore(localStorage)` in App's field initializer was the
first uncaught access and the page stayed blank. Quota-full and tiny-quota storage never crashed at start (the existing
"couldn't be saved" note covers them). `src/core/safeStorage.ts` resolves the store once: the real `localStorage` object when
reachable (nothing wrapped, saves byte-identical), else an in-memory store, so settings, progress merge, the generation, the
play lock, sync and the menu switch all work for the visit. A calm notice says once that progress can't be saved in this
browser (not private browsing, or save a progress code). The theme boot script, the sessionStorage guard, the teacher page,
the sound check and the install tip were already guarded. Tests: `tests/safe-storage.test.ts`, and
`e2e/storage-blocked.spec.ts` on Chromium and iPad WebKit. With #186 (D248) a guard test forbids a bare `localStorage` outside
a short allowlist, after a reviewer reproduced a Save / load crash from exactly that slip.
*Why:* children can still practise, and nothing is hidden.
*Limits:* a blocked-storage visit keeps nothing when the tab closes, by design; the Save screen's progress code is then the
only way to keep it.

**D248. Undo a progress load: a raw local copy for 7 days, one level, tied to the load's generation (lead, #187, closing
#186; follows #161).** #161's measurement: an honest child who loads a week-old code by mistake at session 10 drops from 10.9
silver to 1.5. The Load screen warns, but a child may tap through. When a load replaces progress, the replaced modes are kept
in `nrp:v1:load-undo` with the time and the generation the load created, and Save / load offers "Undo the load..." with a
confirm screen ("Yes, undo the load") that lists what comes back and what goes away. Local only: never synced, never in a
code. It is offered only while the stored generation still equals the one the load made, so any later deliberate replace
(another load, sync restore, reset, undo) makes it stale even if the key could not be deleted (D241's mechanism); it also
expires after 7 days, and a copy dated more than a day ahead, damaged, or over 200,000 characters is not offered. One level:
a new load replaces it, undoing removes it, reset deletes it. Undo is a `ProfileStore.replace` with a new generation, so other
windows and waiting sync rounds drop stale data. With sync on, the "sync never lowers a level" sentence shows when the copy is
lower than the device (the D241 limit). Only modes the load swapped are restored; modes it added are left alone. Review
changed two things. The copy was first stored in the progress-code format, which loses the per-lane clean `runs` (the next
silver could need 3 right answers instead of 2), `confusions`, `recentErrors` and `lessonsSeen`; it now stores the raw state,
read back through `parseState`/`normalize` like a normal load, verified deep-equal for fully played modes (126k characters of
state, a 143k copy, far under the cap). The first version also read the global `localStorage`, which crashed Save / load
with storage blocked (D247); it now uses the safe store. Reviewer's measured cost (100 seeds, Name It, both clefs, 10 sessions
then a mistaken load of a 3-session code; silver in the original / in the loaded code: honest 12.7 / 5.3, 90% knower 29.0 /
9.6): undo DISCARDS the practice done since the load, but almost all of it re-earns what the original already had. Silver
earned after the load and not in the original, i.e. lost by undoing: 1 session, honest 0.00, 90% knower 0.54; 3 sessions,
honest 0.00, 90% knower 2.17. A keep-both merge would recover only about half of that and would mix a sibling's loaded
progress into this child's (why #161 refused merge-on-load), so a load still replaces.
*Why:* a mistaken load can be undone for a week, and a generation, not a cleanup, invalidates the copy.
*Limits:* joining a sync code merges and makes no new generation, so an undo afterwards swaps the loaded modes back over the
merged ones and the next sync brings higher levels back (harmless). The practice done since the load is lost by an undo; the
confirm screen says so.

**D249. Middle C stays early in the treble order (owner, 2026-12-05, #100; keeps D33).** Teacher feedback of 2026-12-05, via
the owner: Name It showed a ledger-line note in the first few questions. Her progress link unlocks everything, but a new
student would see it too: the treble order is G4, then C4 (middle C, on a ledger line), A4, F4, E4 (D33); bass starts F3, G3,
E3, A3, D3. The question to her was whether to keep middle C early or move it after the notes on the staff. The owner decided:
it stays, no change. So a ledger line early in the treble lane is middle C by design (a landmark, design section 2), not a
bug. The same feedback's other point, a placement round with no marks that confused her, is D245.
*Why:* middle C is a guide note and the landmark of the ladder.
*Limits:* only this question is settled; the rest of #100 (hint wording, other orders, word list) still waits for the teacher.

**D250. #161 is accepted as a documented exception: reloading an earlier code after bad sessions (lead decision, owner
informed, may veto; #161).** Measured (400 seeds, Name It both clefs, the real encode, decode and merge): a guesser who saves a
code before every session and reloads it after any session with no new medal earns 0.045 ±0.010 silver per run at 10
sessions (bar 0.05), 0.113 ±0.016 at 60 (bar about 0.087, roughly 1.5 SE over), gold 0.048 at 60, and never opens more items;
never reloading, 0.033. A second confirmation would not stop a determined child. A sync-style per-item merge on load removes
the gain but would mix siblings' progress on a shared iPad and block a deliberate restore. So no rule changes; this one path
is an exception to the D174 bar. The same issue's honest-child finding led to D248.
*Why:* it needs a determined child copying codes, guessing still earns little, and each fix hurts honest restore.
*Limits:* at 60 sessions the guesser is over the bar by about 1.5 SE.

**D251. Tests that pass only on retry: status (lead, #178; extends D240).** Since #179 every run keeps its report.
Explained from recordings: the audio-repair build-line failure and the Echo stutter failure were test races (D243); the
`key-signatures.spec.ts:34` failure was a confirmed test race, fixed in #168 (a right answer moves on at once); #173 was a
real app reload, fixed in D244. Still unexplained: `find-all.spec.ts:34`, 150 s waiting to click E4, seen once and not
reproduced in 40 throttled Chromium runs; the two-window "on the wire" test (D240) is not reproduced either. #178 stays open.
*Why:* an unexplained retry is not called a flake (D240).
*Limits:* one occurrence gives no rate; a new retry in a kept report reopens its cause.
