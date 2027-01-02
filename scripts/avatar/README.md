# The avatar model generator

`public/avatar/SelfDev_Avatar_Male_v1.glb` is **generated, not hand-modelled**. It is built from
MakeHuman geometry via the MPFB2 add-on inside headless Blender, so it is a real human body
proportions mesh whose output is **CC0** (MakeHuman Community's asset license) — safe to ship
inside the app. This folder holds the generator so the model can be rebuilt or re-tuned.

## What it produces

- A male body (~19k vertices, the full MakeHuman basemesh) with a `game_engine` rig whose head
  bone is renamed **`Head`**, wearing `Briefs`.
- **46 shape keys named exactly like the app's morph engine** (`muscle_bulk`, `belly_fat`,
  `emo_happy`, `posture_slouch`, …) built from MakeHuman modeling targets — per-muscle, per-fat
  region, age, expressions, condition (exhausted / dehydrated) and posture.
- `Eye_L` / `Eye_R` meshes, `Hair_short01…04`, `Eyebrows_01…03`, `Lashes` wardrobe meshes.
- A material library for the look editor: `LIB_Skin_Light|Tan|Dark|Old|Tired`,
  `LIB_Eye_Brown|Brownlight|Blue|Green|Grey` (tiny hidden planes).
- `Idle` (breathing sway, bone animation) and `Blink` (`exp_blink` weights) clips.
- Textures embedded as WebP (the whole file is ~6.4 MB).

## How to run it

```bash
# 1. Headless Blender 4.2+ and the MPFB2 add-on (github.com/makehumancommunity/mpfb2)
#    installed as a Blender extension at ~/.config/blender/4.2/extensions/user_default/mpfb
# 2. The MakeHuman system assets (CC0, ~267 MB) unpacked at /tmp/avatar-build/assets:
#    https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html
#    (eyes, eyelashes, eyebrows, hair/short01-04, skins, and MPFB's own target library)
# 3. Generate:
/tmp/blend/blender -b --factory-startup --python scripts/avatar/generate_avatar.py -- /tmp/avatar-build/out

# 4. Write the morph catalog into the GLB and install it:
node scripts/avatar-tool.mjs catalog /tmp/avatar-build/out/SelfDev_Avatar_Male_v1.glb \
    --json /tmp/avatar-build/out/catalog.json --out public/avatar/SelfDev_Avatar_Male_v1.glb --force
```

## Tuning knobs (in the script)

- `set_macros()` — age / muscle / weight / height / race of the base body.
- `MORPHS` — which MakeHuman targets (and weights) compose each named morph.
- `MAXTEX` — texture size cap (2048).
- Camera presets live in the app (`src/utils/avatar/renderer.ts`), not here.

The mesh's helper geometry (inner eyeballs, teeth, tongue) is kept: it fills the eye sockets and
the mouth, and deleting it tears holes in the surface (the regions share faces). Only the mask
modifiers are removed before export.
