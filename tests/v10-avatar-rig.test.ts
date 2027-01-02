/**
 * v10: the fallback figure (shown until the model file is present) is driven by the same
 * morph state as the real model. These tests pin the mapping from state to metaballs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyBallsFor, headBallsFor } from '../src/utils/avatar/fallbackRig';

type Ball = { x: number; y: number; z: number; r: number };

const BASE = { muscle_bulk: 0.2, body_fat: 0.4, belly_fat: 0.3 };
const sumR = (balls: Array<{ r: number }>) => balls.reduce((s, b) => s + b.r, 0);

test('v10 rig: the ball count never changes, so states can be blended', () => {
  const states = [
    {},
    BASE,
    { ...BASE, muscle_abs: 1, muscle_bulk: 1, body_fat: 0 },
    { ...BASE, double_chin: 1, weight_loss: 1, muscle_loss: 1 },
    { ...BASE, posture_slouch: 1, posture_forward_head: 1, shoulders_wider: 1 },
  ];
  const counts = new Set(states.map((s) => bodyBallsFor(s).length));
  assert.equal(counts.size, 1);
  assert.equal(new Set(states.map((s) => headBallsFor(s).length)).size, 1);
  assert.ok(bodyBallsFor(BASE).length > 40, 'a full body');
});

test('v10 rig: muscle widens the shoulders and thickens the arms', () => {
  const slim = bodyBallsFor({ ...BASE, muscle_shoulders: 0, muscle_arms: 0 });
  const big = bodyBallsFor({ ...BASE, muscle_shoulders: 1, muscle_arms: 1 });
  const shoulder = (balls: Array<{ x: number; y: number }>) => Math.max(...balls.filter((b) => b.y > 1.45 && b.y < 1.55).map((b) => Math.abs(b.x)));
  assert.ok(shoulder(big) > shoulder(slim), 'shoulders sit further out');
  const arms = (balls: Ball[]) => sumR(balls.filter((b) => Math.abs(b.x) > 0.18 && b.y > 1.15 && b.y < 1.45));
  assert.ok(arms(big) > arms(slim) * 1.2, 'upper arms are thicker');
});

test('v10 rig: belly fat pushes the abdomen forward and out; weight loss thins everything', () => {
  const lean = bodyBallsFor({ ...BASE, belly_fat: 0, body_fat: 0 });
  const belly = bodyBallsFor({ ...BASE, belly_fat: 1, body_fat: 1 });
    const abdomen = (balls: Ball[]) => balls.filter((b) => b.y > 1.05 && b.y < 1.3 && b.x === 0);
  assert.ok(Math.max(...abdomen(belly).map((b) => b.z)) > Math.max(...abdomen(lean).map((b) => b.z)), 'pushed forward');
  assert.ok(sumR(abdomen(belly)) > sumR(abdomen(lean)), 'bigger');
  const lost = bodyBallsFor({ ...BASE, weight_loss: 1 });
  const calves = (balls: Array<{ y: number; r: number }>) => sumR(balls.filter((b) => b.y < 0.5));
  assert.ok(calves(lost) < calves(bodyBallsFor(BASE)), 'legs thinner after weight loss');
});

test('v10 rig: a slouch moves the chest and neck forward, the head follows in the rig', () => {
  const upright = bodyBallsFor(BASE);
  const slouched = bodyBallsFor({ ...BASE, posture_slouch: 1 });
  const neckZ = (balls: Array<{ y: number; z: number }>) => Math.max(...balls.filter((b) => b.y > 1.58).map((b) => b.z));
  assert.ok(neckZ(slouched) > neckZ(upright));
});

test('v10 rig: the face fills with fat and thins when gaunt', () => {
  const plain = headBallsFor({});
  const full = headBallsFor({ face_fat: 1, double_chin: 1 });
  const gaunt = headBallsFor({ face_gaunt: 1 });
  const cheeks = (balls: Ball[]) => sumR(balls.filter((b) => b.y < -0.01 && b.y > -0.08 && b.x !== 0));
  assert.ok(cheeks(full) > cheeks(plain));
  assert.ok(cheeks(gaunt) < cheeks(plain));
});
