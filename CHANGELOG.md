# Changelog

## v3.0.0 — the coach that decides, remembers and plans

### Day one & discipline
- **First-day wizard**: name, sleep times, goals, a starter pack, strictness and an AI key — a complete plan in about two minutes, skippable at any point. Existing users never see it; re-run it from Settings. The user's own answers beat a pack's defaults.
- **Starter packs** (Morning Ritual, Student, Athlete, Quit Phone, Early Bird): habits, alerts, routines, a training slot and sleep times in one tap. Merging never duplicates or removes anything.
- **Strictness levels** — Relaxed / Normal / Hard / Extreme: dismiss friction (0 / 15 / 45 / 90 s), snooze rules (none on Hard / Extreme), check-in cadence (180 → 30 min), AI tone (gentle → drill), wake-alarm gain multiplier with forced hard-unlock, surprise-audit count, Digital Sunset lead time.
- **Commitment stakes** ("if I break X, consequence Y") with daily kept / broke verdicts, a penalty ledger and a miss counter.
- **Rewards**: self-defined rewards unlocked by habit streak, clean days, today's score or check-in days.
- **Surprise audits**: 2–3 unpredictable check-ins a day (Hard / Extreme) that demand photo proof, saved to the Proof Vault and judged by the AI; admitted misses are logged.
- **Digital Sunset**: wind-down nudge at bedtime − lead time; from 30 min before bed the screen dims and a night lock appears.
- **Weekly assessment**: 7-day score, habit completion, check-ins, water, training, focus, sleep, stakes and focus hours collected for the review.

### AI agent
- **Coach initiative**: at every check-in interval the agent decides between *speak*, *ask*, *remind* (max 2 one-off reminders a day) and *stay quiet* — budget-aware, with the plain check-in as fallback.
- **Agent memory**: `remember_fact` / `forget_fact` tools, a "What the coach knows" panel (add / delete), injected into every prompt (capped at 60 facts, 12 per prompt).
- **Day planner**: the AI proposes 4–9 one-off reminders for today from the live snapshot; the user reviews, unticks and applies; Home shows "Today's plan".
- **Weekly deep review**: AI report of the week saved to Discipline HQ *and* the journal, readable aloud (creates a Script).
- **AI workout plan**: goal + level → 7-day plan validated against the 28 exercises the app can run; today's session launches from the Training page; `build_workout_plan` from chat.
- **Goal breakdown** (`break_down_goal`): the AI splits a goal into 4–8 dated tasks.
- **Photo in chat**: attach a meal / anything in the coach chat; routed to a vision-capable profile as a multimodal turn.
- **Personal nudge lines**: when a coach rule fires, the AI phrases the nudge (cached per rule per day, budget-aware, max 6 a day) instead of the static line.
- **Continuous Voice Talk**: after each spoken reply the microphone re-opens by itself, and stays closed while the coach is talking.
- **Fix**: Gemini vision calls never attached the image on the direct transport (a v2 regression) — meal-photo and proof analysis on a Gemini profile now receive the picture.
- New tools: `remember_fact`, `forget_fact`, `add_stake`, `remove_stake`, `log_stake`, `add_reward`, `claim_reward`, `log_fast`, `set_fasting`, `set_strictness`, `plan_day`, `break_down_goal`, `build_workout_plan`, `start_nap`, `add_shopping`, `remove_shopping`, `weekly_review`.
- New endpoints: `/api/coach/initiative`, `/api/coach/weekly-review`, `/api/workout/plan`, `/api/goal/breakdown`. Tone (strictness) and memory lines join every agent request.

### Body
- **Sleep debt tracker**: cumulative deficit vs the goal over 14 logged days, with a 14-night bar strip.
- **Power-nap presets** (20 min / 90 min) on the Timers page, always visible; `start_nap` from chat.
- **Fasting window tracker**: eating window (may cross midnight) with a live timer, 7-day adherence and fast logging.
- **Smart targets**: protein goal follows the latest body weight (1.8 g / kg) when enabled.
- **Medicine refill**: ≤ 5 days of stock adds a refill to the new **shopping list** automatically.
- **Focus-hours insight**: the hours of the day with the most focused minutes.

