/**
 * The figure shown until the model file is present: a smooth "clay" body built from metaballs
 * (three's MarchingCubes), so shoulders, chest and limbs flow into each other like a real body
 * instead of a stack of boxes. The same state drives its proportions — muscle per body part, fat
 * and where it sits, weight loss, posture — and its face (eyes, lids, brows, mouth) follows the
 * mood and the coach's speech. The body field is rebuilt only when the state changes (and a few
 * times during a transition), never every frame.
 */
import type * as THREE from 'three';
import type { AvatarLook, Mood, SkinKey } from './engine';

type THREE_NS = typeof import('three');
type TGroup = import('three').Group;
type TMesh = import('three').Mesh<import('three').BufferGeometry, import('three').Material | import('three').Material[]>;
type TStdMat = import('three').MeshStandardMaterial;
type TMarchingCubes = import('three/addons/objects/MarchingCubes.js').MarchingCubes;
type TMarchingCubesCtor = typeof import('three/addons/objects/MarchingCubes.js').MarchingCubes;

interface Ball {
  x: number;
  y: number;
  z: number;
  r: number;
}

/** Field isolation of the MarchingCubes addon. */
const FIELD_ISOLATION = 80;
/** Higher = balls blend only where they really overlap (limbs stay distinct). */
const FIELD_SUBTRACT = 40;
/** Body field: a cube of this side (metres) around the figure; resolution follows the device. */
const BODY_FIELD = 1.72;
const HEAD_FIELD = 0.36;
/** The mouth's arc (radians). */
const SMILE_ARC = Math.PI * 0.8;

