# Core — market gap analysis (v5.5)

*Written January 2027, before the v5.5 work. What the research says, what other trackers do, what Core was missing, and what v5.5 adds. The numbers below are only the ones that could be checked against their sources.*

## 1. What the evidence says about changing behaviour

| Finding | Source | What it means for an app |
|---|---|---|
| **If-then plans work.** Naming *when, where, how* you will act ("After coffee, I will read 10 pages") raised goal attainment with a medium-to-large effect: **d = 0.65 across 94 independent tests** (over 8,000 participants). | Gollwitzer & Sheeran (2006), *Implementation intentions and goal achievement: A meta-analysis of effects and processes*, Advances in Experimental Social Psychology. | The habit form should ask for the cue, not only the habit. |
| **Habits take about two months, and a single miss does not matter.** Median **66 days** to reach the plateau of automaticity (range 18–254). "Missing one opportunity to perform the behaviour did not materially affect the habit formation process." | Lally, van Jaarsveld, Potts & Wardle (2010), *How are habits formed: Modelling habit formation in the real world*, European Journal of Social Psychology. | A streak that resets to zero on one miss measures the wrong thing. Track consistency, not perfection. |
| **The "21 days" figure is a myth** — the measured median is 66 days, with a range of 18–254. | Lally et al. (2010), same paper; the 2026 reviews repeat the point. | Challenges should be sized for weeks, not for "21 days", with rest built in. |

Limits of these numbers: both studies are about people's intentions and self-reported behaviour; neither tested an app. They justify *directions* (plan the cue; be forgiving), not promises.

## 2. What the market looks like (January 2026 reviews)

From published comparisons of the best-known trackers (see Sources):

| App | Positioning | When you miss a day | Notes |
|---|---|---|---|
| **Finch** | Self-care pet; "gentle, non-judgmental" | "no streaks to lose, no leaderboards, no punishment for an off day" | The warm side of the market. |
| **Habitica** | RPG; gamification | Your character "takes damage" | The punitive side. |
| **Streaks** | Minimal, paid once | Not specified in the reviews | Beautiful, "zero friction". |
| **Loop** | Free, open source | Scores "consistency over time rather than an all-or-nothing streak" | Closest to the evidence on consistency. |
| **Habitify** | Minimal, cross-platform | Not specified | |
| **Fabulous** | Guided routines / journeys | Not specified | Sells the *guided path*, not the grid. |
| **Way of Life** | Yes/no grid with trends | A red mark | |
| **75 Hard** (program, widely copied in apps) | Strict challenge | Start over on day 1 | There is real demand for hard mode. |

What the same reviews say is wrong with the category as a whole:

- Streaks are "motivating on day three and punishing on day fourteen." After a slip "the app quietly becomes a source of guilt instead of support. So you delete it."
- "If logging takes longer than the habit, you've already lost."
- "Tracking too many at once tanks your completion rate across all of them."
- Most people "use a new habit tracker enthusiastically for a week or two, then quietly abandon it" — what is missing is "something, or someone, that notices when you go quiet and helps you start again."
- "The game layer can become the hobby."

## 3. Where Core stood before v5.5

Core already had the parts most trackers lack: a real AI coach that speaks, proof photos that an AI judges, routines with a run mode, an urge-risk forecast, encrypted backups — and since v5.4 a neural coach voice with instant playback.

What it did not have, measured against the evidence above:

1. **Only one challenge, and no start clock.** One global challenge card; nothing that says "you started 9 hours ago".
2. **No if-then plans.** Habits were a title and a target; no cue, no backup.
3. **Streak-first.** A missed day broke the chain.
4. **Photos only for judged tasks.** No "photo of the day", no photo of a habit, no memory.
5. **No evening review.** Nothing closed the day.
6. **Four ambient sounds.**
7. **No desktop dashboard.** Home was a long feed.
8. **Voice replies were spoken only after the whole answer was written.** Not real time.

## 4. What v5.5 adds, mapped to the gaps

| Gap | What v5.5 ships |
|---|---|
| Streaks punish | **Forgiving consistency %** (28-day window; one miss costs 1/28) and **identity votes** ("12 votes for being an athlete") beside the streak. |
| No plan for the cue | **Cue / why / backup plan** on every habit, with a live "After …, I will … If …, then …" sentence, suggestions, and the plan shown on Home until the habit is done. Editable without losing history. The coach reads the plans. |
| One challenge, no clock | **Challenge Hub**: up to 3 active challenges, 15 templates in 6 categories, custom builder (3–365 days), **a live timer since the moment you start**, day calendar, milestones, photo of the day, restart / abandon / history. |
| Strict vs kind — the market makes you choose | **Both modes**: strict (one unbroken run; a miss puts you back to day 1) or flexible (3 free days; rest days that are planned, never two in a row). |
| "Too many at once" | **Maximum 3 active challenges.** |
| Logging is slow | **Capture sheet**: one flow for 14 kinds of photos, time + note + link + AI description kept automatically; per-habit felt rating, note and photo. |
| Nothing notices / nothing closes the day | **Evening day review** (1–10, the one win, the photo of the day), fed to the coach with the habit plans and challenge state; coach lines for every challenge state ("Day 4 is done. Day 5 starts tomorrow."). |
| Voice not real time | **Stream-to-speech**: sentences are spoken while the answer is still being written; interruptible. |
| Sound | **10 synthesized soundscapes**, 11 new SFX (49 total). |
| No desktop look | **Insights bento grid** on Home: heatmap, challenge widget, journey gallery, identity, day review, focus. |

### Follow-up in v5.6

- "Something that notices": the coach now speaks at the moments that matter (day held, review saved, streak milestone, comeback) and its memory includes the last five days, so a memory question ("what did I do yesterday") is answered from the user's own record.
- The voice budget is measured (characters per key per month) and routed so the pool drains evenly — the "never finishes" promise is now a number on screen.

## 5. What is still open (roadmap)

- **Accountability partner / sharing** — the "someone who notices" gap. Solo coaching is not the same as a person.
- **Guided journeys** (Fabulous-style multi-day programs) — challenges are close, a scripted routine per day is not there yet.
- **Home-screen widgets** (Android) — seeing the streak without opening the app.
- **Wear / quick capture from the watch.**
- **Social penalties (stakes, commitments)** — money-on-the-line is effective for some people and is the opposite of the forgiving default; would be opt-in.

## Sources

- Gollwitzer & Sheeran (2006) — [ResearchGate](https://www.researchgate.net/publication/37367696_Implementation_Intentions_and_Goal_Achievement_A_Meta-Analysis_of_Effects_and_Processes) · [University of Konstanz](https://kops.uni-konstanz.de/entities/publication/2e749bfb-8533-437c-8203-7e788c910c5f)
- Lally et al. (2010) — [Wiley, European Journal of Social Psychology](https://onlinelibrary.wiley.com/doi/10.1002/ejsp.674) · [APA PsycNet](https://psycnet.apa.org/record/2010-22273-010)
- Market reviews — [Together with Kai: the 12 best habit tracker apps](https://togetherwithkai.com/blog/best-habit-tracker-apps) (prices, missed-day behaviour and the quotations in §2 are from this review); also seen in the same search: [mybestday.ai](https://mybestday.ai/blog/best-habit-tracker-apps-2026), [stillcloud.app](https://www.stillcloud.app/guides/best-habit-tracker-apps-2026), [loggd.life](https://loggd.life/blog/best-habit-tracker-apps-2026).
- Prices quoted in §2 are as those reviews reported them in early 2026 and change often; Core itself stays free.
