<div align="center">

<img src="public/pwa-512x512.png" alt="Core" width="96" height="96" />

# Core v5

### The 24/7 AI discipline coach that lives on your phone.

**Fresh start on install · clock from your location · daily / weekly / monthly tracking that shows what you missed · Core Index candlestick chart · 83 reminder + 52 habit templates · voice in 12 languages · phone side drawer** — plus everything from v4: rank & badges · routine Run mode · zero-token insight cards · urge-risk forecast that warns before the slip · encrypted backups · first-day wizard · strictness levels · stakes & rewards · surprise audits · a coach that decides, remembers and plans · multi-provider AI · medicines · scoped music · habits · hard alarms · quit clocks · workouts · sleep — offline-first, no account, no ads, your data never leaves your device.**

[![Download APK](https://img.shields.io/badge/Android-Download%20APK-14B8A6?style=for-the-badge&logo=android&logoColor=white)](https://github.com/viral-vision-media/Core/releases/latest)
[![Latest release](https://img.shields.io/github/v/release/viral-vision-media/Core?style=flat-square&color=0F172A)](https://github.com/viral-vision-media/Core/releases/latest)
[![Build status](https://img.shields.io/github/actions/workflow/status/viral-vision-media/Core/build-android-apk.yml?style=square&label=APK%20build)](https://github.com/viral-vision-media/Core/actions/workflow/build-android-apk.yml)
[![Web app](https://img.shields.io/badge/Web-Open%20PWA-0B0F14?style=flat-square&logo=googlechrome&logoColor=white)](https://viral-vision-media.github.io/Core/)
[![License: MIT](https://img.shields.io/badge/License-MIT-0F172A?style=flat-square)](LICENSE)

</div>

---

## 📲 Install Core

### Android APK (recommended)
1. Open the **[latest release](https://github.com/viral-vision-media/Core/releases/latest)**.
2. Download **`Core-vX.Y.Z.apk`**.
3. Open the file and tap **Install** (allow *Install from this source*).
4. Open Core. The **first-day wizard** sets you up in about two minutes (name, sleep, goals, an optional starter pack, how hard it should push, an AI key), then asks for the permissions the 24/7 coach needs — notifications, exact alarms and "ignore battery optimisation". Android 7.0+.

**v5 starts completely empty** — no demo habits, reminders or quit clocks. Add what you want from the template libraries (Reminders → Templates, Habits → Templates) or by talking to the coach.
5. Optional: edit the Quick Settings shade and drag in **Core check-in** and **Core panic reset** — one tap opens the check-in card or the 90-second panic reset.
6. Long-press the Core icon for **launcher shortcuts**: Today · Panic reset · AI coach.

Every release is signed with the same release key, so a new version **installs as an update over the old one** — history, photos, music and settings stay intact. A `.sha256` file ships with each APK. Upgrading from v3 / v4 keeps everything; if the old demo items are still in your list, Settings → Clock & location → **Remove prebuilt** clears just those.

### Install as a web app (PWA)
Open **[viral-vision-media.github.io/Core](https://viral-vision-media.github.io/Core/)** in Chrome → **Add to Home screen**.

### Connect the AI (1 minute, free)
**Official builds work out of the box**: the deep coach voice (two built-in Speechify keys) and up to three built-in Gemini keys are injected at build time from encrypted repository secrets (`CORE_PRESET_GEMINI_KEY`, `CORE_PRESET_GEMINI_KEY_2`, `CORE_PRESET_GEMINI_KEY_3`; every key that exists is used in turn). Add your own keys for your own quota in Settings → AI Providers.

Open **Settings → AI Providers** and add **one or more free keys**. Core uses the best provider for each job and **auto-rotates to the next one when a quota runs out**, so the coach keeps working:

| Preset | Free tier gives you | Where |
|---|---|---|
| **Speechify (voice)** | The deep male coach voice — 250k–500k characters a month, renewed monthly. Add a second account's key for a second pool | [platform.speechify.ai](https://platform.speechify.ai) |
| **Google Gemini** | Chat + vision + backup neural TTS voice + live audio | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| **Z.AI · GLM** | Free chat (OpenAI-compatible) | [z.ai](https://z.ai/manage-apikey/apikey-list) |
| **GLM · BigModel** | Free chat + **free vision model** | [open.bigmodel.cn](https://open.bigmodel.cn/usercenter/apikeys) |
| **Groq** | Fast chat + PlayAI TTS voice + Whisper speech-to-text | [console.groq.com/keys](https://console.groq.com/keys) |
| **Mistral** | Free experiment tier chat | [console.mistral.ai/api-keys](https://console.mistral.ai/api-keys) |
| **Cerebras** | Extremely fast chat (free tier) | [cloud.cerebras.ai](https://cloud.cerebras.ai) |
| **DeepSeek** | Cheap, strong chat | [platform.deepseek.com](https://platform.deepseek.com/api_keys) |
| **OpenRouter** | Hundreds of `:free` models with one key | [openrouter.ai/keys](https://openrouter.ai/keys) |
| **Custom** | Any OpenAI-compatible endpoint (base URL + model) | your provider |

Base URL, model ids, TTS voice and STT model are all editable. Keys stay on the device and are **never included in backups**. The coach voice itself is picked in **Settings → Sound & voice** (nine measured deep male voices with a free preview, speaking pace, live captions).

---

## Why Core exists

The brain wants comfort. Most self-improvement apps are trackers — they record what you did and hope you do better tomorrow. **Core is a discipline system** that puts a structure in front of every moment where willpower fails, and an AI coach that *acts* instead of just talking.

| The moment | What Core does |
|---|---|
| You reach for the phone at 6 a.m. | Hard alarm lock (math / *I AM AWAKE*), loudness overdrive, your own song, a spoken wake-up briefing — and it still rings while the phone is off. |
| You are still in bed scrolling | Bed-Loop Breaker: 60-second escape mission, daytime "you're in bed" voice alerts, streaks. |
| "What should I do now?" | **Time-aware coach engine** (zero tokens) + **Coach radar** on Home + **AI Autopilot** decision. A "What's next" timeline knows the next reminder, dose, training slot and bedtime. |
| The day drifts | The coach **asks "What are you doing right now?"** on an interval, logs the answer to a **time ledger**, classifies it good / neutral / off track and nudges you back. |
| You forget your medicine | **Medicine schedule** with dose, times per day, **before / after / with food** and per-weekday rules, strict reminders, stock and adherence — plus an in-depth **AI schedule analysis**. |
| An urge hits | 90-second Panic Reset, urge-surfing, your *why*, **urge protocol**, daily commitment, relapse recovery plan, quit milestones and risk-hour heatmap. |
| You want motivation while training | **Workout music** from your own tracks (scoped to the workout studio) or the procedural *Epic Drive* mix, started automatically with your first set; AI voice trainer counting reps. |
| You can't sleep | **AI Scripts** — the coach writes a bedtime wind-down or body-scan and reads it aloud; sleep timer; wind-down nudges an hour before bed. |
| The day ends | Morning Contract (3 must-wins) and 9:30 PM Night Audit with a 0–100 score. |

Underneath it all is a **Discipline Score (0–100)** computed daily from habits, hygiene, water, sleep, training, focus, reading, no-spend and quit streaks.

---

## 🆕 What v10.1 adds — the real human avatar

**A real human body ships with the app.** The *My Avatar* page now loads an actual MakeHuman male body — skin texture, eyes, hair, brows, briefs, a full skeleton — and every discipline effect is a real modeling morph: training builds the actual chest/arm/leg shapes, a calorie surplus fills the actual belly and waist, sleepless nights bag the actual eyes. The model is generated in the repo (`scripts/avatar/`) from CC0 MakeHuman geometry, embeds as ~6.4 MB of WebP textures, and works offline; a smooth clay figure remains as the fallback if the file is ever missing.

## 🆕 What v10.0 adds — the 3D avatar, the mic on every page, AI that always answers, real time

**The 3D avatar** — *My Avatar* is a mirror of your discipline. Do the work and the body grows where you train it (push-ups build the chest and arms, squats build the legs); skip it and the belly, the slouch and the tired face come back. Sleep, water, screen time and mood show on the face the same day; the avatar blinks, breathes, lip-syncs the coach and nods when an achievement unlocks. *Match my body* reads a full-body photo into a starting shape (or set it by hand), hair, brows, skin and eyes are yours to choose, and every effect is explained under *Why you look like this*. Drop the model at `public/avatar/SelfDev_Avatar_Male_v1.glb` (see `docs/AVATAR.md`); until then a clay figure follows the same state.

**The mic on every page** — the voice bubble talks back from any page: the Android app uses Gemini's speech recognizer directly, browsers use the best engine that works there, and a missing permission, offline moment or missing key is written in the bubble instead of silent listening.

**AI that always answers** — a request waits for a free key (up to 70 s) instead of failing; when no key can answer right now the chat, scripts, plans, reviews and the goal breakdown answer from Core's own rules on your phone, with a calm note, and the AI takes over again on the next request. Background features get their own share of the daily quota so they never starve your chats.

**Real time, not the phone's time** — the clock is read from the internet (two sources must agree, any size of error is corrected), the time zone comes from GPS or the network, and the header says exactly how far off the phone clock is. Native alarms and notifications are converted to the phone's clock so they ring at the right real time even when the device is wrong.

## 🆕 What v9.0 adds — a coach that acts on its own, a Reading Studio, weather-aware advice

- **AI that keeps working.** Several built-in Gemini keys are used in turn (repository secrets `CORE_PRESET_GEMINI_KEY`, `CORE_PRESET_GEMINI_KEY_2`, `CORE_PRESET_GEMINI_KEY_3`). A per-minute rate limit pauses a key for about a minute instead of ten; the coach retries on its own; the real key state is shown on Home, the coach page, Reminders and Settings (*AI ready · rate limit, retry in 40s · key resting 12 min*) with **Try all keys again now**. Background features share a daily budget so they never eat the key your chats need.
- **Coach autopilot.** Without being asked the coach checks your water gaps, the rain, your reading goal, short sleep, overdue tasks and streaks at risk. It schedules the missing reminders into your free gaps, speaks up in its own words, logs every action on Home (undoable) and caps itself at a few things a day. Toggle: Settings → *Coach intelligence*.
- **Reminders with a fresh line.** Hydration, breathing and coaching reminders get a sentence written at the moment they fire — time, weather, your progress — instead of repeating yesterday's. The Reminders page shows what the coach scheduled today and has **Check now**.
- **Reading Studio.** Add a paper book, photograph its pages and the coach transcribes and explains each one; import an e-book (TXT, EPUB, HTML, MD) and read it in the app with adjustable text; the reading timer turns minutes into logged pages; every chapter gets an in-depth guide written from its own text (summary, key ideas, how to apply it, questions); ask the book anything and get answers grounded in your pages. The coach can read your pages and launch all of this by voice.
- **Weather that answers questions.** The hourly forecast powers *rain at 2 PM*, *full sun 10 AM–12*, and the **shower advisor** on Home and Skincare: warm, hot or cold water today, and the best time to shower before the rain — aware of winter, summer and rainy days.
- **Drink timeline.** Every drink keeps its time. The coach learns when you usually drink, shows the dry gaps, and schedules water into your next usual window. Back-fill a drink at the time you had it.
- **Journey calendar.** A month at a glance, every day coloured by how full it was and dotted by what happened (training, photos, journal, review, reading, water, focus). Tap a day to see exactly what was done. **Smart gym today** shows the session, sets, volume and gym photos.
- **Gym achievements.** 28 badges across strength, volume, consistency, pushing past your limits (personal records, days 20% over your best), body and mind. New badges are announced once.
- **Life Command Center.** Six life areas scored from today's logs, the one lever to pull first, and *Ask the strategist*.
- **One navigation.** Sidebar, dock and pages hub share one map grouped Today / Build / Body / Mind & Tools / Review / System, with live badges. Home's *Start Workout Coach* and *Start 2m Breath* really start the session; *Talk to AI Coach* starts the voice coach.
- **Scripts anywhere.** A script plays from the library, from the voice bubble on any page, or on a repeat interval (15–120 minutes) while the app is open; a now-playing bar follows you.
- **The clock.** Native notifications and alarms are planned from the network-synced location clock and re-checked every 30 minutes, so a drifting phone clock never moves an alarm.

## 🆕 What v8.0 adds — the routine clock, a smart schedule, the voice bubble, an alarm that cannot be missed

- **The routine clock.** Every routine step gets a real clock time from your wake-up: a 6:00 AM wake-up turns "Make Bed 2m · Brush Teeth 3m" into **Make Bed 6:05–6:07 AM · Brush Teeth 6:07–6:10 AM**. At each step's time Core opens a check-in and the coach tells you to start it. A picture for every step, a live now marker, in-place editing. The coach can set it by voice ("anchor my morning routine to bedtime").
- **The smart schedule.** One timeline for the whole day — wake alarm, routine steps, events, reminders, medicines, training. Anything with a time is an event with a place. Say **"I'm going outside from 2 to 6"** and the coach moves what needs home to a free time, keeps what can be done anywhere and flags a fixed meeting. **Plan my day** fits open tasks into the gaps.
- **The voice bubble.** A small draggable orb on every page: tap to talk to the coach, tap to stop. On Android, allow *Display over other apps* and the orb stays on screen over YouTube and any other app — tap it and Core opens straight into a conversation.
- **An alarm that cannot be missed.** Rings on the alarm stream at full volume whatever the phone's volume is, bypasses Do Not Disturb, wakes the screen and opens Core over the lock screen, re-rings every 5 minutes if ignored, is restored after a reboot and advances itself to the next day. Settings → *Never miss the alarm* → **Ring test**.
- **Skincare & hygiene.** A real AM / PM regimen with pictures, how-tos, clock times, a streak and photo proofs. Brush, face wash and the shampoo planner now live here (Meals is meals only).
- **Counters that explain themselves** (+N today, goal ring, best, 14-day strip), a **growth dashboard** (30-day trend, 12-week heatmap, records, streaks, goals), **meal photos**, and a coach that knows the battery and announces charger events.

## 🆕 What v7.0 adds — one voice at a time, a coach that knows the clock

- **One voice at a time.** Every spoken line goes through one controller: a reply takes over, reminders wait their turn and are spoken one after another, short cues play only when the voice is free. During a Live Call nothing is played over the model. Interrupting Live Call now really stops the old turn.
- **A coach that knows the clock.** Each reply is built on a live time block (part of day, sleep window, time to bedtime) and a reminders-today list with live status, so it never reminds about what is done, acts on what is missed or due, and creates reminders itself when you ask.
- **Smart reminders.** Reminders that fire together are announced as one sentence, non-strict reminders stay silent during focus, and a missed reminder comes back once as a catch-up reminder.
- **Music for every session.** Gym, Cardio and Yoga sections that only show their own stations and tracks; Cardio Run, Slow Flow and Motivation stations; a Victory theme for a completed challenge and a Reset theme for a failed one; the coach can search, play, skip and stop music in plain words.
- **Photo proofs.** Log making the bed, face wash, teeth or a clean room without a photo and the coach asks for it while the camera opens.
- **Phone.** Pinch and double-tap zoom are locked, and the wake-up alarm opens Core over the lock screen at alarm time.

## What v6.1 adds — full control: read, create and edit everything

| | |
|---|---|
| **Read everything** | 16 `list_*` tools (counters, goals, medicines, challenges, stakes, rewards, books, scripts, alarms, meals, journal, quit clocks, shopping, music, memory, routines) + `get_stats` (week/month averages), `get_streaks` (every live streak), `search_app` (one query, every collection). |
| **Create and edit everything** | goals + milestones, books, quit clocks (with the why and the money saved), custom alarms, scripts, routines and steps, the evening **day review by voice**, the **day plan in one sentence**, habit felt-ratings, workout sets, counters, boosters, challenge removal, shopping clear, theme, your name, music volume, stop the focus timer, share the progress card, **open the camera** for a proof photo. |
| **Safety with this much power** | every removal still waits for a tap-to-confirm (clearing the shopping list always asks), every data change has an **undo**, and the coach tells you what's missing instead of inventing it (not found / which one did you mean / what number?). |
| **145 tools** | every one verified to have a real executor handler by a test; the Live and chat prompts now demand the tool be *used*, not described. |

Full details in [CHANGELOG.md](https://github.com/viral-vision-media/Core/blob/main/CHANGELOG.md).

## 🆕 What v6 adds — voice that follows you, a Live coach that controls Core

| | |
|---|---|
| **Voice stays on when you change pages** | the Live session, Voice Talk, microphone and playback live at the app root. A **floating mini voice bar** follows you on every other page (status, mic level, live subtitle, pause mic, interrupt, switch mode, undo, stop). The Gym's "Live Mic" joins the same session instead of fighting it. |
| **Reconnects and resumes** | exponential-backoff reconnect when the socket or mic drops (visible "Reconnecting" state), audio resumes on tab return, and **Pause Mic** keeps the session open while you browse. Reminders ride the live session instead of talking over it. |
| **The Live coach can act** | every Core tool is available in Live voice. It adds, updates, lists, navigates and undoes — and confirms **what really happened** (never "Done!" when a tool found nothing or matched two items). Bulk removals wait for a tap-to-confirm. |
| **New tools** | `update_task` · `update_habit` · `update_reminder` · `update_journal` · `edit_meal` · `update_goal` · `get_today_summary` · `list_tasks` · `list_habits` · `list_reminders` · `navigate_to` · `open_modal` · `undo_last_action`. |
| **It knows what you're looking at** | switching pages sends a silent screen cue, so "mark this one done" resolves against the page you're on. A live **action log** with Undo shows every change. |
| **Truthful text chat too** | `/api/agent` no longer fakes tool success; the app runs the tools and the model phrases the real outcome. Every result shows under the reply (✓ / ⚠ with "which one?"). |
| **Server and models** | `/ws/live` ready-after-connect, heartbeat, tool round-trip; `withRetry`; expanded `/api/health`; the 11 missing endpoints; current Gemini model ids with auto-migration; TTS metadata and safe WAV/MP3 detection; microphone/camera frame permissions. |

Full details in [CHANGELOG.md](https://github.com/viral-vision-media/Core/blob/main/CHANGELOG.md).

## 🆕 What v5.6 adds — the voice pool, a coach that talks at the right moments, the Journey page

| | |
|---|---|
| **The voice pool is measured** | every reply counts what each voice key billed this month (Speechify Free: 500,000 characters a month per key; two built-in keys). The coach **starts from the key with more left**, an exhausted key rests for hours, and Settings shows the meter. |
| **The coach speaks at the right moments** | a challenge day held, the evening review, streak milestones (3, 7, 14, 21, 30, 50, 66, 100, 365 days), and the **comeback** after a missed day — never on top of a reply. |
| **Journey page** | day by day: every photo with its note and AI description, the review, what each habit felt like, the challenge days held, the journal. **Tap a day to hear it.** The coach also remembers your last days, so ask "what did I do yesterday". |
| **Smaller** | Capture from the search palette (Ctrl K), Escape closes the sheets, a phone fix for the top bar and the Settings clock card. |

Full details in [CHANGELOG.md](https://github.com/viral-vision-media/Core/blob/main/CHANGELOG.md).

## 🆕 What v5.5 adds — challenges with a clock, Capture, if-then plans, real-time voice

| | |
|---|---|
| **Challenges start today, with a live clock** | a **Challenge Hub**: up to 3 challenges at once, 15 templates in 6 categories (7-day resets to a strict 75-day run), a custom builder, and a timer that starts the moment you do. **Strict** (one unbroken run) or **flexible** (3 free days, planned rest days). Milestones, photo of the day, restart, history. |
| **A photo for everything** | one **Capture** sheet for 14 kinds of photos — memory, challenge day, habit, meal, workout, journal, meditation… Each keeps the time, your note, its link, and an AI description. Per-habit **felt rating + note + photo**. |
| **Habits that stick** | **After … I will … If … then …** plans on every habit (if-then plans: d = 0.65 across 94 tests), **forgiving consistency %** instead of all-or-nothing streaks, and **identity votes** — every tick is a vote for who you are becoming. |
| **Evening review** | rate the day, name the one win, pick the photo of the day — ten honest seconds that the coach remembers. |
| **Real-time voice** | the coach **speaks while it is still writing** — first sentence in under a second, live caption in the bubble, interrupt any time. |
| **Sound** | 10 synthesized **soundscapes** (fireplace, forest, café, summer night, deep-work pulse…) and 11 new SFX. |
| **Desktop dashboard** | an insights **bento grid** on Home: heatmap, challenge, journey, identity, review, focus. |

Why these choices: [docs/MARKET-GAP-ANALYSIS.md](https://github.com/viral-vision-media/Core/blob/main/docs/MARKET-GAP-ANALYSIS.md). Full details in [CHANGELOG.md](https://github.com/viral-vision-media/Core/blob/main/CHANGELOG.md).

## 🆕 What v5.4 adds — the voice engine

| | |
|---|---|
| **A real coach voice** | nine **measured deep male voices** on Speechify neural TTS — every male voice of the catalog was ranked by synthesizing a real coach line and measuring pitch and warmth. Default **Rob** (86 Hz, American), *Benjamin* (British), *Oliver* (70 Hz, the deepest), *Ken, Phil, Jesse, Mark, Arun, George*. Two built-in voice keys (two free accounts, renewed monthly) with **Gemini TTS as the automatic backup** — the voice never goes silent on a quota. |
| **Replies speak in ~0.6 s** | **sentence pipelining**: the first sentence plays while the rest synthesizes; a **persistent cache** (IndexedDB) means every sentence, rep count and reminder line is paid for once and plays instantly afterwards; AI-written reminder lines and the next script section are pre-synthesized. |
| **Live captions · pace · interrupt** | the reply highlights each word as the coach says it; speaking pace 80–120 %; **interrupt a reply by starting to speak** (experimental, off by default). |
| **Fixed** | interrupting a spoken reply left **Voice Talk stuck forever**; the device voice leaked its playback lock; "Hybrid" mode now uses device cues; Live Gemini Voice skips the 6 s relay wait on GitHub Pages. |

Full details in [CHANGELOG.md](https://github.com/viral-vision-media/Core/blob/main/CHANGELOG.md).

## 🆕 What v5.3 adds

| | |
|---|---|
| **Voice Talk** | never listens to its own echo again (central audio tracking + echo rejection); needs real speech; stops cleanly with a reason after 3 empty turns; **Tap-to-talk** one-shot mode. |
| **Photos** | **Body Progress** first-vs-latest comparison, lightbox gallery with prev/next, proof streak, shutter sound. |
| **Quit** | daily **pledge** ritual, milestone fanfares (1 → 365 days), per-clock timers. |
| **Timers** | live **since-install** counter ("20 days 2 h 25 m"), backfilled for existing users; also on challenges. |
| **Quotes** | 146 across 9 themes. |
| **Agent** | `make_todo_list`, `build_routine`, `motivate_me`; weather-aware coaching. |
| **Meals** | calories / protein left today, meal streak, photo nudge. |

## 🆕 What v5.1 fixes and adds

| | |
|---|---|
| **AI now works** | the Gemini model ids the app shipped with since v1 did not exist — chat, vision, speech-to-text and live voice all failed. Real ids now, plus a **built-in key in official builds** (injected from an encrypted secret at build time) so it works from the first launch. |
| **AI voice only** | the robotic device voice is gone from the default path; the coach speaks with the neural AI voice (Speechify, Gemini as backup), and tells you when it cannot. |
| **Voice Talk stays on** | falls back to recording + AI transcription when the browser engine will not start; live transcript; 12 languages. |
| **Install** | removed the two permissions that made Android block the sideloaded install with a "harmful app" warning. |
| **Gym** | full-figure exercise images; **AI rep counter** that counts aloud and motivates live. |
| **Honest day one** | no score for days you did not log. |
| **More** | proactive time-aware coach, sound effects everywhere, 3 more workout mixes, chart zoom & pan, storage mirror, breathing airflow. |

## 🆕 What v5 adds

| Area | New in v5 |
|---|---|
| **Fresh start** | First install is empty (no prebuilt habits, reminders, quit clocks, boosters, training slots or alarms) · deleting sticks (earlier versions re-added them) · one-tap **Remove prebuilt** for upgraders |
| **Clock** | Time zone from your **location** (GPS → IANA zone, offline) · **network time correction** for a wrong phone clock · zone + sync shown on Home, in the drawer and in Settings |
| **Timeframes** | Reminders repeat **daily / weekly / monthly / once**; habits **daily / weekly / monthly** ("3× a week") — honoured by the in-app scheduler *and* Android notifications |
| **Missed tracking** | Un-done reminders are logged as missed after a grace period · outcomes done / missed / skipped · **Missed** tab (today / week / month) with "I did it" · Home catch-up list · adherence stats per week and month |
| **Core Index chart** | Trading-style **candlestick chart** (open / high / low / close + volume + moving average) of your score, focus, water, workout, habits or alert adherence — 1M to ALL, day / week / month, crosshair |
| **Templates** | **83 reminders** in 10 groups (search, one tap, or a full starter day) · **52 habits** (daily, weekly, monthly) |
| **Reminders** | Edit reminders (new), creation date, today's status per card, interval reminders pause during sleep |
| **AI** | Reminders by frequency, weekly / monthly habits, mark done by voice, "what did I miss?" · **Voice Talk** with live transcript, **12 languages** and provider transcription fallback · TTS waits for the device voice list |
| **Phone** | **Slide-in side drawer** (☰ open, swipe / backdrop / Back to hide) · collapsible desktop sidebar with foldable groups |
| **Dates** | Goals, routines, alarms, boosters and training slots remember when they were created; routines count completions |

## What v4 adds

| Area | New in v4 |
|---|---|
| **Progress you can see** | **Rank & badges** — XP and levels recomputed from your own logs, 22 badges from Seven Straight to Unbreakable, unlock announcements, rank line in every AI prompt |
| **Routines** | **Run mode** — one step at a time, per-step countdown, pause / skip / done, coach voice calling each step |
| **Insights** | **Zero-token insight cards** (trend, best / worst weekday, sleep payoff, training → focus, water, gratitude → mood, live streak) · **12-week habit heatmap** |
| **Quit** | **Urge-risk forecast** (next risky hour / weekday) · **Urge shield** banner + spoken warning 15 min before · one-tap **shield reminder** |
| **Data** | **Encrypted backups** (`.corelock`, AES-GCM + PBKDF2) · **Storage on this phone** with two-tap cleanup |
| **Journal** | **Prompt suggestions** rotated daily (win / lesson / gratitude / free text) |
| **Look & feel** | **New 5-slot phone dock** · **accent themes** (teal / ocean / violet / emerald) · page transitions · skeleton loader · typewriter coach replies · 32 px tap targets on touch screens · all tabs visible on phones |
| **Android** | **Launcher shortcuts** (long-press Core) |

Full details in [CHANGELOG.md](CHANGELOG.md); what is queued next in [docs/ROADMAP.md](docs/ROADMAP.md).

## What v3 added

| Area | Added in v3 |
|---|---|
| **Day one** | First-day wizard · starter packs (Morning Ritual, Student, Athlete, Quit Phone, Early Bird) |
| **How hard it pushes** | **Strictness levels** Relaxed → Extreme: dismiss friction, snooze rules, check-in cadence, coach tone, alarm boost, surprise-audit count |
| **Skin in the game** | **Commitment stakes** + penalty ledger · **rewards** unlocked by streaks / clean days / score · **surprise photo audits** · **Digital Sunset** |
| **A coach that decides** | **Coach initiative** (speak / ask / remind / stay quiet) · **agent memory** ("what the coach knows") · **day planner** · **weekly deep review** · **AI 7-day workout plan** · goal breakdown · **photo in chat** · personal nudge lines · **Continuous Voice Talk** |
| **Body** | **Sleep debt** (14 days) · naps 20 / 90 min · **fasting window** · protein by body weight · refill → **shopping list** · focus-hours insight |
| **Insights & system** | **24-hour time-use strip** · **command palette** (Ctrl-K) · **share card PNG** · **PIN lock** · **backup snapshots + CSV + printable monthly report** · haptics · **Android Quick Settings tiles** |

---

## 🧭 Everything inside Core v4

### 🏠 Home — the cockpit
- Live clock, discipline ring, body pulse, weather-aware coaching.
- **What's next** timeline, **Coach radar** (what the coach sees right now), **Time ledger**, **Medicines today**.
- AI Autopilot, world headlines (Gemini), 7-day momentum strip with **Bengali weekday names (রবি সোম মঙ্গল…)**, quick capture, mood & energy.

### 🤖 AI Voice Coach — the agent
- **55+ tools**: log water / meals / workouts / sleep / care / steps / pages / focus, habits, counters, tasks, routines, goals, **reminders with an AI-written line and weekday rules**, **bedtime & wake alarm**, **medicines**, **music**, **scripts**, **activity check-ins**, measurements, place mode, per-app limits, **quit plans**, nudge cadence — and `speak_text` to say something out loud right now.
- One model call per turn: the model writes the spoken reply and a `<<ACTIONS>>` block together — **half the tokens** of a classic function-call round trip.
- **Multi-provider routing**: each profile declares what it can do (chat / vision / TTS / STT). Rotation on 429, 401/403, 5xx, network and CORS errors with smart cooldowns (10 min / 60 min / 2 min). Per-profile daily caps and a **global daily token budget** with **Smart token use** (compact prompts, short history, output caps).
- **Voice Talk** — continuous dictation → agent → spoken reply with a live transcript, works with **any** provider; in browsers without a speech engine it records and transcribes through your AI key; 12 spoken languages; **Live Gemini Voice** with barge-in when a Gemini key is set.
- **v5 tools**: reminders by frequency (daily / weekly / monthly / once), weekly & monthly habits, change a habit's frequency, mark a reminder done, review what was missed today / this week / this month.
- Knows the live snapshot: today vs yesterday, 7-day trends, medicines due, quit clocks, bed status, screen time, place mode, weather.

### 💊 Medicines
- Name, dose, times per day, **before / after / with food + offset**, weekday rules, start/end dates, stock with low-stock warning, notes & purpose.
- Strict reminders per dose (also as system notifications), taken / skipped / undo, 7-day adherence, per-medicine streak.
- **AI analysis**: what each medicine is for, why the food timing matters, common interactions and duplication, adherence patterns, what to ask the doctor. General education only — never medical advice.

### 🎵 Music
- Upload your own tracks (25 MB each) and **give each one a section** — workout music only shows in the workout studio, meditation music only in meditation, focus, sleep or *Anywhere*.
- **Procedural mixes** generated live with Web Audio: Epic Drive, Calm Mind, Deep Focus, Drift Off — 0 MB, no key.
- Starts automatically with a set or a breathing session (toggle), **ducked while the coach speaks**, global mini player, agent `play_music` / `stop_music`.

### 📜 AI Scripts
- Ask the coach to write a **motivation, morning, night, bedtime, workout, meditation or habit script**; it is read section by section by the coach voice with progress and a sleep timer. Write your own too. The chat can save any text as a script and play it back.

### 🛡️ Discipline HQ · Quit & Bed Escape
- **Rank & badges**: level ring, XP sources and 22 badges, all earned from your own history.
- Discipline Score breakdown, Morning Contract, Night Audit, 7/30/75-day challenges, money / reading / body trackers, 100+ day Proof Vault judged by AI vision, book tracker.
- **Quit clocks v2**: milestones (1 → 365 days), best streak, **urge protocol**, daily commitment, relapse recovery plan, risk-hour heatmap, **AI review** that builds a plan for you.
- **Urge-risk forecast** and the **Urge shield**: the coach warns you 15 minutes before your risky hour opens; a shield reminder works with the app closed.
- **Phone Reality** (Android): real foreground minutes of *other* apps via Usage Access, per-app limits, voice warnings; manual logging elsewhere.

### 🏋️ Workout · 💧 Water · 🍽️ Meals · 😴 Sleep · ⏱️ Timers
- 26 exercises with animated form guides, AI voice trainer, progressive overload, PRs, proof photos, workout-scope music bar.
- AI photo calorie & protein scanner (vision), water ring with the 6 L safety cap, care checklist, shampoo cadence.
- Hard morning alarm with custom song & loudness overdrive, multi-alarms, Night Guard, bedtime by voice ("set my bedtime to 11"), ambient soundscapes.
- HIIT / Tabata, countdown, stopwatch; focus timer with commitment lock and `start_focus` from the agent.
- **Routine Run mode**: one step at a time with a countdown and the coach voice.

### 🔔 Reminders & the 24/7 coach
- Full-day schedule with **weekday rules (Bangla labels)**, strict check-in locks, intervals, spoken lines, quick presets.
- **Background coach**: one cheap batch request pre-writes tomorrow's coaching lines; they are attached to Android local notifications for reminders, training slots, doses, proactive **"what now?" nudges** (hourly / 2 h / 3 h) and **check-in prompts** — so the coach still speaks when the phone is off.
- Battery-safe: nothing pre-generates under 25% battery, over the token budget, offline, or more than twice a day; optional "only when charging".
- **Permissions Center**: notifications, exact alarms, battery optimisation, usage access, microphone, location — status + one-tap request.

### 🧘 Breathing · 📊 Charts · ✍️ Journal · 🔒 Data
- Six guided breath patterns with organic airflow, meditation-scope music.
- Consistency, heatmap, mood/energy correlation, radar, focus & sleep bars, time ledger stats.
- **Zero-token insight cards** and a **12-week habit heatmap** — patterns from your own logs, no AI key needed.
- Export / import JSON backups with a safety copy, **encrypted backups** (`.corelock`, passphrase), **storage cleanup**, sample data, Lite mode for low-end phones.

---

## 🔒 Privacy by design
- **No account. No analytics. No ads.** Everything is stored on your device (`localStorage` + IndexedDB).
- API keys stay on the device and go only to the provider you chose; they are **not** included in backups.
- Proof photos, music and alarm songs never leave the phone unless you ask the AI to judge a photo.
- Location is used once for weather and never stored. App usage is read on-device only when you enable Phone Reality.

---

## 🖥️ Use on the web with your own key on the server
The repo also contains a small Express server (`server.ts`) for hosted deployments where the key must stay off the client:

```bash
npm install
GEMINI_API_KEY=your_key npm run dev      # http://localhost:3000
```

---

## 🛠️ Build it yourself

```bash
npm install
npm run typecheck && npm test   # type check + 212 unit tests (router, medicines, coach rules, gateway, rank, insights, clock & DST, recurrence, candles, presets…)
npm run build                   # static site in dist/
npm run preview                 # then: node scripts/smoke.mjs http://127.0.0.1:4173/ (runtime smoke test)
                                #       node scripts/flows-v3.mjs · scripts/flows-v4.mjs (feature flows) · scripts/audit-ui.mjs (UI audit)
```

### Android APK
```bash
npm install && npm run build
npx cap sync android
cd android && ./gradlew assembleRelease
```
Signing via `CORE_KEYSTORE_FILE` / `CORE_KEYSTORE_PASSWORD` / `CORE_KEYSTORE_ALIAS` / `CORE_KEYSTORE_KEY_PASSWORD` (CI secrets of the same names). Version comes from `package.json`.

### CI / CD
Every push to `main` runs **Build Android APK**: typecheck → tests → web build → Capacitor sync → signed release APK → published to the GitHub Release matching `package.json` (with SHA-256). The same workflow deploys the PWA to GitHub Pages.

---

## 🗂️ Project structure

```
├─ src/
│  ├─ App.tsx                     # shell: scheduler tick, medicine safety-net, check-ins, coach initiative, audits, sunset, bus, music bar
│  ├─ views/                      # one file per screen (Today, Medicines, Music, Scripts, Gym, Sleep…)
│  ├─ components/                  # AiProvidersPanel, HomeV2Widgets, MusicPlayerBar, CoachCheckInModal, PermissionsCenter…
│  │   ├─ v3/                     # OnboardingWizard, DayPlannerModal, SurpriseAuditModal, CommandPalette, AppLockGate, StrictnessCard, BackupsCard…
│  │   └─ v4/                     # RankCard, RunRoutineModal, InsightCards, StorageCard, DecryptModal, AccentPicker, TypedText
│  │   └─ v4/                     # LiveStatsStrip (Home candles + today stats), ClockSettingsCard
│  ├─ store/useCoreStore.ts        # single data store + persistence + backup normalisation
│  ├─ services/
│  │   ├─ aiCore.ts                # AiError + HTTP primitives (shared)
│  │   ├─ aiProfiles.ts            # provider profiles, presets, usage, rotation rules (pure, unit-tested)
│  │   ├─ ai.ts                    # gateway: capability routing, failover, budget (eager)
│  │   ├─ aiTransport.ts           # Gemini + OpenAI-compatible transports, path handlers (lazy)
│  │   ├─ agentTools.ts            # 70+ tools, compact digest, <<ACTIONS>> protocol parser
│  │   ├─ agentExecutor.ts         # runs tool calls against the store (lazy)
│  │   ├─ agentPrompt.ts           # shared system prompt (compact / full)
│  │   ├─ native.ts / nativeDevice.ts  # Capacitor bridge + CoreDevice plugin (battery, usage stats, exact alarms, tile taps)
│  ├─ utils/
│  │   ├─ coachEngine.ts           # time-aware zero-token rules + next-up timeline
│  │   ├─ aiBackground.ts          # pre-generated lines for offline notifications
│  │   ├─ aiSnapshot.ts            # shared AI context (agent, planner, initiative, weekly review)
│  │   ├─ aiSnapshot.ts            # shared AI context (agent, planner, initiative, weekly review)
│  │   ├─ aiSnapshot.ts            # shared AI context (agent, planner, initiative, weekly review)
│  │   ├─ aiSnapshot.ts            # shared AI context (agent, planner, initiative, weekly review)
│  │   ├─ aiSnapshot.ts            # shared AI context (agent, planner, initiative, weekly review)
│  │   ├─ aiSnapshot.ts            # shared AI context (agent, planner, initiative, weekly review)
│  │   ├─ strictness.ts · audits.ts · agentMemory.ts · starterPacks.ts · weekly.ts · timeline.ts
│  │   ├─ sleepDebt.ts · fasting.ts · rewards.ts · workoutPlan.ts · smartTargets.ts · searchIndex.ts
│  │   ├─ appLock.ts · snapshots.ts · reportData.ts · csv.ts · shareCard.ts · haptics.ts
│  │   ├─ xp.ts (rank & badges) · insights.ts · urgeRisk.ts · runMode.ts · secureBackup.ts · journalPrompts.ts · accents.ts
│  │   ├─ medicines.ts · quitEngine.ts · activity.ts · music.ts · audio.ts · scheduler.ts
│  └─ android/app/.../CoreDevicePlugin.java   # battery optimisation, usage stats, exact alarms, launch action
│     …/CheckInTileService.java, PanicTileService.java   # v3 Quick Settings tiles
│     …/MainActivity.java   # v4 launcher shortcuts (Today · Panic reset · AI coach)
├─ server.ts                      # optional Express + Gemini relay (hosted deployments)
├─ tests/logic.test.ts, v2.test.ts, v3.test.ts, v3.gateway.test.ts, v4.test.ts, v5.test.ts, candles.test.ts, presets.test.ts
├─ scripts/smoke.mjs (all pages) · flows-v3.mjs (mock provider) · flows-v4.mjs (v4 flows) · audit-ui.mjs (UI audit)
├─ docs/ROADMAP.md                # what shipped in v3 / v4 and what is queued next
└─ .github/workflows/build-android-apk.yml
```

**Stack:** React 19 · TypeScript · Vite · Tailwind CSS 4 · vite-plugin-pwa · Capacitor 7. No UI framework, no state library.

---

## ❓ Troubleshooting

| Problem | Fix |
|---|---|
| *"No AI provider is connected yet"* | Settings → **AI Providers** → pick a preset → paste a free key → **Test**. |
| *"Every AI provider is cooling down"* | All keys hit their quota. Add another free key (each provider rotates independently) or wait — the timer is shown. |
| A provider shows *last error* | Hover it for the message; 401 = wrong key, 429 = quota, *model not found* = edit the model id. |
| Alarm didn't ring with the app closed | Settings → **Permissions Center** → allow notifications, exact alarms and "run with screen off". |
| Other-app usage shows nothing | Android → Settings → Special access → **Usage access** → allow Core (Permissions Center → Allow). |
| Coach never asks "what are you doing?" | Settings → Coach & 24/7 automation → check-ins need the app open for 10+ minutes; quiet hours follow your bedtime. |
| Bengali weekday labels look odd | The app loads Noto Sans Bengali; Android also has system Bengali fonts. |
| Clock shows the wrong time zone | The zone comes from your location. Allow location for Core, then Settings → Clock & location → Re-detect (or turn "Use location for time zone" off to follow the phone). |
| A reminder counts as missed too fast | Settings → Clock & location → "Mark as missed after" (5–60 minutes). |
| Voice Talk says no speech engine | Add an AI key with speech-to-text (Groq Whisper or Gemini) in Settings → AI Providers — Core then transcribes your voice with it. |
| The coach sounds different (Gemini backup voice) | Both built-in voice keys are over their rate or monthly limit — they renew every month; add your own free Speechify key in Settings → AI Providers for a second pool. |
| *Spoken with the Gemini backup voice* | Same as above — Core already rotated for you; nothing is broken. |
| Voice Talk can't hear me | Allow the microphone (Permissions Center → Microphone → Allow). |

---

## 🗺️ Roadmap
- Home-screen widgets (Android) · Wear OS companion
- Streaming replies · more translations · full themes beyond accents

Ideas and bug reports are welcome in **[Issues](https://github.com/viral-vision-media/Core/issues)**.

---

<div align="center">
<sub>Built for people who are done negotiating with themselves.</sub><br>
<sub>Core — <b>Do the hard thing first.</b></sub>
</div>
