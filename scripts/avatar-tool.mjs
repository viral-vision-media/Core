#!/usr/bin/env node
/**
 * v10 avatar model tool (no dependencies): inspects a GLB, and makes it cheaper to animate.
 *
 *   node scripts/avatar-tool.mjs inspect public/avatar/SelfDev_Avatar_Male_v1.glb
 *   node scripts/avatar-tool.mjs optimise public/avatar/SelfDev_Avatar_Male_v1.glb [--out <file>] [--force]
 *
 * What "optimise" does (JSON + BIN edits only, the meshes are never touched):
 *  1. Reports which weights the `Blink` clip drives (the app drops its non-eye tracks at load time,
 *     so the coach's morphs never have to be re-applied every frame).
 *  2. Adds a `Talk` clip (mouth weights in a natural speaking rhythm) if it is missing, so the
 *     avatar can lip-sync even when the coach's word timing is unavailable.
 *  3. Writes `asset.extras.coreOptimised` so the app knows the file was processed.
 * The result is written next to the source (or to --out) and a report is printed.
 */
import fs from 'node:fs';
import path from 'node:path';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

export function readGlb(buf) {
  if (buf.readUInt32LE(0) !== GLB_MAGIC) throw new Error('Not a GLB file');
  const version = buf.readUInt32LE(4);
  if (version !== 2) throw new Error(`Only glTF 2.0 is supported (got ${version})`);
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < buf.length) {
    const len = buf.readUInt32LE(offset);
    const type = buf.readUInt32LE(offset + 4);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === CHUNK_JSON) json = JSON.parse(data.toString('utf8').replace(/[\u0000]+$/, '').trim());
    else if (type === CHUNK_BIN) bin = Buffer.from(data);
    offset += 8 + len;
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  return { json, bin: bin || Buffer.alloc(0) };
}

// (JSON chunks are padded with spaces per the glTF spec; tolerate zero padding from other writers.)

export function writeGlb(json, bin) {
  // The BIN header must state the real data length — a caller may hand over a buffers[0].byteLength
  // from a padded source.
  if (bin.length) json.buffers = [{ ...(json.buffers || [{}])[0], byteLength: bin.length }];
  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const total = 12 + 8 + jsonBuf.length + jsonPad + (bin.length ? 8 + bin.length + binPad : 0);
  const out = Buffer.alloc(total);
  out.writeUInt32LE(GLB_MAGIC, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBuf.length + jsonPad, 12);
  out.writeUInt32LE(CHUNK_JSON, 16);
  jsonBuf.copy(out, 20);
  out.fill(0x20, 20 + jsonBuf.length, 20 + jsonBuf.length + jsonPad); // spec: JSON is padded with spaces
  if (bin.length) {
    const binStart = 20 + jsonBuf.length + jsonPad;
    out.writeUInt32LE(bin.length + binPad, binStart);
    out.writeUInt32LE(CHUNK_BIN, binStart + 4);
    bin.copy(out, binStart + 8);
  }
  return out;
}

/** `nodeName.morphTargetInfluences[weightName]` → weight name. */
function morphWeightOfTrack(trackName) {
  const m = /\.morphTargetInfluences\[([^\]]+)\]\.weight$/.exec(trackName) || /\.morphTargetInfluences\.weight\[([^\]]+)\]$/.exec(trackName) || /\.morphTargetInfluences\[([^\]]+)\]$/.exec(trackName);
  return m ? m[1] : null;
}

export function optimiseGlb(buf) {
  const { json, bin } = readGlb(buf);
  const report = { blinkNonEyeTracks: 0, talkAdded: false, animations: (json.animations || []).map((a) => a.name) };
  // 1. Blink: report how many non-eye weights the clip drives. (They cannot be removed here: a glTF
  //    weights channel carries one value per morph target of the mesh, so the width must stay. The
  //    app instead drops the non-eye tracks when it loads the clip, which is loss-free.)
  const extras = json.asset?.extras?.morphs || [];
  const eyeNames = new Set(['exp_blink', 'exp_blink_left', 'exp_blink_right', ...extras.filter((m) => /blink/i.test(m.name || '')).map((m) => m.name)]);
  for (const anim of json.animations || []) {
    if (anim.name !== 'Blink' || !anim.channels) continue;
    for (const ch of anim.channels) {
      if (ch.target?.path !== 'weights') continue;
      const node = json.nodes[ch.target.node];
      const mesh = node.mesh !== undefined ? json.meshes[node.mesh] : null;
      const names = mesh?.extras?.targetNames || node.extras?.targetNames || [];
      report.blinkNonEyeTracks += names.filter((n) => !eyeNames.has(n)).length;
    }
  }
  let binOut = Buffer.from(bin);
  /** Appends float32 values to the BIN chunk and returns a new accessor index. */
  const appendAccessor = (values, min, max) => {
    const pad = (4 - (binOut.length % 4)) % 4;
    if (pad) binOut = Buffer.concat([binOut, Buffer.alloc(pad)]);
    const start = binOut.length;
    const data = Buffer.alloc(values.length * 4);
    values.forEach((v, i) => data.writeFloatLE(v, i * 4));
    binOut = Buffer.concat([binOut, data]);
    json.bufferViews = json.bufferViews || [];
    json.accessors = json.accessors || [];
    json.bufferViews.push({ buffer: 0, byteOffset: start, byteLength: data.length });
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: 5126, count: values.length, type: 'SCALAR', min: [min], max: [max] });
    return json.accessors.length - 1;
  };

  // 2. Talk clip: mouth weights in a speaking rhythm, 1.2 s loop.
  const hasTalk = (json.animations || []).some((a) => a.name === 'Talk');
  if (!hasTalk) {
    const talkTargets = ['exp_mouth_open', 'exp_mouth_part'];
    const times = [0, 0.12, 0.24, 0.38, 0.52, 0.66, 0.8, 0.94, 1.08, 1.2];
    const open = [0, 0.55, 0.15, 0.75, 0.2, 0.6, 0.12, 0.7, 0.18, 0];
    const part = [0.05, 0.35, 0.1, 0.45, 0.12, 0.3, 0.08, 0.4, 0.12, 0.05];
    const timeAcc = appendAccessor(times, 0, 1.2);
    const channels = [];
    const samplers = [];
    (json.nodes || []).forEach((node, ni) => {
      const mesh = node.mesh !== undefined ? json.meshes[node.mesh] : null;
      if (!mesh) return;
      const names = mesh.extras?.targetNames || node.extras?.targetNames || [];
    talkTargets.forEach((t, ti) => {
      const i = names.indexOf(t);
        if (i < 0) return;
        const nTargets = names.length;
        const values = [];
        const src = ti === 0 ? open : part;
        for (let f = 0; f < times.length; f++) {
          for (let k = 0; k < nTargets; k++) values.push(k === i ? src[f] : 0);
        }
        samplers.push({ input: timeAcc, interpolation: 'LINEAR', output: appendAccessor(values, 0, 0.75) });
        channels.push({ sampler: samplers.length - 1, target: { node: ni, path: 'weights' } });
      });
    });
    if (channels.length) {
      json.animations = json.animations || [];
      json.animations.push({ name: 'Talk', samplers, channels });
      report.talkAdded = true;
    }
  }
  json.asset = json.asset || {};
  json.asset.extras = { ...(json.asset.extras || {}), coreOptimised: new Date().toISOString() };
  if (json.buffers?.[0]) json.buffers[0].byteLength = binOut.length;
  report.animations = (json.animations || []).map((a) => a.name);
  return { buffer: writeGlb(json, binOut), report };
}

