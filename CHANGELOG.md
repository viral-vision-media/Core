# Changelog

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
