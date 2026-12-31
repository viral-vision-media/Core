<div align="center">

<img src="public/pwa-512x512.png" alt="Core" width="96" height="96" />

# Core v2

### The 24/7 AI discipline coach that lives on your phone.

**Multi-provider AI agent · medicines · scoped music · AI scripts · activity check-ins · habits · hard alarms · quit clocks · workouts · sleep — offline-first, no account, no ads, your data never leaves your device.**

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
4. Open Core. On first launch it asks for the permissions the 24/7 coach needs — notifications, exact alarms and "ignore battery optimisation". Android 7.0+.

Every release is signed with the same release key, so a new version **installs as an update over the old one** — history, photos, music and settings stay intact. A `.sha256` file ships with each APK.

### Install as a web app (PWA)
Open **[viral-vision-media.github.io/Core](https://viral-vision-media.github.io/Core/)** in Chrome → **Add to Home screen**.

### Connect the AI (1 minute, free)
Open **Settings → AI Providers** and add **one or more free keys**. Core uses the best provider for each job and **auto-rotates to the next one when a quota runs out**, so the coach keeps working:

| Preset | Free tier gives you | Where |
|---|---|---|
| **Google Gemini** | Chat + vision + neural TTS voice + live audio | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| **Z.AI · GLM** | Free chat (OpenAI-compatible) | [z.ai](https://z.ai/manage-apikey/apikey-list) |
| **GLM · BigModel** | Free chat + **free vision model** | [open.bigmodel.cn](https://open.bigmodel.cn/usercenter/apikeys) |
| **Groq** | Fast chat + PlayAI TTS voice + Whisper speech-to-text | [console.groq.com/keys](https://console.groq.com/keys) |
| **OpenRouter** | Hundreds of `:free` models with one key | [openrouter.ai/keys](https://openrouter.ai/keys) |
| **Custom** | Any OpenAI-compatible endpoint (base URL + model) | your provider |

Base URL, model ids, TTS voice and STT model are all editable. Keys stay on the device and are **never included in backups**.

---

## Why Core exists

The brain wants comfort. Most self-improvement apps are trackers — they record what you did and hope you do better tomorrow. **Core is a discipline system** that puts a structure in front of every moment where willpower fails, and an AI coach that *acts* instead of just talking.

| The moment | What Core v2 does |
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

## 🧭 Everything inside Core v2

### 🏠 Home — the cockpit
- Live clock, discipline ring, body pulse, weather-aware coaching.
- **What's next** timeline, **Coach radar** (what the coach sees right now), **Time ledger**, **Medicines today**.
- AI Autopilot, world headlines (Gemini), 7-day momentum strip with **Bengali weekday names (রবি সোম মঙ্গল…)**, quick capture, mood & energy.

### 🤖 AI Voice Coach — the agent
- **55+ tools**: log water / meals / workouts / sleep / care / steps / pages / focus, habits, counters, tasks, routines, goals, **reminders with an AI-written line and weekday rules**, **bedtime & wake alarm**, **medicines**, **music**, **scripts**, **activity check-ins**, measurements, place mode, per-app limits, **quit plans**, nudge cadence — and `speak_text` to say something out loud right now.
- One model call per turn: the model writes the spoken reply and a `<<ACTIONS>>` block together — **half the tokens** of a classic function-call round trip.
- **Multi-provider routing**: each profile declares what it can do (chat / vision / TTS / STT). Rotation on 429, 401/403, 5xx, network and CORS errors with smart cooldowns (10 min / 60 min / 2 min). Per-profile daily caps and a **global daily token budget** with **Smart token use** (compact prompts, short history, output caps).
- **Voice Talk** — continuous dictation → agent → spoken reply, works with **any** provider; **Live Gemini Voice** with barge-in when a Gemini key is set.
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
- Discipline Score breakdown, Morning Contract, Night Audit, 7/30/75-day challenges, money / reading / body trackers, 100+ day Proof Vault judged by AI vision, book tracker.
- **Quit clocks v2**: milestones (1 → 365 days), best streak, **urge protocol**, daily commitment, relapse recovery plan, risk-hour heatmap, **AI review** that builds a plan for you.
- **Phone Reality** (Android): real foreground minutes of *other* apps via Usage Access, per-app limits, voice warnings; manual logging elsewhere.

### 🏋️ Workout · 💧 Water · 🍽️ Meals · 😴 Sleep · ⏱️ Timers
- 26 exercises with animated form guides, AI voice trainer, progressive overload, PRs, proof photos, workout-scope music bar.
- AI photo calorie & protein scanner (vision), water ring with the 6 L safety cap, care checklist, shampoo cadence.
- Hard morning alarm with custom song & loudness overdrive, multi-alarms, Night Guard, bedtime by voice ("set my bedtime to 11"), ambient soundscapes.
- HIIT / Tabata, countdown, stopwatch; focus timer with commitment lock and `start_focus` from the agent.

### 🔔 Reminders & the 24/7 coach
- Full-day schedule with **weekday rules (Bangla labels)**, strict check-in locks, intervals, spoken lines, quick presets.
- **Background coach**: one cheap batch request pre-writes tomorrow's coaching lines; they are attached to Android local notifications for reminders, training slots, doses, proactive **"what now?" nudges** (hourly / 2 h / 3 h) and **check-in prompts** — so the coach still speaks when the phone is off.
- Battery-safe: nothing pre-generates under 25% battery, over the token budget, offline, or more than twice a day; optional "only when charging".
- **Permissions Center**: notifications, exact alarms, battery optimisation, usage access, microphone, location — status + one-tap request.

### 🧘 Breathing · 📊 Charts · ✍️ Journal · 🔒 Data
- Six guided breath patterns with organic airflow, meditation-scope music.
- Consistency, heatmap, mood/energy correlation, radar, focus & sleep bars, time ledger stats.
- Export / import JSON backups with a safety copy, sample data, Lite mode for low-end phones.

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
npm run typecheck && npm test   # type check + 42 unit tests (router, medicines, coach rules, scheduler…)
npm run build                   # static site in dist/
npm run preview                 # then: node scripts/smoke.mjs http://localhost:4173/ (runtime smoke test)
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
│  ├─ App.tsx                     # shell: scheduler tick, medicine safety-net, check-ins, milestones, bus, music bar
│  ├─ views/                      # one file per screen (Today, Medicines, Music, Scripts, Gym, Sleep…)
│  ├─ components/                  # AiProvidersPanel, HomeV2Widgets, MusicPlayerBar, CoachCheckInModal, PermissionsCenter…
│  ├─ store/useCoreStore.ts        # single data store + persistence + backup normalisation
│  ├─ services/
│  │   ├─ aiCore.ts                # AiError + HTTP primitives (shared)
│  │   ├─ aiProfiles.ts            # provider profiles, presets, usage, rotation rules (pure, unit-tested)
│  │   ├─ ai.ts                    # gateway: capability routing, failover, budget (eager)
│  │   ├─ aiTransport.ts           # Gemini + OpenAI-compatible transports, path handlers (lazy)
│  │   ├─ agentTools.ts            # 55+ tools, compact digest, <<ACTIONS>> protocol parser
│  │   ├─ agentExecutor.ts         # runs tool calls against the store (lazy)
│  │   ├─ agentPrompt.ts           # shared system prompt (compact / full)
│  │   ├─ native.ts / nativeDevice.ts  # Capacitor bridge + v2 CoreDevice plugin
│  ├─ utils/
│  │   ├─ coachEngine.ts           # time-aware zero-token rules + next-up timeline
│  │   ├─ aiBackground.ts          # pre-generated lines for offline notifications
│  │   ├─ medicines.ts · quitEngine.ts · activity.ts · music.ts · audio.ts · scheduler.ts
│  └─ android/app/.../CoreDevicePlugin.java   # battery optimisation, usage stats, exact alarms
├─ server.ts                      # optional Express + Gemini relay (hosted deployments)
├─ tests/logic.test.ts, v2.test.ts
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
| Voice Talk can't hear me | Allow the microphone (Permissions Center → Microphone → Allow). |

---

## 🗺️ Roadmap
- Home-screen widgets and Quick Settings tiles (Android)
- Wear OS companion · CSV / monthly PDF export · more translations

Ideas and bug reports are welcome in **[Issues](https://github.com/viral-vision-media/Core/issues)**.

---

<div align="center">
<sub>Built for people who are done negotiating with themselves.</sub><br>
<sub>Core — <b>Do the hard thing first.</b></sub>
</div>
