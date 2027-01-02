/**
 * v10: the avatar renderer — ONE WebGL renderer for the whole app.
 *
 * The same canvas is moved between whatever container is visible (the Home card or the Avatar
 * page), so the app never holds two WebGL contexts. three.js is loaded on demand, the model comes
 * from the app's own files (works offline, no CDN), and when the model file is not present a
 * smooth clay figure (metaballs, see fallbackRig.ts) takes its place so the feature still works.
 *
 * The model contract (SelfDev_Avatar_Male_v1.glb): the default scene with a `Head` bone, `Eye_L`
 * / `Eye_R` meshes, `Hair_short01…04` and `Eyebrows_01…03` in a wardrobe scene, a material library
 * scene with `LIB_Skin_*` / `LIB_Eye_*`, clips named `Idle` and `Blink`, and the morph catalog in
 * `asset.extras.morphs` (names like muscle_bulk, belly_fat, emo_happy…).
 */
import type * as THREE from 'three';
import { assetUrl } from '../assetUrl';
import { FallbackRig } from './fallbackRig';
import type { AvatarLook, BodyProfile, Mood, SkinKey } from './engine';

export type AvatarStatus = 'idle' | 'loading' | 'ready' | 'fallback' | 'error';
export type CameraPreset = 'front' | 'face' | 'threeQuarter' | 'back' | 'home';

export const AVATAR_MODEL_URL = assetUrl('/avatar/SelfDev_Avatar_Male_v1.glb');

type THREE_NS = typeof import('three');
type TMesh = import('three').Mesh<import('three').BufferGeometry, import('three').Material | import('three').Material[]>;
type TGroup = import('three').Group;
type TObject = import('three').Object3D;
type TGeometry = import('three').BufferGeometry;
type TMaterial = import('three').Material;
type TStdMat = import('three').MeshStandardMaterial;
type Listener = () => void;

const CAMERAS: Record<CameraPreset, [number, number, number, number, number, number]> = {
  front: [0, 1.02, 3.7, 0, 0.94, 0],
  face: [0.35, 1.62, 0.82, 0, 1.56, 0],
  threeQuarter: [2.3, 1.32, 2.7, 0, 0.96, 0],
  back: [0, 1.02, -3.7, 0, 0.94, 0],
  /** Home card: closer, a touch from the side, the whole figure just inside the short canvas. */
  home: [2.9, 1.45, 4.6, 0, 0.86, 0],
};

/**
 * A glTF weights animation drives EVERY morph of a node: three.js hands it over as one track per
 * morph index (`Body.morphTargetInfluences[12]`), or as one combined `morphTargetInfluences`
 * track. This keeps only the tracks whose morph matches `keep` — e.g. only the blink morph for
 * the Blink clip, so playing it cannot zero out the coach's morphs. `resolve` maps a node name
 * and morph index to the morph's name (null when unknown). Pure, so it can be unit-tested.
 */
export function selectMorphTracks(
  tracks: ReadonlyArray<{ name: string }>,
  resolve: (nodeName: string, morphIndex: number) => string | null,
  keep: RegExp
): Array<{ name: string }> {
  const out: Array<{ name: string }> = [];
  for (const track of tracks) {
    const perIndex = track.name.match(/^(.*)\.morphTargetInfluences\[(\d+)\]$/);
    if (perIndex) {
      const morph = resolve(perIndex[1], Number(perIndex[2]));
      if (morph && keep.test(morph)) out.push(track);
      continue;
    }
    const combined = track.name.match(/^(.*)\.morphTargetInfluences$/);
    if (combined) {
      // A combined track cannot be proven safe without splitting; skipping it means no blink
      // rather than a blink that zeroes the coach's morphs.
      continue;
    }
    if (keep.test(track.name)) out.push(track);
  }
  return out;
}

/** Low-end phones: fewer pixels, no antialiasing, 24 fps cap. */
export function avatarQuality(): { lowPower: boolean; maxDpr: number; fps: number } {
  if (typeof navigator === 'undefined') return { lowPower: false, maxDpr: 2, fps: 30 };
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 4;
  const lowPower = cores <= 4 || memory <= 3;
  return { lowPower, maxDpr: lowPower ? 1.25 : Math.min(2, window.devicePixelRatio || 1), fps: lowPower ? 24 : 30 };
}

