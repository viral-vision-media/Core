"""
Core v10.1: generates public/avatar/SelfDev_Avatar_Male_v1.glb with MakeHuman geometry
(MPFB2, CC0 output) inside headless Blender. Run:

  /tmp/avatar-build/blender/blender -b --factory-startup \
      --python /tmp/avatar-build/generate_avatar.py -- <out_dir>

The model is built to the app's contract (docs/AVATAR.md):
  - body mesh with shape keys named exactly the engine's morphs
  - Eye_L / Eye_R, Hair_short01..04, Eyebrows_01..03 wardrobe meshes
  - LIB_Skin_* / LIB_Eye_* material dummies for the look editor
  - a Head bone (renamed from "head", vertex groups follow)
  - Idle (breathing) and Blink (exp_blink) animation clips
"""
import importlib
import json
import math
import os
import sys
import traceback

OUT_DIR = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "/tmp/avatar-build/out"
ASSETS = "/tmp/avatar-build/assets"
MAXTEX = 2048


def dynamic_import(absolute_package_str, key):
    for amod in sys.modules:
        if amod.endswith(absolute_package_str):
            mod = importlib.import_module(amod)
            if not hasattr(mod, key):
                raise AttributeError(f"{amod} lacks {key}")
            return getattr(mod, key)
    raise ValueError(f"No module ending in {absolute_package_str}")


import bpy
import addon_utils
import bmesh
import numpy
import numpy as np
from mathutils import Vector

numpy_float = np.float32

addon_utils.enable("bl_ext.user_default.mpfb", default_set=True, persistent=True)

HumanService = dynamic_import("mpfb.services.humanservice", "HumanService")
TargetService = dynamic_import("mpfb.services.targetservice", "TargetService")
HumanObjectProperties = dynamic_import("mpfb.entities.objectproperties", "HumanObjectProperties")
AssetService = dynamic_import("mpfb.services.assetservice", "AssetService")
LocationService = dynamic_import("mpfb.services.locationservice", "LocationService")

TARGETS = LocationService.get_mpfb_data("targets")
log = lambda *a: print("GEN:", *a)


# ---------------------------------------------------------------- helpers

def set_macros(obj, **macros):
    defaults = dict(gender=0.0, age=0.28, muscle=0.55, weight=0.42, height=0.62,
                    caucasian=1.0, asian=0.0, african=0.0)
    defaults.update(macros)
    for k, v in defaults.items():
        HumanObjectProperties.set_value(k, v, entity_reference=obj)
    TargetService.reapply_macro_details(obj)


def bake_macros_into_basis(obj):
    """MPFB leaves its macro detail as shape keys; bake them into the vertices and drop the keys."""
    key = obj.shape_key_add(name="__bake__", from_mix=True)
    mesh = obj.data
    for i, v in enumerate(key.data):
        mesh.vertices[i].co = v.co
    obj.shape_key_clear()
    obj.shape_key_add(name="Basis", from_mix=False)
    mesh.update()


def effective_from_keys(obj):
    """Effective vertex positions straight from the shape keys (no depsgraph: MPFB's mask
    modifier would hide the helper vertices and break the indices)."""
    keys = obj.data.shape_keys.key_blocks if obj.data.shape_keys else []
    basis = keys[0]
    out = [list(v.co) for v in basis.data]
    for k in keys[1:]:
        w = float(k.value)
        if w == 0.0:
            continue
        for i, v in enumerate(k.data):
            b = basis.data[i].co
            d = v.co
            out[i][0] += (d.x - b.x) * w
            out[i][1] += (d.y - b.y) * w
            out[i][2] += (d.z - b.z) * w
    return [tuple(c) for c in out]