/** Pure: the body's balls for a state (metres, y up, face toward +z). Exported for tests. */
export function bodyBallsFor(s: Record<string, number>): Ball[] {
  const g = (k: string) => s[k] || 0;
  const bulk = g('muscle_bulk');
  const loss = g('muscle_loss');
  const thin = g('weight_loss');
  const fat = g('body_fat');
  const muscle = (part: string) => Math.min(1.4, (bulk * 0.5 + g(part) * 0.6) * (1 - loss * 0.5));
  const shrink = 1 - thin * 0.25;
  const L = (r: number) => r * shrink;
  const out: Ball[] = [];
  const add = (x: number, y: number, z: number, r: number) => out.push({ x, y, z, r });
  const chain = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r0: number, r1: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      add(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t, r0 + (r1 - r0) * t);
    }
  };
  const slouch = g('posture_slouch');
  const forward = g('posture_forward_head');
  const confident = g('posture_confident');
  const shoulderX = 0.19 + muscle('muscle_shoulders') * 0.03 + g('shoulders_wider') * 0.03 - g('shoulders_narrower') * 0.02;
  // Thick arms hang further out so they never fuse with the torso.
  const armOut = fat * 0.045 + g('love_handles') * 0.02 + (muscle('muscle_arms') + muscle('muscle_shoulders')) * 0.035;
  const thighR = 1 + muscle('muscle_thighs') * 0.3 + g('thigh_fat') * 0.35;
  const armR = 1 + muscle('muscle_arms') * 0.4;
  const foreR = 1 + muscle('muscle_forearms') * 0.35 + muscle('muscle_arms') * 0.15;
  const upperZ = slouch * 0.03 - confident * 0.015;
  for (const side of [-1, 1]) {
    const X = (v: number) => side * v;
    // Feet (heel, sole, toes), ankle
    add(X(0.11), 0.035, -0.03, L(0.04));
    add(X(0.11), 0.03, 0.03, L(0.042));
    add(X(0.11), 0.03, 0.09, L(0.038));
    add(X(0.11), 0.09, 0.0, L(0.036));
    // Calves (bulge at the back), knee
    chain(X(0.11), 0.1, -0.005, X(0.11), 0.52, 0, L(0.04), L(0.048), 6);
    add(X(0.11), 0.36, -0.02, L(0.055 * (1 + muscle('muscle_calves') * 0.35)));
    add(X(0.11), 0.54, 0.01, L(0.048));
    // Thighs, glutes, hips
    chain(X(0.118), 0.58, 0, X(0.105), 0.94, 0, L(0.068 * thighR), L(0.085 * thighR), 5);
    add(X(0.08), 0.95, -0.05, L(0.095 * (1 + muscle('muscle_glutes') * 0.3 + g('hip_fat') * 0.25)));
    add(X(0.115), 1.03, 0, L(0.055 + g('love_handles') * 0.04 + fat * 0.02));
    // Shoulder, upper arm (bicep bulge), forearm, hand
    add(X(shoulderX), 1.5 + confident * 0.01, upperZ, L(0.064 * (1 + muscle('muscle_shoulders') * 0.35)));
    chain(X(shoulderX + 0.02), 1.46, upperZ, X(0.25 + armOut), 1.18, 0.02 + upperZ, L(0.052 * armR), L(0.046 * armR), 4);
    add(X(0.24 + armOut), 1.32, 0.015 + upperZ, L(0.046 * (1 + muscle('muscle_arms') * 0.5)));
    chain(X(0.26 + armOut), 1.12, 0.03, X(0.28 + armOut), 0.9, 0.04, L(0.048 * foreR), L(0.04 * foreR), 4);
    add(X(0.285 + armOut), 0.85, 0.04, L(0.04));
    add(X(0.29 + armOut), 0.8, 0.045, L(0.04));
    add(X(0.29 + armOut), 0.75, 0.045, L(0.034));
  }
  // Pelvis, abdomen (belly pushes forward), waist
  add(0, 0.98, 0, L(0.12 + g('hip_fat') * 0.02));
  const belly = g('belly_fat');
  add(0, 1.1, belly * 0.04, L(0.105 * (1 + fat * 0.3 + belly * 0.45)));
  add(0, 1.22, belly * 0.03, L(0.105 * (1 + fat * 0.25 + belly * 0.3)));
  // Abs: small bumps that only show when the waist is lean and trained.
  // (always present so the ball count never changes — a zero radius is skipped by the field)
  const abs = Math.min(1, muscle('muscle_abs') * (1 - fat));
  for (const [y, w] of [
    [1.21, 0.034],
    [1.14, 0.034],
    [1.07, 0.028],
  ]) {
    for (const side of [-1, 1]) add(side * w, y, 0.085 + belly * 0.03, L(0.024 * abs));
  }
  // Chest, upper chest, traps, neck (all pulled forward a little by a slouch)
  const chest = muscle('muscle_chest');
  for (const side of [-1, 1]) add(side * 0.065, 1.36, 0.015 + chest * 0.02 + upperZ, L(0.105 * (1 + chest * 0.3 + g('chest_fat') * 0.3)));
  add(0, 1.44, upperZ, L(0.1 * (1 + chest * 0.15)));
  for (const side of [-1, 1]) add(side * 0.06, 1.55 - slouch * 0.01, -0.01 + upperZ, L(0.055 * (1 + muscle('muscle_neck') * 0.3 + g('muscle_back') * 0.2)));
  add(0, 1.6, upperZ + slouch * 0.02, L(0.054));
  add(0, 1.66, upperZ + slouch * 0.03 + forward * 0.02, L(0.05));
  return out;
}

/** Pure: the head's balls for a state (metres, head-local, face toward +z). Exported for tests. */
export function headBallsFor(s: Record<string, number>): Ball[] {
  const g = (k: string) => s[k] || 0;
  const faceFat = g('face_fat') + g('double_chin') * 0.5;
  const gaunt = g('face_gaunt');
  const cheek = 0.045 * (1 + faceFat * 0.35 - gaunt * 0.3);
  const jaw = 0.048 * (1 + g('double_chin') * 0.2 + faceFat * 0.15);
  const out: Ball[] = [];
  const add = (x: number, y: number, z: number, r: number) => out.push({ x, y, z, r });
  add(0, 0.02, -0.012, 0.1);
  add(0, 0.05, 0.03, 0.07);
  for (const side of [-1, 1]) {
    add(side * 0.035, 0.036, 0.08, 0.025);
    add(side * 0.062, -0.02, 0.045, cheek);
    add(side * 0.05, -0.065, 0.03, jaw);
    add(side * 0.1, 0.0, -0.012, 0.024);
  }
  add(0, -0.092, 0.06, 0.032);
  add(0, -0.055, 0.05, 0.043);
  add(0, -0.022, 0.098, 0.012);
  add(0, -0.04, 0.094, 0.009);
  add(0, -0.112, 0.03, 0.03 * g('double_chin'));
  return out;
}

