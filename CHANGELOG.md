# Changelog

## v10.1.1 — the avatar really shows up on phones that ran the old build

- **The model is precached.** The service worker's file list never included `.glb` and workbox's 2 MiB size cap silently skipped the 6.4 MB model — so it was fetched from the network every time. It is now precached (`maximumFileSizeToCacheInBytes: 10 MiB`, `cleanupOutdatedCaches`) and works offline.
- **A cached "file not found" no longer sticks.** The app fetched the model with `cache: 'force-cache'`, which kept reusing the 404 that was cached before the model existed — phones that ran the earlier build showed the clay figure even though the server had the model. The fetch now revalidates (`cache: 'reload'`) while the service worker still serves the precached copy offline.

## v10.1.0 — the real human avatar

- **A real human body, shipped with the app.** `public/avatar/SelfDev_Avatar_Male_v1.glb` is generated from MakeHuman geometry (MPFB2 in headless Blender, CC0): ~19k vertices, a game-engine rig with a `Head` bone, `Eye_L`/`Eye_R`, four hair styles, three brow styles, lashes, briefs, and a `LIB_Skin_*`/`LIB_Eye_*` material library. All 46 morphs are real modeling targets — per-muscle (`muscle_chest`, `muscle_arms`, `muscle_thighs`…), per-fat-region (`belly_fat`, `love_handles`, `thigh_fat`…), age, condition (`condition_exhausted`, `condition_dehydrated`), expressions (`exp_smile_open`, `mouth_frown`, `emo_*`) and posture. Textures embed as WebP; the whole model is ~6.4 MB and works offline.
- **The generator is in the repo** (`scripts/avatar/generate_avatar.py` + README): rebuild or re-tune the body (age, muscle, weight, height, the target mix of every morph) and write the morph catalog with `node scripts/avatar-tool.mjs catalog …`.
- **Blink that cannot fight the coach.** A glTF weights track drives every morph of a node at once; the renderer now splits those tracks per morph and keeps only the blink ones, so playing the Blink clip never zeroes the body state.
- The clay figure stays as the fallback when the model file is absent.

## v10.0.0 — the 3D avatar, the mic on every page, AI that never leaves you without an answer, real time

### The 3D avatar (My Avatar)
- **One renderer for the whole app.** The same WebGL canvas moves between the Home card and the *My Avatar* page; three.js is loaded only when a 3D view is on screen (and on Home only once the card scrolls into view), so the first paint never waits for it. Low-end phones get a lighter profile (no antialiasing, capped pixel ratio, 24 fps).
- **The body your discipline builds.** `computeAvatarState` turns the whole day into a body: muscle grows slowly from the training history (about one month of daily training ≈ half the range, a year ≈ the full range) and **only where you train** — push-ups build chest and arms, squats build legs; body fat follows the 14-day calorie balance and sits on the belly, waist, chest, hips, thighs and face; no training for ten days starts to lose muscle; a very low intake thins the whole body. A body profile from a full-body photo (or set by hand) anchors the shape.
- **A face that answers the day.** Last night's sleep, hydration compared with what should be drunk by this hour, screen time, posture, the logged mood and the evening's habits drive the eyes, the brows, the mouth and the posture — never two opposites at once. The avatar blinks, breathes, sways, lip-syncs while the coach speaks and nods when an achievement unlocks. Every effect is explained on the page (*Why you look like this*).
- **Match my body.** A full-body photo goes to `/api/avatar/body` (vision; direct or via the server) and comes back as a body profile; the same profile can be set by hand when no key is free. Four presets show the range.
- **Look.** Hair (four styles or bald), eyebrows, skin tone and eye colour are saved with the data; the page offers Front / Face / 3/4 / Back cameras and *Save picture*.
- **The model file.** The app loads `public/avatar/SelfDev_Avatar_Male_v1.glb` (the contract is in `docs/AVATAR.md`: a `Head` bone, `Eye_L`/`Eye_R`, the hair and eyebrow styles, the `LIB_Skin_*` / `LIB_Eye_*` materials, `Idle` and `Blink` clips, the 215-morph catalog in `asset.extras.morphs`). Until the file is present the app shows a smooth clay figure built from blended metaballs (`fallbackRig.ts`) that follows the same state — muscle, belly, weight loss, posture, a face that blinks and frowns — so nothing on the page is a dead end. `node scripts/avatar-tool.mjs inspect|optimise` checks the GLB and adds a `Talk` clip.

### The mic on every page
- The voice bubble now works from any page: in the Android app it goes straight to the Gemini speech recognizer (the WebView recognizer that listened forever without answering is no longer trusted); in browsers the built-in engine is tried first and the provider after a failure. The engine is chosen per turn (`decideListenEngine`, `decideWebSessionOutcome`, `decideProviderTurn`), a recording format the browser really supports is picked (`chooseRecordingMime`), double starts are prevented, and **what went wrong is shown in the bubble** (`micFailureMessage`, `listenBlockerMessage`: no microphone permission, offline, no key) instead of silent listening.

### AI that never leaves you without an answer
- **A request waits for a free key instead of giving up.** When every key is cooling down, a user request joins a retry queue (checked every 3 seconds, up to 70 seconds) and the UI can show the wait; Settings' connection test can skip it (`noWait`).
- **A local answer when no key can answer.** `aiRequestOrLocal` + `localCoachReply`: rate limit, no key, offline, timeout or budget → the chat, the Scripts page, the day planner, the check-in, Capture, challenges, the meal review, the weekly review, the quit plan, the workout plan and the goal breakdown answer from Core's own rules on the phone, with a calm line saying so. The next request goes to the AI again.
- **Gates that do not lie.** `hasKeyedProvider` replaces `hasAnyProvider` wherever a feature decided whether to even try: a 60-second cooldown no longer switches the coach's voice off.
- **A background budget that leaves room for you.** Proactive features share 55 % of a 250-requests-per-key day and never wait; your own requests always go first. `AiHealth` reports the request ceiling and whether background work is allowed.
- Built-in keys are added as profiles on first read, not only when Settings is opened.

### Real time, not the phone's time
- `timeSources.ts` asks Cloudflare's trace and timeapi.io, validates every answer, requires two sources to agree, and accepts **any** size of error as long as the corrected year is plausible — a phone set to the wrong month is corrected like one that is five minutes slow. The IP-geo fallback (`ipwho.is`, `ipinfo.io`) finds the time zone when GPS is off.
- `now()`, `realNowMs()`, `wall()`, `todayKey()` and the date helpers are the only sources of "now" across the app (views, components, utils, the store, the agent, the coach snapshot); the header shows *internet time ✓ (device clock off by 2 h 13 m)* live (`clockStatusText`, `useNetClock`).
- **Native alarms and notifications fire at the right real time when the phone clock is wrong.** `toDeviceClockMs` converts the real instant into what the device clock reads; the Java scheduler also receives the offset and the zone (`coreAlarmClockOffset`, `coreAlarmZoneId`) and re-arms a repeating alarm for the next day in real time after it rings or after a reboot (`nextDeviceOccurrence`).

### Android toolchain
- `scripts/local-android-build.sh` installs the command-line SDK under `$ANDROID_HOME` (default `/tmp/android-sdk`), syncs Capacitor and runs Gradle — a real debug APK can be built and checked on a developer machine; CI stays the release path.

## v9.0.0 — the coach that acts on its own, a Reading Studio, weather-aware advice, the Journey calendar

### AI that keeps working
- **Several built-in Gemini keys, used in turn.** `VITE_PRESET_GEMINI_KEY`, `VITE_PRESET_GEMINI_KEY_2`, `VITE_PRESET_GEMINI_KEY_3` (repository secrets `CORE_PRESET_GEMINI_KEY*`). Every key that exists is added as a profile; a key the user removed on purpose stays removed until *Restore built-in keys*.
- **Cooldowns that match the real limit.** Google's `retryDelay` is read from the error: a per-minute window pauses the key for about a minute (it used to be ten), a daily quota for the stated time. A user's own request retries a key whose minute window has passed.
- **A background budget.** Proactive features (pre-generated lines, nudges, audits, initiatives) share a 60-requests-per-day budget so they never eat the quota your chats need. Fresh reminder lines have their own cap (40/day) because they are user-facing moments.
- **The real state, everywhere.** `getAiHealth()` → *AI ready · rate limit, retry in 40s · key resting 12 min · no key · offline*, shown on Home, the coach page, Reminders and Settings. **Try all keys again now** lifts every cooldown; **Restore built-in keys** re-adds the presets.
- The coach's snapshot now carries the hydration pattern, the rest-of-day forecast and the shower advice. New coach tools: `get_forecast`, `read_book_pages`, `book_command`; `log_water` back-fills a drink at a time.