def evaluated_vertices(obj):
    """Deformed positions with the armature pose applied (posture morphs). Only valid after the
    helper geometry is gone, so evaluated indices match the mesh."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    m = ev.to_mesh()
    out = [(v.co.x, v.co.y, v.co.z) for v in m.vertices]
    n = len(obj.data.vertices)
    if len(out) != n:
        raise RuntimeError(f"evaluated vertex count changed: {len(out)} vs {n} on {obj.name}")
    ev.to_mesh_clear()
    return out


def remove_masks_only(obj):
    """v10.1: the mesh's helper geometry (inner eyeballs, teeth, tongue) is invisible from
    outside and fills the eye sockets and mouth; the helper shells (tights/skirt/hair) are part
    of the same surface. Deleting any of it tears holes (the regions share faces with the body),
    so only the mask modifiers are removed — the full 19158-vertex surface ships as one piece."""
    for m in list(obj.modifiers):
        if m.type == "MASK":
            obj.modifiers.remove(m)
    print("GEN: masks removed, vertices kept:", len(obj.data.vertices))


def morph_from_other(name, **macros):
    """A shape key on the active human holding another human's shape (same macro config except overrides)."""
    global HUMAN
    tmp = HumanService.create_human()
    tmp.location = (0, 0, 0)
    set_macros(tmp, **macros)
    verts = effective_from_keys(tmp)
    bpy.data.objects.remove(tmp, do_unlink=True)
    key = HUMAN.shape_key_add(name=name, from_mix=False)
    for i, v in enumerate(verts):
        key.data[i].co = v
    HUMAN.data.shape_keys.key_blocks[name].value = 0.0
    return key


def morph_from_targets(name, members):
    """A shape key combining several .target files: [(path, weight), ...]."""
    global HUMAN
    keys = []
    for rel, w in members:
        p = os.path.join(TARGETS, rel)
        if not os.path.exists(p):
            raise IOError("missing target: " + rel)
        k = TargetService.load_target(HUMAN, p, weight=w)
        keys.append(k)
    key = HUMAN.shape_key_add(name=name, from_mix=True)
    for k in keys:
        k.value = 0.0
    for k in keys:
        HUMAN.shape_key_remove(k)
    key.value = 0.0
    return key


def t(*parts):
    return os.path.join(TARGETS, *parts)


# ---------------------------------------------------------------- 1. the body

log("creating human")
HUMAN = HumanService.create_human()
HUMAN.location = (0, 0, 0)
HUMAN.name = "Body"
set_macros(HUMAN)
bake_macros_into_basis(HUMAN)
log("body baked:", len(HUMAN.data.vertices), "verts")

# ---------------------------------------------------------------- 2. morphs