### Insights & system
- **24-hour time-use timeline**: check-ins, focus sessions and sleep on one hourly strip (Charts page).
- **Command palette** (Ctrl / Cmd + K or the search button): every page, habit, task, goal, alert, medicine, script, stake and quick action.
- **Share progress card**: today's score as a 1080×1350 PNG (Web Share or download).
- **PIN lock**: salted, iterated hash stored outside the app data; locks on launch and after a minute in the background; never in backups.
- **Backup snapshots** (one automatic per day, 14 kept, in IndexedDB) with one-tap restore; **CSV export**; **printable monthly report**.
- **Haptics** toggle + one-time **Lite-mode hint** on low-memory phones.
- **Android Quick Settings tiles**: *Core check-in* and *Core panic reset* open the matching flow (`getLaunchAction` in the CoreDevice plugin, `onNewIntent` in the activity).
- Home medicines widget can log a dose directly.

### Verification
- 101 unit / gateway tests, including the direct transport against a stubbed OpenAI-compatible endpoint.
- Browser smoke test over all 22 pages, the wizard and the v3 pages; a v3 flow suite with a mock provider covers photo → vision, memory, goal breakdown, workout plan, day planner, weekly review, PIN lock, surprise audit, refill and Digital Sunset on the live minute tick.

## v2.0.0 — the 24/7 AI coach

### AI
- **Multi-provider gateway**: unlimited API profiles (Gemini, Z.AI GLM, GLM BigModel, Groq, OpenRouter, any OpenAI-compatible endpoint), per-profile capabilities (chat / vision / TTS / STT), automatic **rotation** on quota, bad-key, server, network and CORS errors with smart cooldowns.
- **Token management**: per-profile and daily usage, per-profile caps, a global daily token budget, **Smart token use** (compact prompts, short history, output caps), background coaching paused over budget.
- **One-call action protocol**: the model writes its spoken reply and a `<<ACTIONS>>` block together — half the tokens of a function-call round trip.
- **55+ agent tools** incl. bedtime / wake alarm by voice, medicines, scoped music, scripts, "what are you doing?" check-ins, per-app limits, quit plans, place mode, focus timer.
- **Voice Talk** (continuous dictation on any provider), live Gemini audio when a Gemini key is set, cloud TTS from any TTS-capable profile.
- **Background coach**: one cheap batch request pre-writes tomorrow's lines; notifications carry them while the phone is off. Battery- and budget-aware.
- New AI endpoints: check-in classification, medicine analysis, script generation, day planning, quit review, phone review, lines batch.

### New modules
- **Medicines**: dose, times per day, before/after/with food + offset, weekday rules, strict reminders, stock, adherence, per-medicine streak, AI schedule analysis.
- **Music**: scoped uploads (workout / meditation / focus / sleep / anywhere) in IndexedDB, procedural mixes (Epic Drive, Calm Mind, Deep Focus, Drift Off), auto-start with sets and breathing, ducking under the coach voice, global mini player.
- **AI Scripts**: generate / write / listen with section-by-section narration and sleep timer.
- **Activity ledger**: "What are you doing right now?" check-ins (interval, voice, quiet hours), AI verdict + nudge, quality score, hour heatmap.
- **Time-aware coach engine**: zero-token rules (bed, doses, hydration, training window, screen, wind-down…) + "What's next" timeline, shown on Home as Coach radar.
- **Quit engine v2**: milestones, best streak, urge protocol, daily commitment, recovery plan, risk hours, AI review.
- **Phone Reality** (Android): other-app usage stats, per-app limits and voice warnings.

### Platform & performance
- Android `CoreDevice` plugin: battery-optimisation bypass, usage stats, exact-alarm permission, settings deep links; **Permissions Center** in Settings; one-time permission flow on first launch.
- Manifest: full-screen intent, usage stats, battery optimisation request, location for weather.
- App shell no longer re-renders every second (clocks are local, scheduler runs on a ref); store persistence debounced and flushed on hide.
- Lazy chunks for AI transports, agent executor and the exercise catalogue; main bundle stays within ~10 % of v1 while adding all of the above.
- Bengali weekday names everywhere (রবি সোম মঙ্গল বুধ বৃহস্পতি শুক্র শনি) with Noto Sans Bengali.
- Reminders: weekday rules, AI-written line, AI badge, Medicine / Activity categories.
- 42 unit tests (router rotation, cooldowns, action protocol, medicines, coach rules, quick commands) + runtime smoke test covering all 22 pages.

### Fixes
- Dependency cache keyed by label + API version (no cross-profile Gemini client reuse).
- Use `getTotalTimeVisible` for app usage on Android 10+.
- Focus timer gains `startCustom` (custom-length blocks from the agent).

## v1.0.0
- Initial public release: habits, counters, tasks, routines, goals, water, breathing, workouts, sleep, alarms, timers, reminders, AI coach (Gemini), charts, journal, discipline HQ, quit clocks, proof vault, PWA + signed Android APK pipeline.
