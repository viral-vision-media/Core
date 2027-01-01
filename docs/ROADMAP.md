# Core — Roadmap

The upgrade list for v3 and beyond. Items under **✅ v5.6**, **✅ v5.5**, **✅ v5.4**, **✅ v5.0**, **✅ v4.0** and **✅ v3.0** have shipped; the rest are queued in priority order.

---

## ✅ Shipping in v5.6

1. **Voice pool** — monthly character accounting per voice key, least-used-key-first routing, a six-hour rest for an exhausted key, the meter in Sound & voice and in AI Providers.
2. **Spoken coach cues** — challenge day held / rest / restart, the evening review, streak milestones, the comeback after a missed day; one gate (auto-voice, never on top of a reply, silent without a voice).
3. **Journey page** — the day-by-day memory (photos, review, habit notes, challenge days, journal) with spoken day summaries and a photo lightbox; the AI sees the last five days kept.
4. **Smaller** — Capture in the search palette, Escape on the sheets, phone top bar / clock card overflow fix.

## ✅ Shipping in v5.5

1. **Challenge Hub** — up to 3 challenges at once, 15 templates + custom builder (3–365 days), live timer from the start, strict (one unbroken run) or flexible (3 free days, rest days), milestones, photo of the day, restart / history, AI check-in and start from chat.
2. **Capture** — one photo sheet for 14 kinds of moments; time, note, link and AI description kept with every capture; per-habit felt rating / note / photo; Journey gallery.
3. **If-then plans** — cue / why / backup on every habit with a live plan sentence; forgiving 28-day consistency %; identity votes; habit editing.
4. **Day review** — evening 1–10 rating, the one win, the photo of the day, fed to the coach.
5. **Stream-to-speech** — sentences spoken while the answer is written; interruptible.
6. **Ten synthesized soundscapes** (rain, ocean, brown noise, drone, fireplace, forest, café, summer night, city, 40 Hz deep-work pulse) and 11 new SFX.
7. **Insights bento grid** on Home (heatmap, challenge, journey, identity, review, focus).

## ✅ Shipping in v5.4

1. **Voice engine** — nine measured deep male voices on Speechify neural TTS (default Rob, 86 Hz), two built-in voice keys with rotation, sentence pipelining (~0.6 s to first voice), persistent IndexedDB voice cache, live captions, pace 80–120 %, interrupt-by-voice (experimental). Details in the CHANGELOG.

## ✅ Shipping in v5.0

1. **Fresh start** — empty first install; no re-injection of prebuilt reminders / quit clocks / boosters / alarms; "Remove prebuilt" for upgraders.
2. **Location clock** — GPS → IANA zone (offline `tz-lookup`), network time correction, zone + sync status everywhere, Capacitor Geolocation on Android.
3. **Timeframes** — reminders daily / weekly / monthly / once; habits daily / weekly / monthly; honoured in-app and in Android notifications.
4. **Missed tracking** — grace period, done / missed / skipped outcomes, Missed tab (today / week / month), Home catch-up, adherence per week and month.
5. **Core Index candlestick chart** — OHLC + volume + moving average, ranges and resolutions, six series, crosshair; intraday snapshots.
6. **Templates** — 83 reminders in 10 groups, 52 habits, "Add a full starter day".
7. **Reminders** — editing, creation dates, per-card status, interval reminders pause during sleep, weekday rules on custom alarms with solved / missed counters.
8. **AI** — frequency-aware reminder and habit tools, mark-done by voice, review-missed; Voice Talk live transcript, 12 languages, provider transcription fallback; TTS voice-list wait.
9. **Navigation** — phone side drawer (swipe / backdrop / Back / Esc), collapsible desktop sidebar with foldable groups, regrouped "Every day" section.
10. **Dates everywhere** — `createdAt` on goals, routines, alarms, boosters, training slots; routine completion counters.

## ✅ Shipping in v4.0

1. **Rank & badges** — XP recomputed from the user's own logs (habits, perfect days, sets, focus, water, journal, audits, quit clocks, goals, proofs); levels from 100 XP; ten rank titles; 22 badges; one-time unlock toast; rank line in every AI prompt.
2. **Routine Run mode** — full-screen one-step-at-a-time runner with per-step countdown, pause / skip / done and the coach voice.
3. **Zero-token insight cards** — trend month over month, best / worst weekday, sleep payoff, training → focus, water, gratitude → mood, live streak; minimum samples enforced.
4. **12-week habit heatmap** on Charts.
5. **Urge-risk forecast** — learned risky hour / weekday from urge + relapse logs; countdown on the Quit plan card.
6. **Urge shield** — banner + spoken warning 15 minutes before the window opens (once per window) with Panic Reset.
7. **Shield reminder** — one tap arms an Alerts reminder 15 minutes before the window with a weekday rule.
8. **Encrypted backups** — `.corelock` export (AES-GCM, PBKDF2-SHA-256 150 000) and passphrase import dialog.
9. **Storage on this phone** — usage by category with two-tap cleanup (music, proof photos, snapshots, AI line cache).
10. **Journal prompt suggestions** — daily rotated pools for win / lesson / gratitude / free text.
11. **Accent themes** — teal / ocean / violet / emerald via CSS variables (settings, backups, Android theme colour).
12. **Launcher shortcuts** (Android 7.1+) — Today · Panic reset · AI coach.
13. **UI polish** — 5-slot phone dock, page-enter animation, skeleton loader, typewriter coach replies, 32 px tap targets on touch screens, 3 + 2 Discipline tabs, wrapping Music scopes, fixed sleep-timer chips, chat scrolls inside its own list.