MORPHS = {
    # muscle, per body part (MakeHuman targets, loaded as deltas)
    "muscle_chest": [(t("torso", "torso-muscle-pectoral-incr.target.gz"), 1.0)],
    "muscle_back": [(t("torso", "torso-muscle-dorsi-incr.target.gz"), 1.0)],
    "muscle_shoulders": [(t("torso", "measure-shoulder-dist-incr.target.gz"), 0.6),
                          (t("arms", "l-upperarm-muscle-incr.target.gz"), 0.6),
                          (t("arms", "r-upperarm-muscle-incr.target.gz"), 0.6)],
    "muscle_arms": [(t("arms", "l-upperarm-muscle-incr.target.gz"), 1.0),
                    (t("arms", "r-upperarm-muscle-incr.target.gz"), 1.0)],
    "muscle_forearms": [(t("arms", "l-lowerarm-muscle-incr.target.gz"), 1.0),
                        (t("arms", "r-lowerarm-muscle-incr.target.gz"), 1.0)],
    "muscle_neck": [(t("neck", "neck-scale-horiz-incr.target.gz"), 0.8),
                    (t("neck", "neck-scale-vert-incr.target.gz"), 0.5),
                    (t("neck", "measure-neck-circ-incr.target.gz"), 0.4)],
    "muscle_abs": [(t("stomach", "stomach-tone-incr.target.gz"), 1.0)],
    "muscle_thighs": [(t("legs", "l-upperleg-muscle-incr.target.gz"), 1.0),
                      (t("legs", "r-upperleg-muscle-incr.target.gz"), 1.0)],
    "muscle_calves": [(t("legs", "l-lowerleg-muscle-incr.target.gz"), 1.0),
                      (t("legs", "r-lowerleg-muscle-incr.target.gz"), 1.0)],
    "muscle_glutes": [(t("buttocks", "buttocks-volume-incr.target.gz"), 0.8)],
    "muscle_upper": [(t("torso", "measure-shoulder-dist-incr.target.gz"), 0.7),
                     (t("arms", "l-upperarm-muscle-incr.target.gz"), 0.7),
                     (t("arms", "r-upperarm-muscle-incr.target.gz"), 0.7)],
    "muscle_lower": [(t("legs", "l-upperleg-muscle-incr.target.gz"), 0.9),
                      (t("legs", "r-upperleg-muscle-incr.target.gz"), 0.9)],
    # fat, per place
    "belly_fat": [(t("stomach", "stomach-pregnant-incr.target.gz"), 0.9),
                  (t("torso", "measure-waist-circ-incr.target.gz"), 0.6)],
    "love_handles": [(t("torso", "measure-waist-circ-incr.target.gz"), 0.9),
                     (t("torso", "torso-vshape-decr.target.gz"), 0.5)],
    "chest_fat": [(t("torso", "measure-frontchest-dist-incr.target.gz"), 0.9),
                 (t("torso", "torso-scale-depth-incr.target.gz"), 0.4)],
    "hip_fat": [(t("torso", "measure-hips-circ-incr.target.gz"), 1.0)],
    "thigh_fat": [(t("legs", "l-upperleg-fat-incr.target.gz"), 1.0),
                  (t("legs", "r-upperleg-fat-incr.target.gz"), 1.0)],
    "face_fat": [(t("cheek", "l-cheek-volume-incr.target.gz"), 0.9),
                 (t("cheek", "r-cheek-volume-incr.target.gz"), 0.9),
                 (t("chin", "chin-width-incr.target.gz"), 0.4)],
    "double_chin": [(t("chin", "chin-jaw-drop-incr.target.gz"), 0.6),
                    (t("neck", "neck-double-incr.target.gz"), 0.7)],
    # build modifiers
    "shoulders_wider": [(t("torso", "measure-shoulder-dist-incr.target.gz"), 1.0)],
    "chest_broader": [(t("torso", "torso-vshape-incr.target.gz"), 1.0)],
    "shoulders_narrower": [(t("torso", "measure-shoulder-dist-decr.target.gz"), 1.0)],
    "waist_thinner": [(t("torso", "measure-waist-circ-decr.target.gz"), 1.0)],
    # face condition
    "face_gaunt": [(t("cheek", "l-cheek-volume-decr.target.gz"), 1.0),
                   (t("cheek", "r-cheek-volume-decr.target.gz"), 1.0)],
    "eye_bags": [(t("eyes", "l-eye-bag-incr.target.gz"), 1.0),
                 (t("eyes", "r-eye-bag-incr.target.gz"), 1.0)],
    "condition_exhausted": [(t("expression/units/caucasian", "eye-left-closure.target.gz"), 0.45),
                             (t("expression/units/caucasian", "eye-right-closure.target.gz"), 0.45),
                             (t("eyes", "l-eye-bag-incr.target.gz"), 0.8),
                             (t("eyes", "r-eye-bag-incr.target.gz"), 0.8),
                             (t("expression/units/caucasian", "mouth-compression.target.gz"), 0.25)],
    "condition_dehydrated": [(t("cheek", "l-cheek-volume-decr.target.gz"), 0.6),
                              (t("cheek", "r-cheek-volume-decr.target.gz"), 0.6),
                              (t("expression/units/caucasian", "mouth-compression.target.gz"), 0.3)],
    # expressions
    "exp_blink": [(t("expression/units/caucasian", "eye-left-closure.target.gz"), 1.0),
                  (t("expression/units/caucasian", "eye-right-closure.target.gz"), 1.0)],
    "exp_mouth_open": [(t("expression/units/caucasian", "mouth-open.target.gz"), 1.0)],
    "exp_mouth_part": [(t("expression/units/caucasian", "mouth-parling.target.gz"), 0.7)],
    "exp_smile_open": [(t("expression/units/caucasian", "mouth-upward-retraction.target.gz"), 0.9),
                       (t("expression/units/caucasian", "mouth-corner-puller.target.gz"), 0.9),
                       (t("expression/units/caucasian", "mouth-elevation.target.gz"), 0.5)],
    "mouth_frown": [(t("expression/units/caucasian", "mouth-depression.target.gz"), 0.8),
                    (t("expression/units/caucasian", "mouth-depression-retraction.target.gz"), 0.5)],
    "emo_happy": [(t("expression/units/caucasian", "mouth-corner-puller.target.gz"), 0.6),
                  (t("expression/units/caucasian", "mouth-elevation.target.gz"), 0.4)],
    "emo_sad": [(t("expression/units/caucasian", "mouth-depression-retraction.target.gz"), 0.5),
                (t("expression/units/caucasian", "mouth-upward-retraction.target.gz"), 0.3)],
    "emo_tired": [(t("expression/units/caucasian", "eye-left-closure.target.gz"), 0.4),
                  (t("expression/units/caucasian", "eye-right-closure.target.gz"), 0.4)],
    "emo_focused": [(t("expression/units/caucasian", "eye-left-slit.target.gz"), 0.6),
                    (t("expression/units/caucasian", "eye-right-slit.target.gz"), 0.6)],
    "emo_effort": [(t("expression/units/caucasian", "mouth-compression.target.gz"), 0.6),
                   (t("expression/units/caucasian", "mouth-pursing.target.gz"), 0.6)],
}