export function inspectGlb(buf) {
  const { json, bin } = readGlb(buf);
  let meshes = 0;
  let verts = 0;
  let morphTargets = 0;
  let primitives = 0;
  for (const mesh of json.meshes || []) {
    meshes += 1;
    for (const p of mesh.primitives || []) {
      primitives += 1;
      const pos = json.accessors[p.attributes.POSITION];
      if (pos) verts += pos.count;
    }
    const names = mesh.extras?.targetNames || [];
    morphTargets = Math.max(morphTargets, names.length);
  }
  return {
    bytes: buf.length,
    scenes: (json.scenes || []).map((s) => s.name),
    meshes,
    primitives,
    vertices: verts,
    maxMorphTargetsPerMesh: morphTargets,
    morphCatalog: (json.asset?.extras?.morphs || []).length,
    animations: (json.animations || []).map((a) => `${a.name} (${(a.channels || []).length} channels)`),
    materials: (json.materials || []).length,
    textures: (json.images || []).length,
    binBytes: bin.length,
    nodes: (json.nodes || []).length,
    skins: (json.skins || []).length,
  };
}

/**
 * Writes `asset.extras.morphs` (the catalog the app shows on the Avatar page) into a GLB, keeping
 * every other byte of the JSON untouched. `catalogFile` is a JSON with { "morphs": [{name, category, ...}] }.
 */
export function writeCatalog(buf, morphs) {
  const { json, bin } = readGlb(buf);
  json.asset = json.asset || {};
  json.asset.extras = json.asset.extras || {};
  json.asset.extras.morphs = morphs;
  json.asset.extras.coreCatalog = 'core';
  return writeGlb(json, bin);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , cmd, file, ...rest] = process.argv;
  if (!cmd || !file || !fs.existsSync(file)) {
    console.error('Usage: node scripts/avatar-tool.mjs <inspect|optimise|catalog> <file.glb> [--out <file.glb>] [--force] [--json <catalog.json>]');
    process.exit(1);
  }
  const buf = fs.readFileSync(file);
  if (cmd === 'inspect') {
    console.log(JSON.stringify(inspectGlb(buf), null, 2));
  } else if (cmd === 'optimise') {
    const outIdx = rest.indexOf('--out');
    const out = outIdx >= 0 ? rest[outIdx + 1] : file;
    if (out === file && !rest.includes('--force')) {
      console.error('Refusing to overwrite the source file — pass --force or --out <file.glb>');
      process.exit(1);
    }
    const { buffer, report } = optimiseGlb(buf);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buffer);
    console.log(JSON.stringify({ written: out, bytes: buffer.length, ...report }, null, 2));
  } else if (cmd === 'catalog') {
    const jsonIdx = rest.indexOf('--json');
    const catalogFile = jsonIdx >= 0 ? rest[jsonIdx + 1] : file.replace(/\.glb$/, '.catalog.json');
    if (!fs.existsSync(catalogFile)) {
      console.error(`Catalog file not found: ${catalogFile}`);
      process.exit(1);
    }
    const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
    const morphs = Array.isArray(catalog) ? catalog : catalog.morphs;
    if (!Array.isArray(morphs) || !morphs.length) {
      console.error('The catalog JSON must carry a non-empty morphs array');
      process.exit(1);
    }
    const outIdx = rest.indexOf('--out');
    const out = outIdx >= 0 ? rest[outIdx + 1] : file;
    if (out === file && !rest.includes('--force')) {
      console.error('Refusing to overwrite the source file — pass --force or --out <file.glb>');
      process.exit(1);
    }
    const buffer = writeCatalog(buf, morphs);
    fs.writeFileSync(out, buffer);
    console.log(JSON.stringify({ written: out, bytes: buffer.length, morphs: morphs.length }, null, 2));
  } else {
    console.error(`Unknown command: ${cmd}`);
    process.exit(1);
  }
}
