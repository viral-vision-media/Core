/**
 * v10: the avatar model tool — inspects a GLB and adds a Talk clip without touching the meshes.
 * Runs against a tiny synthetic GLB built in the test (no model file needed).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectGlb, optimiseGlb, readGlb, writeGlb, writeCatalog } from '../scripts/avatar-tool.mjs';

/** A minimal GLB: one mesh with three morph targets, a Blink clip driving all three, an Idle clip. */
function syntheticGlb() {
  const names = ['exp_blink', 'exp_mouth_open', 'exp_mouth_part', 'muscle_bulk'];
  const bin = Buffer.alloc(1024);
  let at = 0;
  const push = (values: number[]) => {
    const start = at;
    for (const v of values) {
      bin.writeFloatLE(v, at);
      at += 4;
    }
    return start;
  };
  const positions = push([0, 1, 0, -1, 0, 0, 1, 0, 0]); // 3 vertices
  const blinkTimes = push([0, 0.05, 0.12]);
  // 3 keyframes × 4 targets: only the first (exp_blink) is ever non-zero.
  const blinkValues = push([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
  const idleTimes = push([0, 1]);
  const idleRot = push([0, 0, 0, 1, 0, 0, 0, 1]); // 2 keyframes × quaternion
  const bufferViews = [
    { buffer: 0, byteOffset: positions, byteLength: 36 },
    { buffer: 0, byteOffset: blinkTimes, byteLength: 12 },
    { buffer: 0, byteOffset: blinkValues, byteLength: 48 },
    { buffer: 0, byteOffset: idleTimes, byteLength: 8 },
    { buffer: 0, byteOffset: idleRot, byteLength: 32 },
  ];
  const accessors = [
    { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1, 0, 0], max: [1, 1, 0] },
    { bufferView: 1, componentType: 5126, count: 3, type: 'SCALAR', min: [0], max: [0.12] },
    { bufferView: 2, componentType: 5126, count: 12, type: 'SCALAR', min: [0], max: [1] },
    { bufferView: 3, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
    { bufferView: 4, componentType: 5126, count: 8, type: 'SCALAR', min: [0], max: [1] },
  ];
  const json = {
    asset: { version: '2.0', extras: { morphs: names.map((name) => ({ name, category: name.startsWith('muscle') ? 'muscle' : 'expression', min: 0, max: 1 })) } },
    buffers: [{ byteLength: 1024 }],
    bufferViews,
    accessors,
    nodes: [{ name: 'Head', mesh: 0 }],
    meshes: [{ name: 'Body', extras: { targetNames: names }, primitives: [{ attributes: { POSITION: 0 }, targets: [{}, {}, {}, {}] }] }],
    scenes: [{ name: 'Scene', nodes: [0] }],
    scene: 0,
    animations: [
      { name: 'Blink', samplers: [{ input: 1, output: 2, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }] },
      { name: 'Idle', samplers: [{ input: 3, output: 4, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }] },
    ],
  };
  return writeGlb(json, bin.subarray(0, at));
}

test('v10 avatar tool: inspects a GLB', () => {
  const info = inspectGlb(syntheticGlb());
  assert.equal(info.scenes[0], 'Scene');
  assert.equal(info.vertices, 3);
  assert.equal(info.maxMorphTargetsPerMesh, 4);
  assert.equal(info.morphCatalog, 4);
  assert.deepEqual(info.animations.map((a: string) => a.split(' ')[0]), ['Blink', 'Idle']);
});

test('v10 avatar tool: optimise adds a Talk clip with the right width and keeps the model valid', () => {
  const src = syntheticGlb();
  const { buffer, report } = optimiseGlb(src);
  assert.equal(report.talkAdded, true);
  assert.equal(report.blinkNonEyeTracks, 3, 'Blink drives three non-eye weights in the source');
  const { json, bin } = readGlb(buffer);
  assert.deepEqual(json.animations.map((a: { name: string }) => a.name), ['Blink', 'Idle', 'Talk']);
  const talk = json.animations[2];
  assert.equal(talk.channels.length, 2, 'mouth open + mouth part');
  for (const sampler of talk.samplers) {
    const out = json.accessors[sampler.output];
    assert.equal(out.count, 10 * 4, 'one value per keyframe per morph target (the width must match the mesh)');
    const view = json.bufferViews[out.bufferView];
    const read = (i: number) => bin.readFloatLE(view.byteOffset + (out.byteOffset || 0) + i * 4);
    // Frame 1 (t=0.12): the driven target peaks, the others are zero.
    assert.equal(read(4), 0, 'exp_blink stays 0 at frame 1');
    assert.ok(read(5) > 0.3 || read(6) > 0.3, 'a mouth target moves at frame 1');
  }
  assert.equal(json.buffers[0].byteLength, bin.length, 'the BIN length header matches the data');
  assert.ok(json.asset.extras.coreOptimised);
  // Optimising twice does not add a second Talk clip.
  const again = optimiseGlb(buffer);
  assert.equal(again.report.talkAdded, false);
  assert.deepEqual(readGlb(again.buffer).json.animations.map((a: { name: string }) => a.name), ['Blink', 'Idle', 'Talk']);
  // The Blink clip is untouched (still 12 values: 3 frames × 4 targets).
  assert.equal(json.accessors[json.animations[0].samplers[0].output].count, 12);
  // Round trip of the reader.
  assert.throws(() => readGlb(Buffer.from('not a glb at all........')), /Not a GLB/);
});

test('v10 avatar tool: writeCatalog injects the morph catalog without touching the mesh', () => {
  const src = syntheticGlb();
  const morphs = [
    { name: 'muscle_bulk', category: 'muscle', min: 0, max: 1 },
    { name: 'belly_fat', category: 'fat', min: 0, max: 1 },
  ];
  const out = writeCatalog(src, morphs);
  const { json, bin } = readGlb(out);
  assert.deepEqual(json.asset.extras.morphs, morphs);
  assert.equal(json.asset.extras.coreCatalog, 'core');
  // The mesh data is untouched.
  const srcJson = readGlb(src).json;
  assert.equal(json.meshes.length, srcJson.meshes.length);
  assert.equal(json.buffers[0].byteLength, bin.length, 'the BIN length header matches the data');
});