for name, members in MORPHS.items():
    morph_from_targets(name, members)
    log("morph", name)

# macro-derived morphs (whole-body shape vs another human)
for name, macros in {
    "muscle_bulk": dict(muscle=1.0),
    "muscle_loss": dict(muscle=0.05),
    "body_fat": dict(weight=1.0),
    "weight_loss": dict(weight=0.1),
    "age_older": dict(age=0.8),
    "face_younger": dict(age=0.06),
}.items():
    morph_from_other(name, **macros)
    log("morph", name)

# ---------------------------------------------------------------- 3. rig

log("adding rig")
RIG = HumanService.add_builtin_rig(HUMAN, "game_engine")
if RIG.type != "ARMATURE":
    raise RuntimeError("expected an armature, got " + RIG.type)
RIG.name = "Rig"
arm = RIG.data
bones = [b.name for b in arm.bones]
log("bones:", len(bones), "sample:", bones[:10])

# The app's renderer drives the node named "Head" for the mood attitude, and attaches hair
# and brows under it. Rename the rig's head bone (and the matching vertex groups).
HEAD_BONE = None
for b in arm.bones:
    if b.name.lower() in ("head", "head_end"):
        if b.name.lower() == "head":
            old = b.name
            b.name = "Head"
            for obj in [HUMAN] + list(HUMAN.children):
                if hasattr(obj, "vertex_groups"):
                    vg = obj.vertex_groups.get(old)
                    if vg:
                        vg.name = "Head"
            HEAD_BONE = "Head"
if HEAD_BONE is None:
    raise RuntimeError("no head bone found in: " + ", ".join(bones))

# ---------------------------------------------------------------- 4. assets

log("adding assets")


def asset_path(subdir, fname):
    p = AssetService.find_asset_absolute_path(fname, asset_subdir=subdir)
    if not p:
        raise RuntimeError(f"asset not found: {subdir}/{fname}")
    return p


EYES = HumanService.add_mhclo_asset(asset_path("eyes", "low-poly.mhclo"), HUMAN, asset_type="Eyes")
LASHES = HumanService.add_mhclo_asset(asset_path("eyelashes", "eyelashes01.mhclo"), HUMAN, asset_type="Eyelashes")
BROWS = [HumanService.add_mhclo_asset(asset_path("eyebrows", f"eyebrow00{i}.mhclo"), HUMAN, asset_type="Eyebrows") for i in (1, 2, 3)]
HAIRS = [HumanService.add_mhclo_asset(asset_path("hair", f"short0{i}.mhclo"), HUMAN, asset_type="Hair") for i in (1, 2, 3, 4)]

for i, b in enumerate(BROWS, 1):
    b.name = f"Eyebrows_0{i}"
    b.data.name = b.name
for i, h in enumerate(HAIRS, 1):
    h.name = f"Hair_short0{i}"
    h.data.name = h.name
LASHES.name = "Lashes"
LASHES.data.name = "Lashes"
EYES.name = "Eye_tmp"

# Split the eye mesh into Eye_L / Eye_R (the renderer swaps each eye's material).
bpy.context.view_layer.objects.active = EYES
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.mesh.separate(type="LOOSE")
bpy.ops.object.mode_set(mode="OBJECT")
eye_parts = [o for o in bpy.data.objects if o.type == "MESH" and o.name.startswith("Eye_tmp")]
if len(eye_parts) < 2:
    # Not loose parts (a bridge joins them): split at the centre line instead.
    bpy.context.view_layer.objects.active = EYES
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bm = bmesh.from_edit_mesh(EYES.data)
    mid = sum(v.co.x for v in bm.verts) / len(bm.verts)
    for v in bm.verts:
        v.select = v.co.x > mid + 0.001
    bm.select_flush_mode()
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    eye_parts = [o for o in bpy.data.objects if o.type == "MESH" and o.name.startswith("Eye_tmp")]
if len(eye_parts) < 2:
    raise RuntimeError("could not split eyes: " + str([o.name for o in eye_parts]))
