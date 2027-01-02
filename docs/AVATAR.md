# The 3D avatar (v10)

The avatar is a mirror of the user's discipline. It is rendered by **one** WebGL renderer that is
shared by the Home card and the *My Avatar* page (the canvas moves between them), three.js is loaded
on demand, and the model is served from the app's own files — no CDN, works offline.

## Where the model goes

```
public/avatar/SelfDev_Avatar_Male_v1.glb
```

Commit the file there (or drop it in before `npm run build`). The app looks for exactly that name
(`AVATAR_MODEL_URL` in `src/utils/avatar/renderer.ts`). If the file is missing the app shows a smooth
clay figure built from blended metaballs (`src/utils/avatar/fallbackRig.ts`), driven by the same
state — muscle per body part, belly and body fat, weight loss, posture, a face that blinks and
follows the mood — and says so on the Avatar page. `scripts/shots-avatar.mjs` photographs it
(front / face / three-quarter) for three body profiles.

## What the app expects from the model (the contract)

| Thing | Name in the GLB |
| --- | --- |
| Default scene | body, head, shorts, eyes, lashes, default hair |
| Head bone | `Head` (hair and brows are parented to it) |
| Eyes | `Eye_L`, `Eye_R` |
| Hair styles | `Hair_short01`, `Hair_short02`, `Hair_short03`, `Hair_short04` (bald = all hidden) |
| Eyebrow styles | `Eyebrows_01`, `Eyebrows_02`, `Eyebrows_03` |
| Skin materials | `LIB_Skin_Light`, `LIB_Skin_Tan`, `LIB_Skin_Dark`, `LIB_Skin_Old`, `LIB_Skin_Tired` |
| Eye materials | `LIB_Eye_Brown`, `LIB_Eye_Brownlight`, `LIB_Eye_Blue`, `LIB_Eye_Green`, `LIB_Eye_Grey` |
| Animations | `Idle` (breathing + head sway), `Blink` (eyes), optional `Talk` (mouth) |
| Morph catalog | `asset.extras.morphs` — `name`, `category`, `description`, `min`, `max`, `parts` |

Morph names used by the engine (`src/utils/avatar/engine.ts`): `muscle_*`, `body_fat`, `belly_fat`,
`love_handles`, `chest_fat`, `hip_fat`, `thigh_fat`, `face_fat`, `double_chin`, `weight_loss`,
`age_older`, `posture_slouch`, `posture_forward_head`, `posture_confident`, `face_younger`,
`face_gaunt`, `eye_bags`, `condition_exhausted`, `condition_dehydrated`, `emo_*`, `exp_mouth_open`,
`exp_mouth_part`, `exp_smile_open`, `mouth_frown`. A morph the model does not have is ignored.

## How the state is computed

`computeAvatarState(data, { today, nowMin, wakeMin, bedMin }, profile)` is pure and tested.

**Body — slow.**
- Muscle grows from the training history: 30-day consistency × all-time training days for overall
  bulk (about one month of daily training ≈ 0.5, a year ≈ 1.3–2.0). Each muscle only grows from the
  exercises that train it (`muscleGroupsFor`), so push-ups build the chest and arms and leave the legs.
- A body profile from a full-body photo (or set manually) is the anchor; the training history can keep
  muscle the photo already shows.
- Body fat follows the 14-day calorie balance against the user's goal (±400 kcal/day moves the level
  by about 0.07 per two weeks), split into belly, waist, chest, hips, thighs, face.
- No training for more than 10 days slowly adds `muscle_loss`; very low intake adds `weight_loss`.

**Face and posture — within the day.** Last night's sleep (`condition_exhausted`, `eye_bags`,
`emo_tired`), hydration compared with what should be drunk by this hour (`condition_dehydrated`,
`face_gaunt`), screen time over the limit or late-night use (`posture_slouch`,
`posture_forward_head`), made bed / open windows / a finished workout (`posture_confident`), the
logged mood (`emo_happy` / `emo_sad`), the habit completion in the evening, a live or just-finished
session (`emo_effort`). Opposites are never applied together.

Every effect is returned with its value and reason (`reasons`), which is what the page shows under
*Why you look like this*.

## Lip-sync and idle

- While the coach speaks (`useCoach().speakingId`), the mouth opens in a speaking rhythm; each
  spoken word adds a pulse. When the model has a `Talk` clip the same effect comes from that clip.
- Blink uses the model's `Blink` clip with only its eye tracks kept, so a blink never overwrites the
  coach's morphs and the state does not need to be re-applied every frame.
- Mood adds a small head attitude (tired/sad tilt down, a nod when an achievement unlocks).

## The model tool

```
node scripts/avatar-tool.mjs inspect  public/avatar/SelfDev_Avatar_Male_v1.glb
node scripts/avatar-tool.mjs optimise public/avatar/SelfDev_Avatar_Male_v1.glb --out public/avatar/SelfDev_Avatar_Male_v1.glb --force
```

`inspect` prints scenes, meshes, vertices, morph targets, the catalog and the animations.
`optimise` adds a `Talk` clip if it is missing and reports how many non-eye weights the `Blink` clip
drives; the meshes are never modified. Both are unit-tested against a synthetic GLB
(`tests/v10-avatar-tool.test.ts`).

## Photo sync

*Match my body* sends a full-body photo (shrunk to 1200 px) to `/api/avatar/body` (vision, direct or
via the server). The answer is parsed by `parseBodyProfile` (tolerant, clamped) and stored as
`data.avatar.profile`. When no AI key is available the same profile can be set by hand.

## Performance

- Low-end phones (`hardwareConcurrency ≤ 4` or `deviceMemory ≤ 3`): no antialiasing, pixel ratio
  capped at 1.25, 24 fps, `powerPreference: 'low-power'`.
- Rendering pauses when the tab is hidden or no view is mounted; the frame loop is capped at 24/30 fps.
- On Home the 3D engine loads only when the avatar card scrolls into view (plus a short delay), so
  the first paint of Home never waits for it.