interface TalkLayer {
  talking: boolean;
  pulse: number;
}

export class AvatarRenderer {
  private static instance: AvatarRenderer | null = null;
  static shared(): AvatarRenderer {
    if (!AvatarRenderer.instance) AvatarRenderer.instance = new AvatarRenderer();
    return AvatarRenderer.instance;
  }

  status: AvatarStatus = 'idle';
  readonly canvas: HTMLCanvasElement;
  /** True when the real model is loaded; false for the built-in clay figure. */
  modelLoaded = false;
  error: string | null = null;
  catalogNames = new Set<string>();
  /** How many vertices / morph targets the model has (for the "model" info line). */
  modelInfo = '';

  private listeners = new Set<Listener>();
  private container: HTMLElement | null = null;
  private resizeObs: ResizeObserver | null = null;
  private raf = 0;
  private lastFrame = 0;
  private T: THREE_NS | null = null;
  private renderer: import('three').WebGLRenderer | null = null;
  private scene: import('three').Scene | null = null;
  private camera: import('three').PerspectiveCamera | null = null;
  private controls: import('three/addons/controls/OrbitControls.js').OrbitControls | null = null;
  private mixer: import('three').AnimationMixer | null = null;
  private blinkAction: import('three').AnimationAction | null = null;
  private idleAction: import('three').AnimationAction | null = null;
  private root: TObject | null = null;
  private head: TObject | null = null;
  private morphMeshes: TMesh[] = [];
  private materials: Record<string, TMaterial> = {};
  private wardrobe = new Map<string, TObject>();
  private targetMorphs: Record<string, number> = {};
  private currentMorphs: Record<string, number> = {};
  private tween: { t: number; seconds: number; from: Record<string, number>; to: Record<string, number> } | null = null;
  private talk: TalkLayer = { talking: false, pulse: 0 };
  private mood: Mood = 'neutral';
  private look: AvatarLook = { hair: 'short01', brows: '01', skin: 'Light', eyes: 'Brown' };
  private blinkTimer = 2;
  private blinkClean = false;
  private morphsDirty = true;
  private clock = 0;
  private celebrateUntil = 0;
  private quality = avatarQuality();
  private fallback: FallbackRig | null = null;
  private loading: Promise<void> | null = null;
  private cameraPreset: CameraPreset = 'front';
  private disposers: Array<() => void> = [];