eye_parts = sorted(eye_parts, key=lambda o: min(v.co.x for v in o.data.vertices))
eye_parts[0].name = "Eye_L"
eye_parts[1].name = "Eye_R"
for o in eye_parts[:2]:
    o.data.name = o.name
for o in eye_parts[2:]:
    bpy.data.objects.remove(o, do_unlink=True)

# The renderer looks for the material swap by these object names on ALL meshes:
for o in [EYES] + eye_parts:
    o.show_instancer_for_viewport = False

log("assets on")

# The helpers did their job (bone positions, asset weight interpolation); now the visible
# mesh is what ships — glTF export would otherwise show the hidden eyeball/teeth/genital geometry.
remove_masks_only(HUMAN)

# Alpha textures (lashes, brows, hair strands) must blend, not render as opaque black cards.
for mat in bpy.data.materials:
    if mat.node_tree and not mat.name.startswith("LIB_") and mat.name not in ("Briefs",):
        img = None
        for n in mat.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image:
                img = n.image
                break
        if img and img.channels == 4:
            mat.blend_method = "BLEND"
            mat.shadow_method = "CLIP"
            log("alpha material:", mat.name)

# ---------------------------------------------------------------- 5. skin

log("applying skin")
HumanService.set_character_skin(asset_path("skins", "young_caucasian_male.mhmat"), HUMAN, skin_type="MAKESKIN")
# The body material must be named "Skin" and be the ONLY slot: the look editor swaps the whole
# material of a mesh (multi-slot meshes would keep their region materials).
for slot in HUMAN.material_slots:
    if slot.material:
        slot.material.name = "Skin"
        break
mesh = HUMAN.data
keep = mesh.materials[:1]
for poly in mesh.polygons:
    poly.material_index = 0
for m in mesh.materials[1:]:
    bpy.data.materials.remove(m)
mesh.materials.clear()
for m in keep:
    mesh.materials.append(m)

# Trim skin textures to phone size.
for img in bpy.data.images:
    if img.filepath and any(k in img.filepath.lower() for k in ("lightskinned", "darkskinned")):
        if img.size[0] > MAXTEX or img.size[1] > MAXTEX:
            log("resizing", img.name, img.size[:])
            img.scale(MAXTEX, MAXTEX)

# ---------------------------------------------------------------- 6. briefs (modesty)

log("building briefs")
import bmesh  # noqa: E402

bpy.context.view_layer.objects.active = HUMAN
bpy.ops.object.mode_set(mode="EDIT")
bm = bmesh.from_edit_mesh(HUMAN.data)
for v in bm.verts:
    p = v.co
    v.select = 0.72 <= p.z <= 1.02 and abs(p.x) <= 0.16 and abs(p.y) <= 0.16
bm.select_flush_mode()
bpy.ops.mesh.duplicate_move()
bpy.ops.mesh.separate(type="SELECTED")
bpy.ops.object.mode_set(mode="OBJECT")
candidates = [o for o in bpy.data.objects if o.name.startswith("Body.")]
if len(candidates) != 1:
    raise RuntimeError("expected one briefs mesh, got " + str([o.name for o in candidates]))
briefs = candidates[0]
briefs.name = "Briefs"

# Push the shorts slightly outward along normals so they sit outside the skin.
bpy.context.view_layer.objects.active = briefs
bpy.ops.object.mode_set(mode="EDIT")
bm2 = bmesh.from_edit_mesh(briefs.data)
for v in bm2.verts:
    v.co += v.normal * 0.004
bmesh.update_edit_mesh(briefs.data)
bpy.ops.object.mode_set(mode="OBJECT")
# The separated mesh keeps the body's vertex groups (with weights); skin it with the same rig.
bpy.ops.object.modifier_add(type="ARMATURE")
briefs.modifiers[-1].object = RIG
mat = bpy.data.materials.new("Briefs")
mat.use_nodes = True
bsdf = mat.node_tree.nodes["Principled BSDF"]
bsdf.inputs["Base Color"].default_value = (0.045, 0.055, 0.08, 1.0)
bsdf.inputs["Roughness"].default_value = 0.9
briefs.data.materials.clear()
briefs.data.materials.append(mat)
log("briefs on")

# ---------------------------------------------------------------- 7. material library (the look editor)

log("material library")
MakeSkinMaterial = dynamic_import("mpfb.entities.material.makeskinmaterial", "MakeSkinMaterial")


def mhmat_values(path):
    m = MakeSkinMaterial()
    m.populate_from_mhmat(path)
    return {k: m.get_value(k) for k in ("diffuseTexture", "normalmapTexture")}