export class FallbackRig {
  group: TGroup;
  private T: THREE_NS;
  private MC: TMarchingCubesCtor;
  private body: TMarchingCubes;
  private headField: TMarchingCubes;
  private head: TGroup;
  private skinMat: TStdMat;
  private headSkinMat: TStdMat;
  private hair: TMesh;
  private hairBack: TMesh;
  private eyeL: TGroup;
  private eyeR: TGroup;
  private browL: TMesh;
  private browR: TMesh;
  private lidL: TMesh;
  private lidR: TMesh;
  private irisMat: TStdMat;
  private mouthLine: TMesh;
  private mouthArc: TMesh;
  private mouthOpen: TMesh;
  private state: Record<string, number> = {};
  private balls: Ball[] = [];
  private headBalls: Ball[] = [];
  private transition: { t: number; seconds: number; from: Ball[]; to: Ball[]; fromHead: Ball[]; toHead: Ball[] } | null = null;
  private lastBuild = 0;
  private blinkTimer = 1.5;
  private blinkPhase = -1;
  private lids: TMesh[] = [];

  constructor(THREE: THREE_NS, MC: TMarchingCubesCtor, lowPower: boolean) {
    this.T = THREE;
    this.MC = MC;
    const skin = new THREE.MeshStandardMaterial({ color: 0xd9a884, roughness: 0.6, metalness: 0 });
    // Shorts are painted in the shader (by height and distance from the centre line) so they
    // follow the body exactly without a second surface.
    skin.onBeforeCompile = (shader) => {
      shader.uniforms.uShorts = { value: new THREE.Color(0x1f2a37) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCorePos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCorePos = (modelMatrix * vec4(position, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCorePos;\nuniform vec3 uShorts;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            float inX = 1.0 - smoothstep(0.21, 0.25, abs(vCorePos.x));
            float inY = smoothstep(0.7, 0.72, vCorePos.y) * (1.0 - smoothstep(0.99, 1.01, vCorePos.y));
            diffuseColor.rgb = mix(diffuseColor.rgb, uShorts, inX * inY);
          }`
        );
    };
    this.skinMat = skin;
    this.headSkinMat = new THREE.MeshStandardMaterial({ color: 0xd9a884, roughness: 0.6, metalness: 0 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a1d16, roughness: 0.85 });
    const browMat = new THREE.MeshStandardMaterial({ color: 0x4a3326, roughness: 0.85 });
    this.irisMat = new THREE.MeshStandardMaterial({ color: 0x3b2a20, roughness: 0.3 });
    const sclera = new THREE.MeshStandardMaterial({ color: 0xf4efe9, roughness: 0.35 });
    const g = new THREE.Group();
    this.group = g;

    // --- body field ---
    this.body = new MC(lowPower ? 56 : 72, skin, false, false, 60000);
    this.body.scale.setScalar(BODY_FIELD / 2);
    this.body.position.y = BODY_FIELD / 2;
    this.body.isolation = FIELD_ISOLATION;
    this.body.frustumCulled = false;
    g.add(this.body);

    // --- head field (its own small cube: fine cells for the face, free to nod and tilt) ---
    this.head = new THREE.Group();
    this.head.position.set(0, 1.72, 0);
    g.add(this.head);
    this.headField = new MC(48, this.headSkinMat, false, false, 20000);
    this.headField.scale.setScalar(HEAD_FIELD / 2);
    this.headField.isolation = FIELD_ISOLATION;
    this.headField.frustumCulled = false;
    this.head.add(this.headField);

    // --- face ---
    const eye = (x: number) => {
      const e = new THREE.Group();
      e.position.set(x, 0.02, 0.084);
      e.add(new THREE.Mesh(new THREE.SphereGeometry(0.02, 20, 16), sclera));
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0095, 16, 12), this.irisMat);
      iris.position.set(0, 0, 0.0145);
      e.add(iris);
      const lid = new THREE.Mesh(new THREE.SphereGeometry(0.0215, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), this.headSkinMat);
      lid.rotation.x = 0.15;
      e.add(lid);
      this.head.add(e);
      return { lid, group: e };
    };
    const left = eye(-0.04);
    const right = eye(0.04);
    this.lidL = left.lid;
    this.lidR = right.lid;
    this.eyeL = left.group;
    this.eyeR = right.group;
    this.lids = [this.lidL, this.lidR];
    const brow = (x: number) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.008, 0.012), browMat);
      b.position.set(x, 0.06, 0.104);
      b.rotation.z = x < 0 ? 0.06 : -0.06;
      this.head.add(b);
      return b;
    };
    this.browL = brow(-0.042);
    this.browR = brow(0.042);
    this.mouthLine = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.007, 0.012), dark);
    this.mouthLine.position.set(0, -0.072, 0.102);
    this.head.add(this.mouthLine);
    this.mouthArc = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0036, 8, 24, SMILE_ARC), dark);
    this.mouthArc.position.set(0, -0.074, 0.102);
    this.mouthArc.rotation.z = -Math.PI / 2 - SMILE_ARC / 2;
    this.head.add(this.mouthArc);
    this.mouthOpen = new THREE.Mesh(new THREE.SphereGeometry(0.016, 16, 12), dark);
    this.mouthOpen.position.set(0, -0.072, 0.098);
    this.mouthOpen.scale.set(1.3, 0.4, 0.5);
    this.head.add(this.mouthOpen);

    // --- hair (a cap on the skull; the style changes its height) ---
    this.hair = new THREE.Mesh(new THREE.SphereGeometry(0.117, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), dark);
    this.hair.position.set(0, 0.045, -0.022);
    this.head.add(this.hair);
    this.hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.117, 32, 16, Math.PI, Math.PI, 0, Math.PI * 0.62), dark);
    this.hairBack.position.copy(this.hair.position);
    this.head.add(this.hairBack);

    // --- contact shadow under the feet ---
    const cnv = document.createElement('canvas');
    cnv.width = cnv.height = 128;
    const ctx = cnv.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
      grad.addColorStop(0, 'rgba(0,0,0,0.42)');
      grad.addColorStop(0.55, 'rgba(0,0,0,0.16)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
    }
    const tex = new THREE.CanvasTexture(cnv);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.5), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, 0.004, 0.02);
    g.add(shadow);
  }

  setLook(look: AvatarLook, immediate: boolean) {
    void immediate;
    const tones: Record<SkinKey, number> = { Light: 0xd9a884, Tan: 0xb97d56, Dark: 0x6b4330, Old: 0xcdb9a5, Tired: 0xc9c0b8 };
    const tone = tones[look.skin] ?? 0xd9a884;
    this.skinMat.color.setHex(tone);
    this.headSkinMat.color.setHex(tone);
    const eyes: Record<string, number> = { Brown: 0x3b2a20, Brownlight: 0x6b4a2e, Blue: 0x3d6b9a, Green: 0x3f7a4e, Grey: 0x6d7378 };
    this.irisMat.color.setHex(eyes[look.eyes] ?? 0x3b2a20);
    this.hair.visible = look.hair !== 'bald';
    this.hairBack.visible = look.hair !== 'bald';
    // [cap height (theta), back length (theta), vertical squash, lift]
    const params: Record<string, [number, number, number, number]> = {
      short01: [Math.PI * 0.42, Math.PI * 0.62, 1, 0.045],
      short02: [Math.PI * 0.5, Math.PI * 0.72, 1.05, 0.03],
      short03: [Math.PI * 0.36, Math.PI * 0.58, 1.28, 0.05],
      short04: [Math.PI * 0.46, Math.PI * 0.66, 0.96, 0.04],
    };
    const [theta, backTheta, squash, lift] = params[look.hair] || params.short01;
    this.hair.geometry.dispose();
    this.hair.geometry = new this.T.SphereGeometry(0.117, 32, 16, 0, Math.PI * 2, 0, theta);
    this.hair.scale.set(1, squash, 1);
    this.hair.position.set(0, lift, -0.022);
    this.hairBack.geometry.dispose();
    this.hairBack.geometry = new this.T.SphereGeometry(0.117, 32, 16, Math.PI, Math.PI, 0, backTheta);
    this.hairBack.scale.set(1, squash, 1);
    this.hairBack.position.copy(this.hair.position);
  }

  setState(state: Record<string, number>, seconds: number) {
    this.state = state;
    const to = bodyBallsFor(state);
    const toHead = headBallsFor(state);
    if (seconds <= 0 || !this.balls.length) {
      this.balls = to;
      this.headBalls = toHead;
      this.transition = null;
      this.rebuild();
      return;
    }
    this.transition = { t: 0, seconds, from: this.balls, to, fromHead: this.headBalls, toHead };
  }

  /** Writes a ball list into a field. `side` is the field cube's side in metres. */
  private fill(field: TMarchingCubes, balls: Ball[], side: number, lift: number) {
    field.reset();
    const k = FIELD_ISOLATION + FIELD_SUBTRACT;
    for (const b of balls) {
      const rn = b.r / side;
      field.addBall(b.x / side + 0.5, (b.y + lift) / side, b.z / side + 0.5, rn * rn * k, FIELD_SUBTRACT);
    }
    field.update();
  }

  private rebuild(balls = this.balls, headBalls = this.headBalls) {
    this.fill(this.body, balls, BODY_FIELD, 0);
    this.fill(this.headField, headBalls, HEAD_FIELD, HEAD_FIELD / 2);
    this.placeFace();
    this.lastBuild = performance.now();
  }

  /** The z of the head surface at (x, y) — scanned through the field, so features always sit on the skin. */
  private surfaceZ(x: number, y: number): number {
    const f = this.headField;
    const size = f.size;
    const gx = Math.min(size - 1, Math.max(0, Math.round((x / HEAD_FIELD + 0.5) * size)));
    const gy = Math.min(size - 1, Math.max(0, Math.round((y / HEAD_FIELD + 0.5) * size)));
    let hit = 0;
    for (let gz = Math.round(size / 2); gz < size - 1; gz++) {
      if (f.getCell(gx, gy, gz) >= FIELD_ISOLATION) hit = (gz / size) * HEAD_FIELD - HEAD_FIELD / 2;
    }
    return hit;
  }

  /** Eyes, brows and mouth are re-seated on the skin after every head rebuild. */
  private placeFace() {
    const eyeZ = this.surfaceZ(0.04, 0.02);
    this.eyeL.position.z = eyeZ - 0.009;
    this.eyeR.position.z = eyeZ - 0.009;
    const browZ = this.surfaceZ(0.042, 0.06);
    this.browL.position.z = browZ + 0.004;
    this.browR.position.z = browZ + 0.004;
    const mouthZ = this.surfaceZ(0, -0.072);
    this.mouthLine.position.z = mouthZ + 0.01;
    this.mouthArc.position.z = mouthZ + 0.01;
    this.mouthOpen.position.z = mouthZ - 0.002;
  }

  private static lerpBalls(from: Ball[], to: Ball[], t: number): Ball[] {
    const n = Math.max(from.length, to.length);
    const out: Ball[] = [];
    for (let i = 0; i < n; i++) {
      const a = from[Math.min(i, from.length - 1)] || { x: 0, y: 0, z: 0, r: 0.0001 };
      const b = to[Math.min(i, to.length - 1)] || a;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, r: a.r + (b.r - a.r) * t });
    }
    return out;
  }

  tick(dt: number, mood: Mood, talk: { talking: boolean; pulse?: number }, celebrating: boolean) {
    const now = performance.now();
    const s = this.state;
    // Body transition: the field is rebuilt a few times per second while the shape changes.
    if (this.transition) {
      this.transition.t += dt;
      const p = Math.min(1, this.transition.t / this.transition.seconds);
      const eased = 1 - Math.pow(1 - p, 3);
      if (p >= 1) {
        this.balls = this.transition.to;
        this.headBalls = this.transition.toHead;
        this.transition = null;
        this.rebuild();
      } else if (now - this.lastBuild > 90) {
        this.rebuild(FallbackRig.lerpBalls(this.transition.from, this.transition.to, eased), FallbackRig.lerpBalls(this.transition.fromHead, this.transition.toHead, eased));
      }
    }
    // Breathing and a tiny sway: the chest widens, the figure bobs half a centimetre.
    const breathe = 1 + Math.sin(now / 2600) * 0.008;
    this.body.scale.set((BODY_FIELD / 2) * breathe, BODY_FIELD / 2, (BODY_FIELD / 2) * (1 + (breathe - 1) * 0.6));
    this.group.position.y = Math.sin(now / 2600) * 0.004;
    // Head attitude: posture from the state, mood on top.
    const slouch = s.posture_slouch || 0;
    const forward = s.posture_forward_head || 0;
    const confident = s.posture_confident || 0;
    const k = Math.min(1, dt * 6);
    const tired = mood === 'tired' ? 0.16 : 0;
    const sad = mood === 'sad' ? 0.1 : 0;
    const nod = celebrating ? Math.sin(now / 90) * 0.12 : 0;
    const sway = Math.sin(now / 1250) * 0.03;
    const tilt = mood === 'sad' ? 0.12 : celebrating ? -0.1 : 0;
    this.head.position.y += (1.72 - slouch * 0.045 + confident * 0.015 - this.head.position.y) * k;
    this.head.position.z += (slouch * 0.07 + forward * 0.05 - confident * 0.02 - this.head.position.z) * k;
    this.head.rotation.x += (slouch * 0.22 + forward * 0.2 - confident * 0.04 + tired + sad + nod - this.head.rotation.x) * k;
    this.head.rotation.z += (sway * 0.3 + tilt - this.head.rotation.z) * k;
    this.head.rotation.y += (sway - this.head.rotation.y) * k;
    // Blink: every few seconds, a fast close/open.
    if (this.blinkPhase < 0) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkPhase = 0;
        this.blinkTimer = 2.2 + Math.random() * 3;
      }
    } else {
      this.blinkPhase += dt / 0.16;
      if (this.blinkPhase >= 1) this.blinkPhase = -1;
    }
    const eyeTired = mood === 'tired' || (s.emo_tired || 0) > 0.3;
    const open = eyeTired ? 0.55 : 1;
    const closed = this.blinkPhase >= 0 ? Math.sin(this.blinkPhase * Math.PI) : 0;
    const lidAngle = 0.15 + (1 - open) * 0.5 + closed * 1.2;
    for (const lid of this.lids) lid.rotation.x += (lidAngle - lid.rotation.x) * Math.min(1, dt * 30);
    // Brows and mouth follow the mood.
    const happy = mood === 'happy' || celebrating || (s.emo_happy || 0) > 0.3;
    const sadMood = mood === 'sad' || (s.emo_sad || 0) > 0.3;
    const browTilt = sadMood ? 0.32 : eyeTired ? 0.12 : happy ? 0.02 : 0.06;
    this.browL.rotation.z += (browTilt - this.browL.rotation.z) * k;
    this.browR.rotation.z += (-browTilt - this.browR.rotation.z) * k;
    const browY = eyeTired ? 0.049 : happy ? 0.06 : 0.056;
    this.browL.position.y += (browY - this.browL.position.y) * k;
    this.browR.position.y += (browY - this.browR.position.y) * k;
    const talking = Boolean(talk.talking);
    const openAmt = talking ? 0.3 + 0.7 * Math.abs(Math.sin(now / 95)) * (0.6 + 0.4 * (talk.pulse || 1)) : 0;
    this.mouthOpen.visible = openAmt > 0.05;
    this.mouthOpen.scale.y = 0.15 + openAmt * 0.9;
    this.mouthArc.visible = !this.mouthOpen.visible && (happy || sadMood);
    this.mouthLine.visible = !this.mouthOpen.visible && !this.mouthArc.visible;
    if (this.mouthArc.visible) {
      // A smile is an arc that opens upward, a frown one that opens downward.
      const target = (sadMood ? Math.PI / 2 : -Math.PI / 2) - SMILE_ARC / 2;
      this.mouthArc.rotation.z += (target - this.mouthArc.rotation.z) * k;
      this.mouthArc.position.y += ((sadMood ? -0.064 : -0.078) - this.mouthArc.position.y) * k;
    }
    if (this.mouthLine.visible) this.mouthLine.position.y += ((sadMood ? -0.074 : -0.072) - this.mouthLine.position.y) * k;
  }
}