  private constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'avatar-canvas';
    this.canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none;';
    this.canvas.setAttribute('aria-label', 'Your 3D avatar — drag to rotate, pinch or scroll to zoom');
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }

  private setStatus(status: AvatarStatus, error: string | null = null) {
    this.status = status;
    this.error = error;
    this.emit();
  }

  /** Puts the canvas into a container. Returns the unmount function. */
  mount(container: HTMLElement): () => void {
    if (this.container && this.container !== container) this.container.removeChild(this.canvas);
    this.container = container;
    if (this.canvas.parentElement !== container) container.appendChild(this.canvas);
    void this.load();
    this.resize();
    if (!this.resizeObs && typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => this.resize());
      this.resizeObs.observe(container);
    }
    this.start();
    return () => {
      if (this.container === container) this.container = null;
      this.stop();
    };
  }

  isMounted(): boolean {
    return this.container !== null;
  }

  /** Loads three.js, the renderer and the model once. Safe to call repeatedly. */
  load(): Promise<void> {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        this.setStatus('loading');
        const THREE = await import('three');
        this.T = THREE;
        const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: !this.quality.lowPower, alpha: true, powerPreference: this.quality.lowPower ? 'low-power' : 'high-performance' });
        renderer.setPixelRatio(this.quality.maxDpr);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer = renderer;
        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(30, 1, 0.01, 50);
        this.setupLights(THREE, this.scene);
        const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
        const controls = new OrbitControls(this.camera, this.canvas);
        controls.enablePan = false;
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.minDistance = 0.5;
        controls.maxDistance = 6;
        controls.maxPolarAngle = Math.PI * 0.62;
        controls.target.set(0, 0.9, 0);
        this.controls = controls;
        this.setCamera(this.cameraPreset);
        try {
          await this.loadModel(THREE);
        } catch (err) {
          // No model file (or a broken one): the clay figure keeps the feature alive.
          await this.buildFallback(THREE);
        }
        this.applyLook(this.look, true);
        this.applyState(this.targetMorphs, 0);
        this.setStatus(this.modelLoaded ? 'ready' : 'fallback');
      } catch (err) {
        this.setStatus('error', err instanceof Error ? err.message : 'Could not start the 3D renderer');
      }
    })();
    return this.loading;
  }

  private setupLights(THREE: THREE_NS, scene: THREE.Scene) {
    scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x404040, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(1.5, 2.5, 2.5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xbfd4ff, 1.0);
    fill.position.set(-2.5, 1.5, 1.5);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.9);
    rim.position.set(-0.5, 2, -3);
    scene.add(rim);
  }

  private async loadModel(THREE: THREE_NS) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    // v10.1.1: 'force-cache' kept reusing the 404 that was cached before the model file existed,
    // so phones that ran the old build showed the clay figure even though the server has the
    // model. 'reload' always revalidates; the service worker still serves the precached copy
    // when offline.
    const buffer = await fetch(AVATAR_MODEL_URL, { cache: 'reload' }).then((r) => {
      if (!r.ok) throw new Error(`model http ${r.status}`);
      return r.arrayBuffer();
    });
    const gltf = await loader.parseAsync(buffer, '');
    const root = gltf.scene;
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.frustumCulled = false;
        if (mesh.morphTargetDictionary) this.morphMeshes.push(mesh);
        const mat = mesh.material as THREE.Material & { map?: THREE.Texture };
        if (mat?.map) mat.map.anisotropy = 2;
      }
      if (o.name.startsWith('LIB_')) this.materials[o.name] = (o as THREE.Mesh).material as THREE.Material;
      if (/^(Hair_|Eyebrows_)/.test(o.name)) this.wardrobe.set(o.name, o);
    });
    for (const sc of gltf.scenes) if (sc !== root) sc.visible = false;
    this.scene!.add(root);
    this.root = root;
    this.head = root.getObjectByName('Head') || null;
    const json = gltf.parser.json as { asset?: { extras?: { morphs?: Array<{ name: string }> } } };
    for (const m of json.asset?.extras?.morphs || []) this.catalogNames.add(m.name);
    this.mixer = new THREE.AnimationMixer(root);
    const idleClip = gltf.animations.find((c) => c.name === 'Idle') || gltf.animations[0];
    if (idleClip) {
      this.idleAction = this.mixer.clipAction(idleClip);
      this.idleAction.play();
    }
    // The Blink clip drives every weight of the head (one value per morph target per keyframe). Keep
    // only the eye tracks so a blink never overwrites the coach's morphs — then the state does not
    // have to be re-applied every frame (the main CPU cost of the reference implementation).
    const blinkClip = gltf.animations.find((c) => c.name === 'Blink');
    if (blinkClip) {
      // The clip keys every morph (zeros included): playing it whole would zero the coach's
      // morphs on every blink. Keep only the tracks that drive the blink morph.
      const eyeTracks = blinkClip.tracks.filter((t) =>
        selectMorphTracks([t], (nodeName, morphIndex) => {
          const node = root.getObjectByName(nodeName) as import('three').Mesh | undefined;
          const dict = node?.morphTargetDictionary;
          if (!dict) return null;
          return Object.keys(dict).find((n) => dict[n] === morphIndex) ?? null;
        }, /exp_blink|blink/i).length > 0
      );
      this.blinkClean = eyeTracks.length > 0;
      if (this.blinkClean) {
        const clip = new THREE.AnimationClip('Blink', blinkClip.duration, eyeTracks);
        this.blinkAction = this.mixer.clipAction(clip);
        this.blinkAction.setLoop(THREE.LoopOnce, 1);
      }
    }
    let verts = 0;
    root.traverse((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (g?.attributes?.position) verts += g.attributes.position.count;
    });
    this.modelInfo = `${this.catalogNames.size} morphs · ${verts.toLocaleString()} vertices · ${gltf.animations.length} animations`;
    this.modelLoaded = true;
  }

  /** Skin / eyes / hair / brows. */
  setLook(look: Partial<AvatarLook>) {
    this.look = { ...this.look, ...look };
    this.applyLook(this.look, false);
  }

  getLook(): AvatarLook {
    return this.look;
  }

  private applyLook(look: AvatarLook, immediate: boolean) {
    if (!this.T || !this.scene) return;
    if (this.modelLoaded) {
      const skin = this.materials[`LIB_Skin_${look.skin}`];
      if (skin) {
        this.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh && (mesh.material as THREE.Material)?.name?.startsWith('Skin')) mesh.material = skin;
        });
      }
      const eyes = this.materials[`LIB_Eye_${look.eyes}`];
      if (eyes) for (const n of ['Eye_L', 'Eye_R']) {
        const o = this.root?.getObjectByName(n) as THREE.Mesh | undefined;
        if (o) o.material = eyes;
      }
      for (const [name, node] of this.wardrobe) {
        const isHair = name.startsWith('Hair_');
        const style = name.slice(isHair ? 5 : 10);
        const wanted = isHair ? look.hair !== 'bald' && style === look.hair : style === look.brows;
        if (wanted && this.head) {
          if (node.parent !== this.head) this.head.attach(node);
          node.visible = true;
        } else {
          node.visible = false;
        }
      }
    }
    this.fallback?.setLook(look, immediate);
  }

  /** The body + face state (morph weights). Tweens over `seconds`. */
  setState(morphs: Record<string, number>, seconds = 0.8) {
    this.targetMorphs = { ...morphs };
    this.applyState(morphs, seconds);
  }

  getTargetState(): Record<string, number> {
    return { ...this.targetMorphs };
  }

  private applyState(morphs: Record<string, number>, seconds: number) {
    if (seconds <= 0 || !this.modelLoaded) {
      this.currentMorphs = { ...morphs };
      this.tween = null;
      this.writeMorphs(this.currentMorphs);
      this.fallback?.setState(morphs, seconds);
      return;
    }
    this.tween = { t: 0, seconds, from: { ...this.currentMorphs }, to: { ...morphs } };
    this.fallback?.setState(morphs, seconds);
  }

  private writeMorphs(morphs: Record<string, number>) {
    if (!this.modelLoaded) return;
    for (const mesh of this.morphMeshes) {
      const dict = mesh.morphTargetDictionary!;
      const inf = mesh.morphTargetInfluences!;
      for (const name in dict) {
        const v = morphs[name];
        inf[dict[name]] = v === undefined ? 0 : v;
      }
    }
  }

  setMood(mood: Mood) {
    this.mood = mood;
  }

  /** Lip-sync while the coach speaks. */
  setTalking(talking: boolean) {
    this.talk.talking = talking;
    if (!talking) this.talk.pulse = 0;
  }

  /** A word was spoken — open the mouth a little more (called from the speech word timing). */
  talkPulse() {
    this.talk.pulse = Math.min(1, this.talk.pulse + 0.6);
  }

  /** A short nod + smile (achievement unlocked, goal reached). */
  celebrate(seconds = 1.6) {
    this.celebrateUntil = this.clock + seconds;
  }

  setCamera(preset: CameraPreset) {
    this.cameraPreset = preset;
    if (!this.camera || !this.controls) return;
    const c = CAMERAS[preset];
    this.camera.position.set(c[0], c[1], c[2]);
    this.controls.target.set(c[3], c[4], c[5]);
    this.controls.update();
  }

  getCamera(): CameraPreset {
    return this.cameraPreset;
  }

  /** A PNG of the current view (for sharing / the journey). */
  snapshot(): string | null {
    if (!this.renderer) return null;
    try {
      this.render();
      return this.renderer.domElement.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  private resize() {
    if (!this.renderer || !this.camera || !this.container) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private start() {
    if (this.raf) return;
    this.lastFrame = 0;
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      const frameMs = 1000 / this.quality.fps;
      if (t - this.lastFrame < frameMs - 1) return;
      const dt = Math.min(0.1, this.lastFrame ? (t - this.lastFrame) / 1000 : 0.016);
      this.lastFrame = t;
      if (typeof document !== 'undefined' && document.hidden) return;
      this.tick(dt);
      this.render();
    };
    this.raf = requestAnimationFrame(loop);
  }

  private stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private tick(dt: number) {
    this.clock += dt;
    const THREE = this.T;
    if (!THREE) return;
    if (this.mixer) {
      this.mixer.update(dt);
      // With an untrimmed Blink clip the whole weight array is overwritten while it plays.
      if (!this.blinkClean || this.morphsDirty) {
        this.writeMorphs(this.currentMorphs);
        this.morphsDirty = false;
      }
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkAction?.reset().play();
        this.blinkTimer = 2.2 + Math.random() * 3.8;
      }
    }
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.seconds);
      const e = tw.t * tw.t * (3 - 2 * tw.t);
      const keys = new Set([...Object.keys(tw.from), ...Object.keys(tw.to)]);
      const next: Record<string, number> = {};
      for (const k of keys) next[k] = THREE.MathUtils.lerp(tw.from[k] ?? 0, tw.to[k] ?? 0, e);
      this.currentMorphs = next;
      this.morphsDirty = true;
      if (tw.t >= 1) this.tween = null;
    }
    // Talking layer on top of the state.
    if (this.modelLoaded) {
      const talkOpen = this.talk.talking ? 0.2 + 0.5 * Math.abs(Math.sin(this.clock * 9.5)) * (0.55 + 0.45 * Math.sin(this.clock * 2.7)) + 0.25 * this.talk.pulse : 0;
      this.talk.pulse = Math.max(0, this.talk.pulse - dt * 4);
      const extra: Record<string, number> = {};
      if (talkOpen > 0.02) {
        extra.exp_mouth_open = Math.min(1, talkOpen);
        extra.exp_mouth_part = Math.min(1, talkOpen * 0.6);
      }
      if (this.clock < this.celebrateUntil) {
        extra.emo_happy = Math.max(this.currentMorphs.emo_happy || 0, 0.7);
        extra.exp_smile_open = 0.35;
      }
      if (Object.keys(extra).length) this.writeMorphs({ ...this.currentMorphs, ...extra });
    }
    // Head attitude from mood / celebration (applied after the animation so it is never overwritten).
    if (this.head) {
      const celebrating = this.clock < this.celebrateUntil;
      const nod = celebrating ? Math.sin((this.celebrateUntil - this.clock) * 12) * 0.12 : 0;
      const tired = this.mood === 'tired' ? 0.16 : 0;
      const sad = this.mood === 'sad' ? 0.1 : 0;
      const sway = Math.sin(this.clock * 0.8) * 0.025;
      this.head.rotation.x = (this.head.userData.baseRotX ??= this.head.rotation.x) + tired + sad + nod;
      this.head.rotation.z = (this.head.userData.baseRotZ ??= this.head.rotation.z) + sway;
    }
    this.controls?.update();
    this.fallback?.tick(dt, this.mood, this.talk, this.clock < this.celebrateUntil);
  }

  private render() {
    if (!this.renderer || !this.scene || !this.camera) return;
    this.renderer.render(this.scene, this.camera);
  }

  // ---------- fallback figure ----------
  private async buildFallback(THREE: THREE_NS) {
    const { MarchingCubes } = await import('three/addons/objects/MarchingCubes.js');
    this.fallback = new FallbackRig(THREE, MarchingCubes, this.quality.lowPower);
    this.scene!.add(this.fallback.group);
    this.modelInfo = 'clay figure (model file not found)';
  }

  /** Frees the WebGL context (only when the app is being torn down). */
  dispose() {
    this.stop();
    this.resizeObs?.disconnect();
    this.resizeObs = null;
    for (const d of this.disposers) d();
    this.disposers = [];
    this.renderer?.dispose();
    this.renderer = null;
    this.T = null;
    AvatarRenderer.instance = null;
  }
}

export type { BodyProfile };