def material_from_mhmat(path, name, roughness=0.62):
    values = mhmat_values(path)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = roughness
    if values.get("diffuseTexture"):
        img = bpy.data.images.load(values["diffuseTexture"])
        if img.size[0] > MAXTEX:
            img.scale(MAXTEX, MAXTEX)
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if values.get("normalmapTexture"):
        nimg = bpy.data.images.load(values["normalmapTexture"])
        if nimg.size[0] > MAXTEX:
            nimg.scale(MAXTEX, MAXTEX)
        ntex = nt.nodes.new("ShaderNodeTexImage")
        ntex.image = nimg
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def tinted_copy(source, name, mult, roughness=None):
    """A copy of a material whose diffuse is multiplied by `mult` (RGB only; alpha kept)."""
    import numpy as np
    m = source.copy()
    m.name = name
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if not bsdf:
        for n in nt.nodes:
            if n.type == "BSDF_PRINCIPLED":
                bsdf = n
    for n in nt.nodes:
        if n.type == "TEX_IMAGE" and n.image:
            src = n.image
            if src.size[0] > MAXTEX:
                src.scale(MAXTEX, MAXTEX)
            new = bpy.data.images.new(f"{name}.diffuse", src.size[0], src.size[1])
            px = np.array(src.pixels[:], dtype=numpy_float).reshape(-1, 4)
            px[:, 0] = np.clip(px[:, 0] * mult[0], 0, 1)
            px[:, 1] = np.clip(px[:, 1] * mult[1], 0, 1)
            px[:, 2] = np.clip(px[:, 2] * mult[2], 0, 1)
            new.pixels = px.ravel().tolist()
            n.image = new
            break
    if roughness is not None and bsdf:
        bsdf.inputs["Roughness"].default_value = roughness
    return m


body_skin = HUMAN.material_slots[0].material
skin_mats = {
    "Light": body_skin.copy(),
    "Tan": tinted_copy(body_skin, "LIB_Skin_Tan", (1.06, 0.94, 0.82)),
    "Dark": material_from_mhmat(asset_path("skins", "young_african_male.mhmat"), "LIB_Skin_Dark", roughness=0.66),
    "Old": tinted_copy(body_skin, "LIB_Skin_Old", (0.93, 0.90, 0.86), roughness=0.78),
    "Tired": tinted_copy(body_skin, "LIB_Skin_Tired", (0.88, 0.89, 0.92), roughness=0.8),
}
skin_mats["Light"].name = "LIB_Skin_Light"
eye_mats = {}
for key, mh in {"Brown": "brown", "Brownlight": "brownlight", "Blue": "blue", "Green": "green", "Grey": "grey"}.items():
    eye_mats[key] = material_from_mhmat(
        os.path.join(ASSETS, "eyes", "materials", mh + ".mhmat"), f"LIB_Eye_{key}", roughness=0.3)

TEXDIR = os.path.join(OUT_DIR, "tex")
os.makedirs(TEXDIR, exist_ok=True)

def jpeg_on_disk(img):
    """The exporter copies existing files verbatim; in-memory images become huge PNGs."""
    if max(img.size) > MAXTEX:
        img.scale(*[MAXTEX if d > MAXTEX else d for d in img.size])
    out = os.path.join(TEXDIR, img.name.replace(" ", "_") + ".jpg")
    settings = bpy.context.scene.render.image_settings
    settings.file_format = "JPEG"
    settings.quality = 85
    settings.color_mode = "RGB"
    img.save_render(out)
    img.filepath = out
    img.file_format = "JPEG"
    return out

# The dummies: tiny planes inside the torso. The renderer reads any material on an object
# whose name starts with "LIB_" and offers it in the look editor.
import mathutils  # noqa: E402

lib_objs = []
def lib_plane(name, material):
    bpy.ops.mesh.primitive_plane_add(size=0.01, location=(0.0, 0.0, 0.55 + 0.02 * len(lib_objs)))
    o = bpy.context.active_object
    o.name = name
    o.data.materials.clear()
    o.data.materials.append(material)
    lib_objs.append(o)

for key, m in skin_mats.items():
    lib_plane(f"LIB_Skin_{key}", m)
for key, m in eye_mats.items():
    lib_plane(f"LIB_Eye_{key}", m)
log("lib:", len(lib_objs))