## ✅ Shipping in v3.0

### Day one & discipline
1. **First-day onboarding wizard** — name, wake/bed time, goals, starter pack, AI provider, permissions. A complete plan in two minutes.
2. **Starter packs** — Morning Ritual, Student, Athlete, Quit Phone, Early Bird: habits + reminders + routines in one tap.
3. **Strictness levels** — Relaxed / Normal / Hard / Extreme: friction delay, snooze rules, check-in cadence, AI tone, alarm boost.
4. **Commitment stakes** — "if I break X, consequence Y", checked by the Night Audit and tracked as a penalty ledger.
5. **Rewards** — self-defined rewards unlocked by streak / clean-day / score milestones.
6. **Surprise audits** — random strict check-ins that demand photo proof (room, reading, workout, wake).
7. **Digital Sunset** — wind-down at bedtime −60 and a dimming, locked screen at bedtime −30.
8. **Weekly assessment** — 7-day discipline score, habit completion and check-in verdicts collected for the AI review.

### AI agent
9. **Coach initiative** — on every check-in interval the agent decides what to do (speak / ask / remind / stay quiet), budget-aware.
10. **Agent memory** — `remember_fact` / `forget_fact`, a "what the coach knows about me" panel, injected into every prompt.
11. **Day planner** — "Plan my day": AI proposes a schedule from your snapshot, you review and apply it in one tap.
12. **Weekly deep review** — AI report of the week saved to the journal and readable aloud as a script.
13. **AI workout plan** — goal + level → a 7-day plan; today's session on the Gym page; `start_workout` follows it.
14. **Goal breakdown** — "break this goal into tasks" from the chat.
15. **Photo in chat** — attach a meal / anything and the vision profile analyses it in the conversation.
16. **Personal nudge lines** — coach rules can ask the AI for a tailored line instead of the static one.
17. **Continuous Voice Talk** — hands-free conversation: after each spoken reply the microphone reopens.

### Body
18. **Sleep debt tracker** — cumulative deficit vs your goal over 14 days.
19. **Power nap presets** — 20 / 90 minute cycle-safe naps.
20. **Fasting window tracker** — 16:8 and custom eating windows with a live timer.
21. **Smart targets** — protein by body weight; +water on hot days.
22. **Medicine refill reminder + shopping list** — low stock becomes a task automatically.
23. **Focus hours insight** — which hours you actually focus in.

### Insights & system
24. **24 h time-use timeline** — activity check-ins + phone reality on one hourly strip.
25. **Command palette** — search every page, habit, task and quick action (long-press menu / Ctrl-K).
26. **Share progress card** — today's score as a PNG.
27. **PIN lock** — privacy on launch.
28. **Backup snapshots** — automatic local snapshots with one-tap restore; **CSV export**; printable monthly report.
29. **Haptics toggle + auto Lite suggestion** for low-memory phones.
30. **Android Quick Settings tiles** — Check in / Panic reset from the shade.

---

## Queued (next)

- **Accountability partner / sharing** — the strongest unmet need found in the v5.5 market review (`docs/MARKET-GAP-ANALYSIS.md`): "someone that notices when you go quiet and helps you start again".
- **Guided multi-day journeys** — a scripted routine per day of a challenge (Fabulous-style), on top of the v5.5 challenges.
- **Android Home-screen widget** — the active challenge and its timer without opening the app.
- **Opt-in stakes** — money-on-the-line commitments for people who want the opposite of the forgiving default.

### Carried over from v3

- Home-screen app widgets (score ring, water, next dose) and Wear OS companion
- ~~Streaming agent replies~~ (shipped in v5.5) · on-device speech-to-text for offline Voice Talk
- Guided onboarding for medicines / music / scripts inside the wizard
- Multiple profiles per device · family / accountability partner sharing
- CSV import and Google Drive auto-backup (encrypted backup file shipped in v4.0)
- Habit stacking graph, skill-tree view, "life areas" wheel with quarterly reviews
- Recovery / training-load model for workouts, RPE logging, deload weeks
- Urge-risk model that also reads app-usage and sleep data (hour / weekday forecast shipped in v4.0)
- Full Bengali / Hindi / Spanish UI translations (Bengali weekdays already in)
- Full themes beyond accent colours, reorderable Home widgets
- Calendar integration (read events for the day planner), timezone-aware travel mode
- Focus modes per place (Office / Study) with automatic per-app limits