### Coach autopilot
- Rule engine `evaluateInitiatives` (hydration gap, shower before the rain, reading behind, short sleep, overdue tasks, streak at risk, evening wind-down) runs every 15 minutes and on resume. It creates at most 4 reminders and speaks at most 4 lines a day, never during the sleep window, never twice for the same reason. Lines are rewritten by the AI in one request (`/api/coach/autopilot`) and fall back to the rule's own words. Everything is logged (`coachLog`) and a created reminder can be undone from Home.

### Reminders
- Preset-type reminders (hydration, breathing, coaching) get a **fresh line written when they fire** (`/api/coach/dynamic-reminder`, user-priority, with the day's rain / sun hint), falling back to the pre-generated line, the reminder's note and the local rule.
- The Reminders page shows what the coach scheduled today, the autopilot switch, *fresh AI line when a reminder fires*, *strict reminders lock the screen*, and **Check now**.

### Reading Studio
- Paper books: photograph a page (stored in IndexedDB, shrunk for the AI), **Read this page** transcribes and explains it (`/api/books/page`, vision). The text stays with the page so the coach can answer from it.
- E-books: import TXT / EPUB / HTML / MD (a dependency-free EPUB reader), read in the app with adjustable text, per-chapter position.
- Chapters: page ranges for paper books, imported chapters for e-books; **Write guide** produces a summary, key ideas, applications and questions from the chapter's own text (`/api/books/guide`).
- **Ask the book** (`/api/books/ask`) answers from the photographed pages and the current chapter, with citations.
- Reading timer, position slider, streak, pages-today. Agent commands `analyze | guide | open` are replayed when the page mounts.

### Weather, water, Journey, gym
- `fetchWeather` brings the hourly + daily Open-Meteo forecast (server and direct); `useWeather` exposes `hourly`, `daily`, `highlights`; `forecastStore` keeps the last forecast for plain-TS readers.
- **Shower advisor** (`showerAdvice`): cold / cool / warm / hot water from temperature, season and rain timing, the best minute to shower, a line the coach says. On Home and Skincare.
- **Drink timeline**: `addWater` records every drink with its time (`waterLog`); the Water page shows the timeline, the usual windows, the dry gap and a back-fill control; `hydrationPattern` / `suggestedHydrationMinute` drive the autopilot.
- **Journey calendar** (`monthGrid`, `dayActivity`): the month at a glance with activity dots and a heat colour, a day detail, **Smart gym today** (`gymDay`), activity lines in the timeline.
- **Gym achievements** (`evaluateAchievements`): 28 badges over workout logs, habits, reading and hydration; personal records, limit-breaking days, streaks; announced once (`AchievementsGrid`).

### Navigation, scripts, clock
- `navMap.ts` is the single source for sidebar, dock and pages hub (Today / Build / Body / Mind & Tools / Review / System) with live badges (`navBadges`).
- `scriptPlayer.ts`: one global player; scripts play from the library, the voice bubble panel, the agent, or on a repeat interval (`Script.repeatEveryMin`, 15–120 minutes, never during sleep or focus). A now-playing bar follows the script.
- Launch events (`gymLaunch`, `breathingLaunch`, `playScript`) are replayed when the lazy page mounts and can auto-start; Home's three CTAs really start their features.
- Native notification / alarm plans use `upcomingWallInstants` (location wall clock), not the phone's zone; the network clock is re-synced every 30 minutes and the plans are rebuilt when the skew changes.

### Settings
- Settings → *Coach intelligence*: Coach autopilot, Fresh AI line when a reminder fires, Scripts on repeat, Scripts in the voice bubble, Reading goal, the live key state, Try all keys again now, Restore built-in keys.

## v8.0.0 — the routine clock, a smart schedule, the voice bubble, an alarm that cannot be missed

### The routine clock
- **Every routine step has a real clock time.** A morning routine is anchored to your wake-up time: with a 6:00 AM wake-up, "Make Bed 2m · Brush Teeth 3m · Hydrate 2m" reads **Make Bed 6:05 – 6:07 AM · Brush Teeth 6:07 – 6:10 AM · Hydrate 6:10 – 6:12 AM**. Change the wake-up time and every step moves with it. Evening routines are placed so the last step ends at bedtime; a routine can also have a fixed start time or no clock at all.
- **The coach forces the step when its time arrives.** At a step's clock time Core opens a check-in ("Make Bed · 6:05 – 6:07 AM · 2 minutes — do it now, nothing else"), says it out loud, and ticking it off completes the step. Once per step per day, never hours later. A notification reaches you when Core is in the background. Toggle: Settings → *Coach forces each routine step*.
- **A timeline instead of a list.** Each routine is a clock rail with a live "now" marker, a progress bar for the routine's window, a picture for every step (guessed from its title), the minutes left on the live step, and an in-place editor for the title, the length and a start offset (a gap before a step). Steps can be run with the step-by-step runner and its timers.
- New coach tools: `set_routine_clock` (anchor a routine to wake-up, bedtime or a fixed time), `update_routine_step`. The coach's snapshot carries the whole **ROUTINE CLOCK** with live status, so it can say "Make Bed is due at 6:05" and never nags about a step that is already done.

### The smart schedule
- **One picture of the day.** The new *Smart Schedule* page merges the wake alarm, timed routine steps, schedule events, reminders, medicine doses, training slots and custom alarms into one ordered timeline with a 24-hour day bar, a live now-line, free gaps and overlaps.
- **Events with a place.** Anything with a time — "dentist tomorrow at 10", "meeting at 4" — is an event with a type and a *place* (home, gym, office, school, anywhere). Events can be fixed (never moved) or flexible, can ring like an alarm, and repeat on weekdays.
- **"I'm going outside."** Tell the coach you are away from 2 to 6 and it moves the things that need home to the nearest free time after you are back, keeps what can be done anywhere, and flags a fixed meeting that clashes — then says what it moved. The same planner is on the page as **I'm away**, with a preview before anything moves.
- **Plan my day.** Open tasks without a time are placed into the free gaps between your fixed events and routines, as schedule events.
- New coach tools: `add_schedule_event`, `update_schedule_event`, `remove_schedule_event` (asks first), `list_schedule`, `plan_my_day`, `im_away`. The snapshot carries TODAY SCHEDULE EVENTS, NOW / NEXT and FREE GAPS. 10 events ring a reminder before they start.

### The voice bubble
- **The coach on every page.** A small draggable orb sits on every page; tap it to start Voice Talk (or a Live Call, by mode), tap again to stop. It shows what the coach is doing — idle, listening (with your live mic level), speaking — and expands into a mini panel with the transcript, the mode switch and stop. It snaps to the nearest edge and remembers where you put it.
- **Over other apps (Android).** With *Display over other apps* allowed, a native twin of the orb stays on screen while you are in YouTube or any other app. Tap it to open Core straight into a conversation; long-press to hide it. It comes back on the next launch when you left it on. Settings → *Bubble over other apps*.

### An alarm that cannot be missed (Android)
- **It really rings.** A native ringing service plays Core's own alarm tone on the alarm audio stream with that stream forced to maximum — the ringer and media volume do not matter, and it bypasses Do Not Disturb. The previous alarm volume is restored afterwards. A strong vibration pattern runs with it.
- **It wakes the screen** and opens Core over the lock screen (full-screen notification with Dismiss and Snooze 5 min).
- **It does not give up.** Unanswered, it rings for 15 minutes, then re-rings every 5 minutes (three times). A second trigger one minute later catches a dropped exact alarm.
- **It survives a restart.** Every alarm is stored and put back after a reboot (alarms used to vanish on restart — one way an alarm was silently missed), and again when the exact-alarm permission is granted.
- **It advances itself.** Repeating alarms move to their next day natively after they ring, so tomorrow's wake-up exists even if Core is never opened again today.
- Settings → *Never miss the alarm* shows the two permissions it depends on (exact alarms, show over the lock screen) and has a **Ring test** that rings the real alarm in 20 seconds.
- In the app, the web alarm no longer plays a second sound on top of the native ring; Dismiss and Snooze in the app control the native ring.

### Phone awareness
- The coach's snapshot now includes the **phone battery** and whether it is charging, so it can warn before the battery gets too low for the alarm.
- **Charger announcements**: the coach says when the charger is connected, when the battery is full (time to unplug) and when the charger is removed. Toggle in Settings.

### Skincare & hygiene
- **A real AM / PM regimen** with a picture, a how-to and a clock time for every step (cleanser, toner, vitamin C, moisturizer, SPF in the morning; cleanse, exfoliate, night serum, eye cream, moisturizer at night), a streak, a week strip and photo proofs for the steps that want one. Steps can be added, edited, hidden and reset.
- Morning steps start after the morning routine ends; evening steps lead up to bedtime.
- Brush, face wash and the shampoo planner moved here from the Meals page.
- New coach tools: `log_skincare`, `list_skincare`.

### Counters, growth, meals
- **Counters explain themselves**: a big number with a goal ring, "+N today", "N to your goal", the best value, a 14-day activity strip and a value history. Every change is recorded.
- **Growth dashboard** on the Charts page: a 30-day growth score with its direction against the month before, a 12-week heatmap with month labels, personal records (best day, perfect days, active days, level), live streaks and goal rings.
- **Meals is meals only.** The room / bed / hygiene checklist, brush & face wash and the shampoo planner left the page. Meals can have a **photo** — kept from the AI photo scan or added to a manual entry — and can be saved as a proof photo.

### Smaller
- The floating voice bar and the bubble hand over to each other; the bubble shows a live badge on the native orb.
- The desktop sidebar lists the two new pages; the Pages hub shows the schedule count and the skincare streak.
- The browser smoke test walks the folded sidebar groups (it had stopped matching the sidebar) and the v7 Music page.
- 27 new tests (422 total).

## v7.0.1 — fixes from the second pass

- **Photo proofs ask on every path.** Ticking "Brush AM", "Face wash", "Bed made" or "Clean room" on a page now offers the camera too (it only worked when the coach logged it), and the capture sheet has the missing Brush teeth, Face wash, Clean room and Shampoo tiles — the prompted one is pre-selected.
- **Reminder "Test" always announces.** Testing two reminders within 45 seconds used to leave the second one silent (it was treated as part of a burst).
- **One-off reminders switch themselves off** the day after their date, so they stop counting as active — including the catch-up reminders v7 creates.
- **A single wake-up notification.** The native lock-screen alarm now replaces the plain alarm notification for the same occurrence instead of ringing twice.
- **Voice Talk on a server deployment.** The speech-to-text check now asks `/api/health` first when it has not been probed yet; before, Voice Talk could refuse with "add a key" although the server was able to transcribe.
- **Echo guard for queued lines.** A reminder that waited in the speech queue is registered as "our own voice" when it actually starts, so Voice Talk cannot mistake it for the user speaking.
- **Catch-up reminder rule is a tested pure function** (`catchUpReminderFor`): a miss right before bedtime moves the catch-up to 30 minutes after wake-up on the right day.
- The coach's welcome line uses your current name (it kept the pre-onboarding "Friend" forever).
- Medicine adherence reads "—" instead of "100 %" when no dose was due (page, Home widget, voice briefing and the coach's answer).
- The music engine no longer throws without Web Audio (tests, restricted WebViews); a dead helper was removed.
- 8 new tests (395 total).

## v7.0.0 — one voice at a time, a coach that knows the clock, music for every session

### One voice at a time (the voice arbiter)
- **Every spoken line now goes through one controller** (`speakCoachSpeech` in `utils/audio.ts`). Before v7 each voice path managed itself, so two voices could talk at once: a reminder over a coach reply, the rep counter over a coach line, the app's text-to-speech over the Live voice, three reminders cutting each other off.
- Lines have a priority. A **reply** (the coach answering you) always takes over. An **announcement** (reminders, warnings, pop-up scripts) waits in a short queue and is spoken after the current line — never on top of it. A **cue** (breathing steps, rep milestones, page flavour) plays only when the voice is free and is skipped otherwise, because a late cue is worse than no cue.
- **While a Live Call is open the Live model owns the voice.** Cues are skipped and everything important is handed to the model to say in its own voice — nothing is played over the conversation any more (gym lines, breathing cues, modals, medicine confirmations, focus warnings included).
- The **rep counter** yields to the coach and is stopped like every other voice; the legacy single-clip path no longer talks over a newer line; the stream-to-speak reply registers as the owner of the voice so reminders wait for it.
- Pressing stop now also forgets the reminder lines still waiting (they used to start the moment you pressed stop).
- Interrupted lines no longer lift the music ducking while the next line is already speaking.

### Live Call fixes
- **Interrupt really interrupts.** The Express relay (`/ws/live`) now forwards the interrupt (activity start / end markers) to Gemini; before, the model kept generating the old turn and its audio played next to the new reply. The client keeps the interrupted turn muted until the server confirms or the turn ends (6 s safety net instead of 2.5 s), and chunks that were mid-resume when a session closed no longer play.
- **Opening cue no longer dropped on APK / static hosts.** `connectDirect()` emitted `ready` from `onopen`, before the transport existed, so the greeting and the first mic frames were lost. `ready` is now emitted after the transport is assigned.
- Sessions that lost a race (stopped or restarted while connecting) are closed instead of being left open next to the new one; a relay that already lost can never become the transport again.
- Live playback counts as "the app is speaking", so coach cues stay silent for exactly as long as the model talks.

### Voice Talk fixes (server deployments)
- Voice Talk no longer refuses to start when the Gemini key lives on the server instead of in a client profile: the check now also accepts `/api/health` → `sttAvailable`.
- Transcription uses the detailed route: the real error reaches the user and the **spoken language is passed as a hint** (it was dropped before, also in the provider fallback of `listenWithFallback`).

### Server
- **TTS fallback model.** When the primary voice model fails on quota or a server error, the same sentence is spoken by `AI_MODELS.ttsFallback` before the request fails (it used to fail outright).
- `express`, `dotenv`, `ws` and `tsx` moved to `dependencies` — `npm ci --omit=dev && npm start` no longer crashes at boot on a production host.

### A coach that knows the clock
- Every prompt (text chat and Live) now carries a live **TIME block**: part of day, whether you are inside your sleep window, how long until bedtime, how long since wake-up, and what the moment is good for. Bedtime countdowns are computed from your settings, never guessed.
- Every prompt carries **REMINDERS TODAY**: each reminder due today with its live status — DONE, MISSED, DUE NOW, or "in 2h 10m" — plus adherence for the day. The coach never reminds about something already done, mentions a missed item once and offers the two real options (do it now / reschedule or skip), and gives a one-line heads-up for what is due within the hour.
- The coach **creates reminders itself** when you say "remind me", give a time or a deadline, or ask not to forget something — and offers a one-off follow-up when something was missed. It checks for duplicates first.
- Faster replies: the first sentence is the answer or the action, no preamble, one to three sentences by default (two to four with rich talk on).

### Smart reminders
- **Reminders that fire together are announced together.** The first of a burst chimes and shows at once; everything that follows within the window is spoken as one calm sentence ("Three reminders: Stretch, Breakfast and Gym") instead of five interruptions.
- **Quiet while you focus.** During a focus session, non-strict reminders stay silent (notification only). A reminder you already handled is not announced again.
- **"If I miss, remind me again."** A reminder that becomes missed gets a one-off *Catch up* reminder 30 minutes later (moved to after wake-up when you are about to sleep) — never twice, never for interval reminders. Toggle: Settings → *Follow-up reminder when something is missed* (and on the Reminders page).

### Music for every session
- **Gym, Cardio and Yoga are separate music sections.** Each place only offers its own stations and your own tracks for that section: the Gym shows gym music, cardio sessions show cardio, yoga and breathing show yoga.
- New stations: **Cardio Run** (128 BPM), **Slow Flow** for yoga (66 BPM warm pads), and **Motivation** — an uplifting theme that plays anywhere (chores, deep work, grey mornings). Hustle moved to the cardio section.
- **Moments get music**: a *Victory* theme when a challenge is completed, a *Reset* theme when one fails — each with one spoken line from the coach.
- New tools: **`search_music`** (find a track or station from plain words — "something calm", "cardio", "lofi"), **`next_music`**, **`previous_music`**. `list_music` now lists the stations by section. The coach offers the matching station when you start training, studying or winding down.
- Six new sound effects: verified, coin, reminder, check, whoosh, drumroll (the verified sound plays when a photo is AI-checked).

### Photo proofs
- Making the bed, face wash, brushing teeth and a clean room are photo-proven habits. When one is logged without its photo — by voice or on a page — **the coach asks for the photo in one sentence and the camera opens**. The snapshot tells the coach exactly which proofs are missing, so it never nags about a photo you already added. Toggle: Settings → *Ask for photo proofs*.

### Phone
- **No more zoom.** Pinch and double-tap zoom are locked: viewport, CSS `touch-action`, a gesture guard, and — because Android ignores the viewport for accessibility — the WebView's zoom controls are switched off natively.
- **The app opens when the phone is locked, when it matters.** The wake-up alarm and custom alarms are now scheduled as native alarm-clock alarms with a full-screen intent: Android wakes the screen and opens Core over the lock screen at the alarm time, like a real alarm clock app.

### Pages
- AI coach page: the "What the coach knows" card is back to full width (on desktop it was squeezed into a single grid column and wrapped letter by letter); quick prompts wrap instead of being clipped; the header controls sit in a neat 2×2 grid; the voice mode switcher shows which mode Start will use.
- Pages get extra bottom padding while the floating voice bar is visible, so the last card can always scroll clear of it; the bar's title no longer repeats "Voice Talk".
- Smaller fixes: the mobile header clock has its gap back, the Pages hub quick strip wraps, the workout plan label and button no longer share one line, "Meals: …" is labelled, the Focus tile no longer says "0 ml water", Medicines and Sleep show "—" instead of 100 % / "−h" with no data, the voice-failure toast no longer repeats its advice.

### For developers
- New pure modules with tests: `utils/timeAwareness.ts` (time context, reminder timeline, burst line, delivery rules), the voice arbiter in `utils/audio.ts`, music search and stations in `utils/music.ts`. 13 new tests (387 total).
- New settings: `autoFollowUpMissed`, `photoPrompts`. New app-bus event: `proofPrompt`. New native plugin methods: `scheduleWakeAlarm`, `cancelWakeAlarm` (`WakeAlarmReceiver`).

## v6.1.0 — full control: the voice coach can read, create and edit everything

### Read everything (19 new tools)
- **Every collection is now queryable by voice or chat**: `list_counters`, `list_goals`, `list_medicines`, `list_challenges`, `list_stakes`, `list_rewards`, `list_books`, `list_scripts`, `list_alarms`, `list_meals` (any date), `list_journal`, `list_quit_habits`, `list_shopping`, `list_music`, `list_memory`, `list_routines`.
- **`get_stats`** — averages and totals for today / week / month: habit %, water, sleep, workouts, focus, calories, protein, screen time, reminders done/missed.
- **`get_streaks`** — every live streak in one block: habit streaks (current/best), quit clocks, bed-escape streak, challenge runs.
- **`search_app`** — one query searches everything at once (tasks, habits, reminders, medicines, goals, counters, scripts, books, challenges, stakes, memory, shopping) and reports exactly what matched.
- Empty installs get graceful "No X yet — create one with …" answers instead of failures.

### Create and edit everything (33 new tools)
- **Goals**: `add_goal`, `remove_goal`, `add_milestone`, `toggle_milestone`.
- **Books**: `add_book`, `update_book` (pages read / current page / completed), `remove_book`.
- **Quit clocks**: `add_quit_habit` (with the money saved per day and the personal why), `update_quit_habit`, `remove_quit_habit`.
- **Alarms**: `update_custom_alarm` (time, label, weekdays, enabled), `remove_custom_alarm`.
- **Scripts**: `update_script`, `remove_script`.
- **Routines**: `add_routine`, `remove_routine_step`.
- **Voice-first daily life**: `save_day_review` (the evening review by voice — rating, win, lesson), `set_day_plan` (a full schedule in one sentence), `set_habit_detail` (felt rating + note), `set_shampoo_cadence`.
- **Gym & body**: `log_workout_set` (sets × reps/seconds with estimated minutes), `remove_workout_log` for wrong entries.
- **Everything else**: `edit_counter`, `remove_challenge`, `clear_shopping`, `add_booster`, `remove_booster`, `toggle_theme`, `set_user_name`, `set_music_volume`, `stop_focus`, `share_progress_card`, `open_capture` (opens the camera for a proof photo: Wake Up, Make Bed, Meal, Workout, Memory…).

### Safety with this much power
- Every new removal joins the confirmation machinery (two or more in one turn, or anything reading like "all", waits for a tap) — and **`clear_shopping` always asks first** because it wipes the list by definition.
- Every new data-changing tool has an **undo** inverse on the 20-deep stack (verifiable via `undo_last_action` and the Undo buttons).
- Truthful results everywhere: `not_found` / `ambiguous` (with candidates) / `invalid` for missing numbers, bad dates, out-of-range ratings — the coach says what is missing instead of inventing it.
- The Live and chat system prompts now state the full read/edit capability and demand the matching tool be *used*, not described.

### Also
- 145 tools total (93 before), every one verified to have an executor handler by the test invariant.
- Tests: 374 passing (348 before) — 26 new covering every read tool, every edit tool's happy path, undo round-trips, the always-confirm rule, invalid-argument rejections and the bus events.

## v6.0.0 — voice that follows you everywhere, a Live coach that actually controls Core

### Voice stays on when you change pages
- **One voice session for the whole app.** The Live session, Voice Talk, the microphone, audio playback and the transcript now live in an always-on coach at the app root (`CoachProvider`). Before, the Coach page owned them and unmounted the moment you opened any other page, which cut the microphone and the socket mid-sentence.
- **A floating mini voice bar** on every other page while voice is running: status, live mic level, the coach's live subtitle, pause/unmute mic, interrupt, switch between Live Call and Voice Talk, undo the last action, end the session — and tap it to jump back to the Coach page. It sits above the dock and the music mini player.
- **The Gym shares the same session.** "Live Mic" in the Gym used to open a second Live session that fought the Coach page for the microphone; it now starts the one session in trainer mode (with the exercise, sets and reps as context) and keeps your voice commands ("pause", "rest two minutes", "finish set", a number) working.
- **Auto-reconnect with exponential backoff** (1.2 s → 30 s, up to 6 tries) when the socket or the microphone drops on a tab switch or a weak network, with a visible "Reconnecting (try n)" state. While the tab is hidden no attempts are burned; coming back resumes the audio contexts and reconnects.
- **Pause Mic is not End Session.** Mute keeps the session open while you browse or think; the orb and the bar show "Muted — mic paused".
- **Reminders ride the live session**: when Live is open, a reminder is handed to the live coach as a cue instead of a second TTS voice talking over the conversation.

### The Live coach can now do things
- **Tools in Live.** Every Core tool is declared to Gemini Live (on the relay and in direct mode). The model's `toolCall` is executed against your real data with the same executor the text chat uses, the result is shown as a toast and in the action log, and the real outcome is sent back so the coach confirms what actually happened.
- **It never claims a success that did not happen.** Tool results are structured: `ok`, `not_found`, `ambiguous` (with the matching candidates), `pending_confirmation`. The system prompt forbids "Done!" before a result says so and tells the coach to ask which item when a title matches several.
- **Text chat tells the truth too.** `/api/agent` no longer answers the model with a fake `{ok:true}`: the app executes the tools, and when something failed, was ambiguous, or a read tool returned data, a short follow-up turn lets the model phrase the real outcome. Every tool result shows under the reply (✓ done, ⚠ not found + "Which one: …").
- **Bulk deletes ask first.** Two or more removals in one turn (or "clear all") are held until you tap Confirm on the Coach page or in the floating bar; the coach waits for that tap and confirms afterwards. One removal you clearly asked for goes through.
- **Undo.** "Undo that" / "cancel what you just added" (`undo_last_action`) and an Undo button on the last change — tasks, habits, reminders, meals, counters, logs and more keep an inverse.
- **New tools**: `update_task`, `update_habit`, `update_reminder`, `update_journal`, `edit_meal`, `update_goal`, `get_today_summary`, `list_tasks`, `list_habits`, `list_reminders`, `navigate_to` ("open my tasks", "go to the gym", "show medicines"), `open_modal` (check-in, panic reset, alarm test), `undo_last_action`.
- **It knows what you are looking at.** When you switch pages during a Live session the model receives a silent `[screen]` cue with the page and its items, so "mark this one done" on the Tasks or Medicines page resolves against live data instead of the snapshot taken at connect time.
- **Action log** on the Coach page (and the bar's last line): every change the coach made, with source (live / chat) and an Undo button.
- Every tool in `AGENT_TOOLS` is verified to have an executor handler by a test, so nothing silently fails in either chat or Live.

### Voice UX
- **Mode switcher** on the Coach page: Live Call (real-time Gemini with tools) ↔ Voice Talk (turn-based, any provider) from one control; switching ends the other mode cleanly so they never share the microphone.
- **Distinct states**: Muted, Reconnecting, Connecting, Doing it (tool running), Speaking, Listening, Thinking — on the orb, the bar and the Gym.
- **Concise by default mid-task**: during a workout (or with "Concise" on) the Live coach keeps turns to 1–3 sentences.
- Music ducks under the Live coach's voice and comes back when it stops.
- Fixed: interrupting the Live coach no longer lets the rest of that turn's audio start playing again; a voice failure during a streamed reply never wipes the text reply; Voice Talk shows "listening" immediately and re-arms without a stale "speaking" gate; the barge-in recognizer no longer re-arms forever after an abort.

### Server, models and TTS
- `/ws/live` relay: sends `ready` only after the Gemini session is really connected (opening cues and early audio are queued, not dropped), a 25 s ping heartbeat with a 70 s timeout, real close codes/reasons, `tool_call` / `tool_response` round-trip with an 8 s guard, and `audio/pcm` + `audio/l16`.
- `withRetry` (exponential backoff + jitter) on every Gemini call; `/api/health` reports `aiConfigured`, `speechifyConfigured`, `ttsAvailable`, `sttAvailable`, `liveAvailable` and the tool count; the Settings panel shows a "Server AI ready" badge and enables Test.
- The 11 missing endpoints (`/api/coach/checkin`, `/api/medicine/analyze`, `/api/script/generate`, `/api/coach/plan-day`, `/api/coach/quit-review`, `/api/coach/phone-review`, `/api/coach/lines-batch`, `/api/coach/initiative`, `/api/coach/weekly-review`, `/api/workout/plan`, `/api/goal/breakdown`) are implemented on the server, so they work without a device key.
- Current model ids (`gemini-helium`, `gemini-3.8-flash-lite-tts` with `gemini-3.8-flash-tts` as fallback, `gemini-3.5-transcribe`, `gemini-4-live`) with automatic migration of stale saved ids on existing installs.
- TTS: `/api/voice/speak` and the direct client return full metadata (`audioBase64`, `mimeType`, `words`, `chars`, `voice`, `provider`), detect WAV/MP3 versus raw PCM so headers are never doubled, and accept an optional server-side Speechify key. The fallback voice is never cached under the requested voice's key again.
- `metadata.json` requests the `microphone` and `camera` frame permissions (Start Live no longer fails on the packaged app).
- `recordUntil` no longer cuts off mid-sentence after 1.5 s (real clock timing, `speechLevel 0.06`, `minSpeechMs 450`), `listen()` fires `onEnd` at most once, and `listenWithFallback` transcribes through the provider when the browser speech engine is missing.

### Also
- `coach/CoachProvider.tsx`, `coach/FloatingVoiceBar.tsx`, `coach/livePrompt.ts`, `coach/snapshot.ts`, `coach/voiceState.ts`, `coach/bridge.ts`, `services/agentPrompt.ts`, `utils/retry.ts`, `utils/audioFormat.ts`.
- Tests: see the summary line at the end of this release.

## v5.6.0 — the voice pool that shows its fuel, a coach that talks at the right moments, the Journey page

### Voice — "never runs out" is now measured
- **Monthly voice accounting.** Every reply counts the characters each Speechify key billed, per calendar month. Speechify's published Free plan is 500,000 characters a month per key; the two built-in keys are two separate pools (a million characters a month — a coach reply is about 100–200 of them).
- **The coach starts from the key with more left.** With two keys of the same priority the router now picks the one that billed fewer characters this month, so both pools drain evenly and an exhausted key is never tried first. A user's own priority order still wins.
- **An exhausted key rests for hours, not half an hour.** The monthly-quota error used to bench a key for 30 minutes and then fail again on the next reply; it is now six hours (the per-second rate limit keeps its short cooldown).
- **Voice pool meter** in Settings → Sound & voice: every key with what it billed this month, against its free characters (the built-in keys) or against the most-used key (your own key), "resting" while it is benched. The AI Providers panel shows "n this month" per key too.

### The coach speaks at the moments that matter
- **Challenge day held** — "Day 1 of 7-Day Morning Protocol banked. 6 to go. Same time tomorrow." (milestone lines on the milestone days), a **rest day** taken on purpose, a **restart** — from the hub and from the Home widget.
- **The evening review** — "Solid day, Friend. You said it yourself: started a challenge and kept day 1."
- **Habit streak milestones** at 3, 7, 14, 21, 30, 50, 66, 100 and 365 days ("66 days — it's a habit now; it runs itself") and every 25 identity votes.
- **The comeback** — tick a habit the day after you missed it and the coach says so: "Yesterday slipped. Today you came back — that is the whole game. Never miss twice."
- One gate for all of them: they respect the auto-voice setting, never interrupt a reply that is playing, and stay silent (no warning) when no voice is configured.

### Journey — your days, kept
- A new page (Plan & grow → Journey, also in the phone dock, the pages hub, the search palette and the AI's `navigate_tab`): day by day, **every photo with its note and AI description, the evening review, what each habit felt like, the challenge days held, the journal**. Month headers, filters by photo kind, a photo lightbox with arrow keys, Escape to close.
- **Tap a day to hear it**: "January 15th. Two moments: a memory and a reading. You rated it 7 of 10 — solid. Your win: started a challenge and kept day 1." "Hear this moment" speaks the photo's description and the coach's comment.
- **The coach remembers**: the last five days you kept something are part of what the AI sees, so "what did I do yesterday?" is answered from your own record.

### Smaller
- **Capture from the search palette** (Ctrl K → "Capture a photo"), on top of the Home header and the Journey card.
- Escape closes the Capture sheet and the habit details sheet.
- **Phone fix**: the top bar's Install button and the Clock card on Settings pushed the page wider than a 390 px screen (a sideways scroll); both fit now.

### Also
- `utils/coachCue.ts` (the cue bus + milestone rules), `utils/journey.ts` (the day model, spoken summaries), `views/JourneyView.tsx`.
- Tests: 268 (was 252) — least-used-first voice routing, monthly roll-over, the long bench, the voice pool list, cue delivery, milestone / comeback lines, Journey grouping, stats and spoken summaries, the AI's recent-days context.

## v5.5.0 — challenges with a live clock, a photo for everything, if-then plans, real-time voice, soundscapes

### Challenges — start one today and the clock starts today
- **Multiple challenges at once** (up to 3 active): the old single "Challenge" card is now a **Challenge Hub** with Active / Start / History tabs. Every challenge keeps its own day log, resets, best run, photos and start time.
- **15 ready templates in 6 categories** — Morning Reset (7 d), Iron 75 (75 d, strict), No-Spend (30 d), Cold Shower (30 d), No Sugar (21 d), Hydration (10 d), Sleep Window (14 d), Strength (30 d), Walk (21 d), Stoic Week (7 d), Deep Work (14 d), Reading (30 d), Still Mind (21 d), Digital Sunset (14 d), Dopamine Detox (7 d, strict) — plus a **custom builder** (title, days 3–365, your own rules).
- **Two modes.** **Strict** counts one unbroken run — a missed day does not end it but puts you back to day 1 (the "75 Hard" rule). **Flexible** (the default) counts every day you kept: **3 free days** for the whole run, and the challenge only fails on the 4th missed day.
- **A live timer from the moment you start it** ("since 12 h 04 m"), day dots for the whole run, milestones (25 / 50 / 75 %, halfway, last day) with their own fanfare, a calendar view of every day (done / rest / free / missed), the projected end date, and a coach line that speaks your next best step.
- **Photo of the day**: each challenge day can take a photo straight from the challenge; it is linked to that day and lands in the Journey gallery with its time and an AI caption.
- **Rest day** button for flexible challenges (training, travel, sickness) — a rest day is planned, not a miss: it counts as a kept day and moves the end date one day later. Never two rest days in a row.
- Restart (fresh clock, resets kept), abandon (kept in History), delete. Completed and failed challenges settle automatically when the day turns.
- The AI coach can check you in ("mark day 4 of my reading challenge done") and start a challenge from chat ("start a 21 day no sugar challenge").

### A photo for everything — Capture
- **One Capture sheet for the whole app** (Home → **Capture**): choose what the photo is about — Memory, Challenge, Habit, Meal, Workout, Body progress, Focus, Book, Journal, Meditation, Cold shower, Skill, Wake-up, Make bed — take it or pick it, add a note.
- **Every capture keeps everything**: the time (and "this morning / this evening"), the note, the link to the habit / challenge / journal entry it belongs to, an **AI description of the photo** and the coach's comment. The ten task categories are still judged (verified / score / verdict); the others are described.
- **Journey gallery on Home** — the latest six moments of your life, tap to open the day.
- **Per-habit details**: tap the ⓘ next to a habit on Home for **how it felt** (Brutal → Great), a note and a photo — kept for that day, that habit ("the story of the habit survives, not just the tick").

### Habits that stick — the science part
- **Implementation intentions ("After … I will … If … then …")**: the habit form now has the cue, the why and a backup plan for bad days, with suggestions, and shows the sentence as you type. A meta-analysis of 94 tests found this medium-to-large effect (d = 0.65) on actually doing the thing (Gollwitzer & Sheeran, 2006). The plan shows on Home under the habit until it is done.
- **Forgiving consistency**: a 28-day consistency % (a missed day costs 1/28, not the whole streak) instead of all-or-nothing, and **identity votes** — every tick is a vote for the kind of person you are becoming ("12 votes for being an athlete").
- **Edit a habit** (pencil) without losing its history. The coach reads your plans and progress and uses them in its answers.
- Research note behind these choices: `docs/MARKET-GAP-ANALYSIS.md`.

### Evening day review
- **Rate the day 1–10, name the one win, attach the photo of the day** — ten honest seconds. Nights-in-a-row counter, a different prompt each time, and a "tonight" line the coach can speak. The review goes into the coach's memory of your day.

### Voice — real time
- **Stream-to-speech**: while the AI is still writing, every finished sentence is already being spoken (first sentence in well under a second on a good link); the chat bubble fills in live with a caret. Interrupt at any time — the queue stops and the mic re-arms. Falls back to the v5.4 sentence pipeline when a provider cannot stream or the device voice is used.
- Two more bedtime soundscapes and all ten soundscapes in the focus screen (see below).
- The coach's commentary on photos, challenge milestones and the day review is spoken when auto-speak is on.

### Sound — SFX and soundscapes (all synthesized on the device, nothing downloaded)
- **10 soundscapes**: Soft Rain, Ocean Waves, Brown Noise, Night Drone, **Fireplace, Forest, Café, Summer Night, City Traffic, Deep Work Pulse** (40 Hz focus rhythm). Start one from the Home focus widget, the Sleep page or the focus screen.
- **11 new SFX**: challenge start, day checked, challenge complete, challenge failed, milestone, rest, stamp (review), capture, focus start / end, ignite — 49 in total.

### Home — the desktop look
- **Insights bento grid** on Home: 26-week heatmap of discipline, the live challenge widget, the Journey gallery, identity votes, the day review and a focus + soundscape widget. On a phone they stack; on a desktop they form a dashboard row.

### Fixed
- A unit test for the quit-clock count was pinned to a calendar date and failed once the date rolled over; it now derives its expectation.

### Also
- `utils/challengeEngine.ts` (pure engine), `utils/streamText.ts` (sentence feed), `utils/captures.ts`, `utils/habitIntent.ts`, `utils/dayReview.ts`, `components/challenges/ChallengeHub.tsx`, `components/CaptureSheet.tsx`, `components/HabitDetailSheet.tsx`, `components/v5/HomeInsightsGrid.tsx`.
- Tests: 252 (was 231) — challenge engine (start today, strict vs flexible, grace days, rest days, settle, milestones, coach lines), sentence feed, consistency, identity votes, captures.

## v5.4.0 — the voice engine: a real deep male coach voice, instant replies, captions, a cache that pays once

### The coach voice
- **Nine measured deep male voices on Speechify neural TTS** (simba-3.5). Every male English voice of the catalog was ranked by synthesizing a real coach line and measuring median pitch and spectral centroid — the default **Rob** (86 Hz, dark, American) is both the deepest and the warmest neutral voice; *Benjamin* (British mentor), *Oliver* (the deepest, 70 Hz), *Ken*, *Phil*, *Jesse*, *Mark*, *Arun* (Indian English), *George* round it out. Pick them in **Settings → Sound & voice** (free CDN preview on each) or the voice menu on the Voice Coach screen.
- **Two built-in voice keys** (two separate free accounts → two independent monthly character pools, renewed every month) are injected at build time from the repository secrets `CORE_PRESET_SPEECHIFY_KEY_1/2`, exactly like the built-in Gemini key. The router tries key 1, then key 2, then **Gemini TTS as the automatic backup voice**, then any voice provider you added — the coach never goes silent because a quota ran out.
- Speechify transport details: `simba-3.5`, `mp3_24000_64` (a fifth of the default payload), per-key concurrency guard (2 in flight, free plan allows 3), a per-second 429 is waited out once before the key is rotated, errors mapped to the router codes (`bad-key` / `rate-limit` / `quota` / `model` / `server`), and the **billed characters are what the usage panel counts** for a voice key.
- Voices are provider-independent: a Speechify id on the Gemini fallback maps to Charon; a Gemini id on a Speechify key maps to Rob. The UI shows "spoken with the Gemini backup voice" when that happens.
- **Existing installs move once from the untouched v5.3 default (Charon) to Rob**; a voice you picked yourself is never changed.

### Speed — replies speak in about half a second
- **Sentence pipelining**: a reply is cut at sentence boundaries; the first sentence is synthesized and played as soon as it arrives (~0.6 s) while the next three synthesize in parallel and are played back to back with natural pauses. Time-to-first-voice no longer depends on the length of the reply (a 70-second narration used to wait 5 s for the whole clip).
- **Persistent voice cache (IndexedDB, LRU 400)**: every sentence is paid for once. Rep counts 1–20, breathing cues, routine steps and AI-written reminder lines play instantly from the device on the second run — the v5.3 in-memory cache re-billed all of them on every app start.
- **Prefetch**: the AI-written reminder lines (`lines-batch`) are synthesized into the cache in the background, the next script section is synthesized while the current one plays (no gap between sections), breathing cues pre-warm when the page opens.
- Live Gemini Voice no longer waits 6 s for a relay socket on GitHub Pages / APK.

### Captions, pace, interrupt
- **Live captions**: the reply highlights each word exactly as the coach says it (word-level speech marks; evenly timed for engines without marks).
- **Speaking pace** 80–120 % at playback (pitch preserved) — works with every voice engine.
- **Interrupt by voice** (experimental, off by default, button on the Voice Coach screen): while a reply plays, start speaking and the coach stops and takes your turn — the recognizer rejects Core's own voice coming back through the speaker (subset-of-reply test).

### Fixed
- **Interrupting a spoken reply left Voice Talk stuck forever**: the playback promise awaited `onended`, which never fires on `pause()`, so the agent stayed "busy" and the microphone never re-armed. Playback promises now settle on stop.
- The device voice leaked its "app is playing" lock when stopped while waiting for the voice list → the mic could stay closed for the rest of the session.
- "Hybrid" mode now means what its label says: device voice for instant cues, AI voice for coaching.
- A voice profile no longer counts as "a key of your own" when the built-in Gemini profile is added on first launch.
- `presetApplied` was dropped on load, so the preset check ran on every launch.
- Voice-only profiles prove themselves in **AI Providers → Test** by speaking, not by chatting.

### Also
- `services/voices.ts` (catalog + provider mapping), `utils/voiceText.ts` (sentence units, word timing, echo test), `utils/ttsCache.ts` (IndexedDB LRU).
- Tests: 231 (was 212) — catalog mapping, pipelining units, caption timing, barge-in echo rejection, router ordering of the voice keys, and the Speechify transport against a stubbed endpoint (request shape, voice mapping, 429 retry, error codes).

## v5.3.0 — Voice Talk goes bulletproof, progress photos, quit pledges, install timer, 146 quotes

### Voice Talk — the echo bug is dead
- **The microphone never listens to its own voice again.** Every sound the app plays (coach voice, rep counts, script narration) is now tracked centrally; Voice Talk only opens the mic after our audio fully ended plus a settle gap, and any transcript that repeats the coach's last line inside the echo window is rejected and re-listened instead of being sent as if you spoke.
- Recordings need **real speech** (shorter bursts are treated as noise), and after three empty/echo turns Voice Talk stops with a clear message instead of silently dying.
- **Tap-to-talk**: a one-question button — one exchange, no auto re-arm, immune to echo. The always-safe fallback.

### Photos (the new centrepiece)
- **Body Progress**: a dedicated proof category with a first-vs-latest side-by-side mirror and one big "Take today's progress photo" button — the transformation feature every fitness app charges for.
- **Lightbox gallery**: tap any proof photo for a full-screen view with previous / next.
- **Proof streak**: consecutive days with at least one photo, plus a "no photo today yet" push.
- Camera **shutter sound** on capture; photos keep living in the on-device vault.

### Quit (I-Am-Sober / Quitzilla feature set)
- **Daily pledge**: one tap renews the day's commitment per quit clock; the coach reads your own oath back to you.
- **Milestone celebrations**: 1 / 3 / 7 / 14 / 30 / 60 / 90 / 180 / 365 days now trigger a fanfare + banner (they were computed but never celebrated before).
- The install timer also runs per challenge and per quit clock — every long run is visible in days, hours, minutes.

### Motivation & quotes
- **146 quotes** across 9 themes (was 19) — Marcus Aurelius, Seneca, Epictetus, Confucius, Rumi, Lao Tzu, Bruce Lee, Goggins, Jocko, Lombardi, Mandela, Churchill, and more.
- **"Building with Core for 20 days 2 h 25 m"** — a live since-install counter on Home and in Settings, backfilled from your earliest recorded day for existing users.

### AI agent
- `make_todo_list` — "add buy eggs, wash the car, read 10 pages" creates every task in one call.
- `build_routine` — "my mornings: cold shower 5 minutes, journal 10" builds the routine.
- `motivate_me` — a quote picked for the moment, applied to what you are doing.
- The coach is now **weather-aware** too: hot day → water and early training; rain → indoor plans; cold → warm-up emphasis.

### Meals
- "Calories left today" and "Protein left today" cards plus a **meal streak**, with a photo nudge on every meal.

### Also
- LiveStatsStrip and Settings show the since-install timer; the quit page pledge and milestone UI; SFX: shutter, swipe in the lightbox.
- Tests: 212 (was 203) — time-since calendar math (month-end borrow, DST-safe), echo rejection, earliest-evidence backfill.

## v5.2.0 — the coach finally speaks: real Gemini TTS, time-aware AI, gym overhaul, SFX everywhere

### The voice pipeline, rebuilt on the real API
- **Text-to-speech now uses the documented Gemini TTS API** (`generateContent` with `responseModalities: ['AUDIO']` + a prebuilt voice — Charon / Fenrir / Puck are genuine Gemini voice names). The previous release fixed the model *ids* but still called an API shape that never worked, so the coach stayed silent. The raw PCM the API returns is now wrapped in a WAV header and played; the lighter TTS model is the automatic fallback.
- **Speech-to-text** uses `generateContent` with inline audio — this is the engine behind Voice Talk's fallback, so dictation now actually transcribes.
- **Chat** also moved to `generateContent` (the Interactions shape is gone from the app path); the optional hosted server's voice endpoints were converted too.
- Live Gemini Voice keeps its correct `live.connect` shape with `responseModalities: ['AUDIO']`.

### Time-aware AI (no more "go exercise" at midnight)
- The agent prompt now carries the sleep window and the actual clock with a hard rule: never suggest workouts, tasks or "do it now" actions during sleep hours — late-night requests get "sleep now, tomorrow after wake-up".
- The day planner receives the same rule AND a hard guard: any planned item inside the sleep window is dropped, whatever the model returned.
- The planner runs on the location clock.

### Gym
- **Bigger image window** (16:9) with the full figure visible in every exercise — the original two-frame animation, no more cropped heads/feet.
- **Rest countdown**: beeps at 3 · 2 · 1 and a "GO" fanfare when rest ends.
- Bigger, bolder rep buttons (±1, +5, +10).
- AI rep counting and live milestone motivation now actually speak (they were waiting on the TTS fix).

### Sound
- **Every sound is slightly re-pitched per play** so repeated effects never sound robotic.
- **Per-page navigation accents**: Home, training, mind, data and body pages each sound different.
- **Panic Reset has its own urgent descending alarm.**
- New effects on: meals, medicines taken, journal saved, focus session completed, goal milestones, routine steps, morning contract, night audit, challenge check-ins, book pages, water-goal reached, chart zoom, rest countdown.

### More AI providers
- **Mistral** (free experiment tier), **Cerebras** (extremely fast Llama, free tier) and **DeepSeek** join Gemini, Z.AI, BigModel, Groq, OpenRouter and custom endpoints.

## v5.1.0 — the AI actually works: real model ids, AI voice only, install fix, SFX everywhere

### Fixed — the big ones
- **Gemini AI never worked.** Since v1 the app called model ids that do not exist (`gemini-helium`, `gemini-3.5-transcribe`, `gemini-4-live`), so every chat, photo analysis, speech-to-text and live-voice request failed with "model not found" no matter which key you pasted. All ids are now the real ones from the installed SDK: `gemini-flash-latest` (chat + vision + transcription), `gemini-3.8-flash-tts` (voice, with `gemini-3.8-flash-lite-tts` as automatic fallback) and `gemini-live-2.5-flash-preview` (live voice). The hosted server uses the same constants.
- **Robotic device voice removed from the default path.** The coach voice is the Gemini voice everywhere (briefings, check-ins, gym cues, scripts). The phone's built-in voice is used only if you pick "Device voice" yourself, or switch on "Device voice as fallback" (Settings → Sound & voice). When the AI voice cannot speak you now get a clear message instead of a silent swap to a robotic voice.
- **Voice Talk switching itself off.** On Android's WebView the browser speech engine often exists but never starts; the app now detects that within 2.5 s and switches to recording + transcribing through your AI key (Gemini / Whisper). Hands-free: it stops when you pause speaking and re-opens after the coach answers. A live transcript shows what Core hears. 12 spoken languages.
- **Install blocked / "harmful app" warning.** The manifest no longer requests `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` and `USE_EXACT_ALARM` — the two permissions Google Play Protect flags on sideloaded apps, which made the installer hang on a warning screen. Battery optimisation now opens the system settings list (no special permission); alarms use the runtime exact-alarm permission as before. *(Android may still scan an unknown app on first install — that part is the OS, not the app.)*
- **Workout images cut off.** Exercise images are two-frame strips (start | peak); they were magnified to 206 % and cropped top and bottom. Frames are now sized by height and centred — the full figure is visible in every exercise.
- **Fake numbers on day one.** An empty day no longer earns 20 free points. The score only counts what you logged; untracked days show "—" and "Start your day" instead of "yesterday 20".
- **Meals**: "Quick fill" now has presets for every meal type (Lunch ×3, Dinner ×3, Snack ×3, Breakfast ×3) and meal times follow the location clock.

### New
- **Built-in Gemini key** so official builds work from the first launch. The key lives in the encrypted repository secret `CORE_PRESET_GEMINI_KEY` and is injected at build time (`VITE_PRESET_GEMINI_KEY`) — it is never committed. Add your own key in Settings → AI Providers for your own quota; the built-in one is used only when no other key is set.
- **AI rep counter** (gym): the coach voice counts "1, 2, 3…" as you tap, and generates motivation live at milestones (halfway, last three, all reps). No canned lines.
- **Proactive, time-aware coach**: when a reminder is missed, habits are still open late in the day, the afternoon went quiet, or the night audit is pending, the coach speaks first with a line generated at that moment (quiet hours respected, at most one nudge per 90 minutes, each kind once a day).
- **Sound effects everywhere** — synthesised live (no audio files): a soft tick on every tap, toggles, drawer open/close, success, complete, streak fanfare, level-up, reward, water, reps, PR, reminders, missed, bell, breath in/out, send/receive, plus a volume control (Settings → Sound & voice).
- **Three more motivational mixes**: Beast Mode (fast, heavy), Champion (bright major fanfare), Hustle (cardio pace) — alongside Epic Drive, Calm Mind, Deep Focus and Drift Off.
- **Chart zoom & pan**: pinch, scroll, drag, and + / − / reset buttons; a plain-language "How to read it" line under the chart.
- **Storage safety**: every save is mirrored to IndexedDB and restored if localStorage is wiped; when the localStorage quota is hit, rebuildable fields are dropped so your logs are never lost.
- **Breathing**: airflow specks stream in as you inhale and out as you exhale; breath sound effects.
- Tests: 203 (was 198).

## v5.0.0 — a fresh start, a clock that knows where you are, and nothing missed quietly

### Fresh start (the big one)
- **A first install is completely empty.** No demo habits, reminders, quit clocks, health boosters, training slots or alarms you never asked for. The first-day wizard and the new template libraries are how you add things — one tap each, never automatic.
- **Deleting finally sticks.** Earlier versions silently re-added the prebuilt reminders, quit clocks, boosters and wake alarm every time the app started if those lists were empty. They no longer do.
- **Upgrading from v1–v4?** Your data is untouched. If the old demo items are still there, Settings → Clock & location shows a one-tap **Remove prebuilt** that removes only the fixed demo items (anything you created yourself stays).
- Navigation is regrouped into **Every day** (Home, AI Voice Coach, Habits, Reminders, To-Do, Charts) plus foldable sections (Plan & grow, Body, Discipline, Tools).

### Clock from your location, not your phone
- **Time zone from GPS** — coordinates are resolved to an IANA zone on the device with `tz-lookup` (offline, no key, nothing sent). Every date key, every "is it bedtime?", every reminder time and every visible clock now follows your location. Falls back to the device zone when GPS is unavailable, and you can turn it off.
- **Network time correction** — one small request measures how far off the phone clock is and corrects it, so a phone set to the wrong time no longer fires reminders at the wrong moment. Cached; refreshed at most every 6 hours; optional.
- The zone and sync status are visible on Home, in the phone drawer and in Settings → **Clock & location** (with "Re-detect").
- Android: `@capacitor/geolocation` added so the WebView can read the device location.

### Daily · Weekly · Monthly — and what you missed
- Reminders have a **timeframe**: every day, every week (pick the weekdays), every month (pick the day) or once (pick a date). The in-app scheduler and the Android notifications both honour these rules (the in-app scheduler previously ignored weekday rules entirely).
- **Missed tracking**: a reminder that is not done a few minutes after its time is logged as missed (grace is configurable: 5–60 min). Outcomes are `done / missed / skipped`, with a "Missed" tab (today / this week / this month) where you can mark things done after the fact. Home shows a catch-up list.
- **Reminders can be edited** (there was no edit before), show when they were added, and show today's status (Done · Missed · In 20 min · Not today · Paused).
- **Habits can be daily, weekly or monthly** ("gym 3× a week", "read 10 pages a month"). Progress, streaks and missed periods respect the period. Habit cards show "2/3 this week · 3 days left" and how many periods were missed.
- Interval reminders ("water every hour") pause inside the sleep window.
- Custom alarms support weekday rules and count solved / missed mornings.
- Goals, routines, alarms, boosters and training slots now remember **when they created**; routines count how many times you completed every step.

### Core Index — a trading-style candlestick chart
- Home and Charts show your day as **candles**: open (where the day started), high / low (best and worst points), close (where it ended), with volume bars (how much you logged) and a 7-period moving average. Ranges 1M · 3M · 6M · 1Y · ALL, resolution Day · Week · Month, series Score · Focus · Water · Workout · Habits · Alerts. Crosshair with OHLC on hover / touch.
- Candles come from snapshots Core takes every 15 minutes while open (and when you leave); older days show their start-to-end move.

### Templates instead of prebuilt data
- **83 reminder templates** in 10 groups (Morning, Health, Focus & Work, Meals, Evening, Sleep, Weekly, Monthly, Money, Mind) with search, or "Add a full starter day" (12 daily anchors).
- **52 habit templates** (31 daily, 12 weekly, 9 monthly).

### AI coach
- New tools: reminders by frequency ("every Monday", "on the 1st of each month", "next Tuesday at 9"), weekly / monthly habits, change a habit's frequency, mark a reminder done by voice, and **review what was missed** today / this week / this month. The coach's live snapshot now includes missed items, adherence and periodic-habit progress, and it is told the clock is location-based.
- **Voice Talk works in more browsers**: live transcript while you speak, 12 spoken languages (English, বাংলা, हिन्दी, العربية, Español, Français, Deutsch, Português, Türkçe, Bahasa Indonesia, 日本語), and a fallback that records and transcribes through your AI key (Gemini audio or Whisper) where the browser has no speech engine.
- **TTS**: waits for the device voice list before the first sentence, so the coach voice is right from the first word on Android.

### Phone
- **Side drawer**: ☰ opens a slide-in menu with every page, the clock status, Install and Search. Swipe it left, tap the backdrop, press Back or Esc to hide; ☰ reopens it. The bottom dock is unchanged.
- **Desktop sidebar is collapsible** (icons only ↔ full labels) and each group folds; both are remembered.

### Fixes & internals
- Data schema v5 (`reminderLogs`, `scoreSamples`, `frequency`, `createdAt`, clock settings); all optional and defaulted on load, so older backups keep working.
- 198 unit tests (was 119): clock & DST, date helpers, recurrence, missed detection, habits by period, scheduler rules, candle aggregation, presets.

## v4.0.0 — rank, run mode, and a coach that warns before the slip

### Progress you can see
- **Rank & badges**: XP is recomputed from your own history every time (habits, perfect days, sets, focus, water, journal, audits, quit clocks, goals, proof photos — never bought, survives backup/restore). Levels start at 100 XP and grow steeper; ten rank titles from Drifter to Unbreakable. **22 badges** (streaks, Iron Week, Hundred Sets, Deep Worker, Hydration Hero, Bookworm, Clean Seven, Urge Breaker, Goal Machine, 90 Days In…). A new unlock is announced once and logged; the rank line joins every AI prompt.
- **Routine Run mode**: tap ▶ on a routine for a full-screen, one-step-at-a-time run — countdown per step (its own duration or the routine's average), pause, skip, done, and the coach voice calling each step and "time". The timer only runs while the overlay is open.
- **Insight cards (zero tokens)**: consistency trend month over month, best / worst weekday, sleep payoff, training → focus, water leak, gratitude → mood and the longest live streak — each only when the sample is big enough (≥ 5 tracked days, 3+ per side).
- **12-week habit heatmap**: GitHub-style strip of daily completion with perfect / tracked counts.

### Quit
- **Urge-risk forecast**: learns the hour and weekday your urges and slips cluster (≥ 3 logs). The Quit plan card shows the next risky window and a countdown.
- **Urge shield**: while the app is open the coach warns 15 minutes before the window opens (banner + spoken line, once per window) with "Open Panic Reset".
- **Shield reminder**: one tap arms an Alerts reminder 15 minutes before the window (weekday rule, works with the app closed).

### Data
- **Encrypted backups**: export a `.corelock` file (AES-GCM, PBKDF2-SHA-256 150 000 iterations, passphrase ≥ 6 characters, obvious phrases refused). Importing one opens a passphrase dialog — no recovery without the phrase, by design.
- **Storage on this phone**: records, music, proof photos, backup snapshots, pre-written AI lines and device usage, with two-tap delete for the heavy items.
- Loading a demo dataset now keeps your accent, onboarding and schema version.

### Journal
- **Prompt suggestions**: a rotated "need a prompt?" row for win / lesson / gratitude / free text — four pools of grounded questions, changing daily, no tokens.

### Look & feel
- **New phone dock**: five fixed slots — Home · Panic · (the open module) · Coach · All — instead of a scrolling rail; nothing is clipped on a 390 px screen.
- **Accent themes**: Teal (default), Ocean, Violet, Emerald recolour every accent surface and the Android theme colour (Settings → Appearance & Goals).
- Page-enter animation, **skeleton** page loader instead of a lone spinner, **typewriter** coach replies with a caret (skipped under reduced motion / Lite mode).
- **Bigger tap targets on touch screens** (32 px minimum height; icon-only buttons also 32 px wide) without changing desktop layouts.
- Discipline HQ tabs: a 3 + 2 grid on phones with every tab visible; Music scope chips wrap instead of running off-screen; Script sleep-timer chips stay in one row.
- **Fixes**: the AI Coach page opened scrolled past its header (the chat scrolled the whole page); music scope tabs overflowed; the Scripts "Stop playback after" row wrapped with an orphan.

### Android
- **Launcher shortcuts**: long-press Core → Today · Panic reset · AI coach (Android 7.1+), reusing the Quick Settings tile plumbing.

### Tests & tooling
- `tests/v4.test.ts` (18 tests: rank maths and badges, run mode, insights, urge-risk windows, encrypted backups, prompts, accents) — **119 tests** total.
- `scripts/flows-v4.mjs` (10 browser flows) and `scripts/audit-ui.mjs` (23 pages × phone/desktop × light/dark for overflow, clipped text, tap targets).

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