def texture_nodes(nodes):
    for n in nodes:
        if n.type == "TEX_IMAGE":
            yield n
        if hasattr(n, "node_tree"):
            yield from texture_nodes(n.node_tree.nodes)

seen = set()
for o in bpy.context.scene.objects:
    if o.type == "MESH":
        for slot in o.material_slots:
            if slot.material and slot.material.node_tree:
                for n in texture_nodes(slot.material.node_tree.nodes):
                    if n.image and n.image.name_full not in seen:
                        seen.add(n.image.name_full)
                        jpeg_on_disk(n.image)
log("textures written to", TEXDIR, len(seen))
for o in bpy.context.scene.objects:
    if o.type == "MESH":
        for slot in o.material_slots:
            if slot.material and slot.material.node_tree:
                for n in texture_nodes(slot.material.node_tree.nodes):
                    if n.type == "TEX_IMAGE" and n.image:
                        log("TEXREF", o.name, "|", slot.material.name, "|", n.image.name_full, "|", n.image.filepath)
log("ALL IMAGES:")
for img in bpy.data.images:
    log("IMGDB", img.name_full, "|", img.filepath, "|", list(img.size))

# ---------------------------------------------------------------- 8. posture morphs (bone poses -> shape keys)

log("posture morphs")


def zero_all_keys():
    kb = HUMAN.data.shape_keys.key_blocks if HUMAN.data.shape_keys else []
    for k in kb:
        k.value = 0.0


def posture_morph(name, rotations):
    """rotations: {bone_name: (rx, ry, rz in degrees)} applied in pose mode, then the deformed
    mesh is captured as a shape key."""
    zero_all_keys()
    for pb in RIG.pose.bones:
        if pb.rotation_mode != 'XYZ':
            pb.rotation_mode = 'XYZ'
        pb.rotation_euler = mathutils.Euler((0, 0, 0))
    for bone, (rx, ry, rz) in rotations.items():
        pb = RIG.pose.bones.get(bone)
        if pb is None:
            raise RuntimeError("posture bone not found: " + bone)
        pb.rotation_euler = mathutils.Euler((math.radians(rx), math.radians(ry), math.radians(rz)))
    bpy.context.view_layer.update()
    verts = evaluated_vertices(HUMAN)
    for pb in RIG.pose.bones:
        pb.rotation_euler = mathutils.Euler((0, 0, 0))
    bpy.context.view_layer.update()
    key = HUMAN.shape_key_add(name=name, from_mix=False)
    for i, v in enumerate(verts):
        key.data[i].co = v
    key.value = 0.0


spinename = [b.name for b in RIG.pose.bones if "spine" in b.name.lower() or "chest" in b.name.lower() or "upper" in b.name.lower()]
log("spine bones:", spinename)
spine_bones = sorted(spinename)
posture_morph("posture_slouch", {b: (6.0, 0, 0) for b in spine_bones if "up" not in b.lower()} |
              {("Head"): (8.0, 0, 0)})
posture_morph("posture_forward_head", {"Head": (12.0, 0, 0)})
posture_morph("posture_confident", {b: (-2.5, 0, 0) for b in spine_bones} | {"Head": (-3.0, 0, 0)})

# ---------------------------------------------------------------- 9. animations (Idle + Blink)

log("animations")
FPS = 24


def stash_action(obj, action):
    ad = obj.animation_data or obj.animation_data_create()
    ad.action = action
    track = ad.nla_tracks.new()
    track.name = action.name
    track.strips.new(action.name, int(action.frame_range[0]), action)
    ad.action = None


# Blink: 0 -> 1 -> 0 on exp_blink
blink = bpy.data.actions.new("Blink")
fc = blink.fcurves.new('key_blocks["exp_blink"].value')
fc.keyframe_points.add(3)
fc.keyframe_points[0].co = (1, 0.0)
fc.keyframe_points[1].co = (3, 1.0)
fc.keyframe_points[2].co = (5, 0.0)
for kp in fc.keyframe_points:
    kp.interpolation = 'BEZIER'
keys_ad = HUMAN.data.shape_keys.animation_data_create()
stash_action(HUMAN.data.shape_keys, blink)

# Idle: a calm breathing sway on the spine + head (a loop).
idle = bpy.data.actions.new("Idle")
bones = [b for b in ("spine", "spine-1", "spine-2", "spine1", "spine2", "chest", "upper_spine") if b in RIG.pose.bones]
if not bones:
    bones = [RIG.pose.bones[0].name]
for bone in bones:
    for (path, amp, phase) in (("rotation_euler", 1.4, 0.0),):
        fc = idle.fcurves.new(f'pose.bones["{bone}"].{path}[0]')
        fc.keyframe_points.add(5)
        frames = [(1, 0.0), (24, math.radians(amp) * 0.6), (48, 0.0), (72, math.radians(-amp) * 0.4), (96, 0.0)]
        for i, (f, v) in enumerate(frames):
            fc.keyframe_points[i].co = (f, v)
if "Head" in RIG.pose.bones:
    fc = idle.fcurves.new('pose.bones["Head"].rotation_euler[2]')
    fc.keyframe_points.add(3)
    for i, (f, v) in enumerate([(1, math.radians(1.2)), (48, math.radians(-1.2)), (96, math.radians(1.2))]):
        fc.keyframe_points[i].co = (f, v)
idle.use_cyclic = True if hasattr(idle, "use_cyclic") else False
stash_action(RIG, idle)

# ---------------------------------------------------------------- 10. root + export

log("tidying for export")
# The short04 hair imports as many loose pieces: keep them under the one wardrobe object so the
# app's look editor can show/hide the whole style at once.
for hair in [o for o in bpy.data.objects if o.name.startswith("Hair_short")]:
    base = hair.name[:12]  # Hair_short0N
    for piece in [o for o in bpy.data.objects if o.name.startswith(base + ".")]:
        piece.parent = hair
        piece.name = piece.name.replace("Hair_short", "hair_part_short").replace(".", "_")
        piece.data.name = piece.name
# Factory scene objects must not ship.
for name in ("Cube", "Light", "Camera"):
    o = bpy.data.objects.get(name)
    if o:
        bpy.data.objects.remove(o, do_unlink=True)
HUMAN.data.name = "Body"
briefs.data.name = "Briefs"
log("exporting")
root = bpy.data.objects.new("AvatarRoot", None)
bpy.context.scene.collection.objects.link(root)
for o in [RIG, HUMAN, briefs] + [x for x in bpy.data.objects if x.name.startswith(("Eye_", "Hair_", "Eyebrows_", "Lashes", "LIB_"))]:
    if o.parent is None:
        o.parent = root

export_objects = [root] + [o for o in bpy.context.scene.objects if o != root]
for o in export_objects:
    o.select_set(True)
bpy.context.view_layer.objects.active = HUMAN
log("export objects:", len(export_objects), [o.name for o in export_objects][:6], "...")

os.makedirs(OUT_DIR, exist_ok=True)
out = os.path.join(OUT_DIR, "SelfDev_Avatar_Male_v1.glb")
bpy.ops.export_scene.gltf(
    filepath=out,
    use_selection=True,
    export_format="GLB",
    export_materials="EXPORT",
    export_image_format="WEBP",
    export_jpeg_quality=85,
    export_animations=True,
    export_animation_mode="ACTIONS",
    export_morph=True,
    export_morph_normal=False,
    export_skins=True,
    export_apply=False,
    export_extras=True,
)
log("written", out, os.path.getsize(out), "bytes")

# The catalog the renderer shows on the page
catalog = []
CAT = {
    "muscle": ("muscle_bulk", "muscle_upper", "muscle_lower", "muscle_chest", "muscle_back", "muscle_shoulders", "muscle_arms", "muscle_forearms", "muscle_neck", "muscle_abs", "muscle_thighs", "muscle_glutes", "muscle_calves", "muscle_loss"),
    "fat": ("body_fat", "belly_fat", "love_handles", "chest_fat", "hip_fat", "thigh_fat", "face_fat", "double_chin", "weight_loss"),
    "posture": ("posture_slouch", "posture_forward_head", "posture_confident", "shoulders_wider", "chest_broader", "shoulders_narrower", "waist_thinner"),
    "face": ("age_older", "face_younger", "face_gaunt", "eye_bags", "condition_exhausted", "condition_dehydrated"),
    "expression": ("exp_blink", "exp_mouth_open", "exp_mouth_part", "exp_smile_open", "mouth_frown", "emo_happy", "emo_sad", "emo_tired", "emo_focused", "emo_effort"),
}
for cat, names in CAT.items():
    for n in names:
        catalog.append({"name": n, "category": cat, "min": 0, "max": 1})
with open(os.path.join(OUT_DIR, "catalog.json"), "w") as f:
    json.dump({"morphs": catalog}, f, indent=1)
log("catalog:", len(catalog))
log("DONE")
