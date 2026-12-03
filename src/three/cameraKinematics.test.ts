import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GIMBAL_LIMITS,
  DEFAULT_REST_ANGLES,
  computeCameraTargetAngles,
  dampAngle,
  hasGimbalSettled,
} from './cameraKinematics';

const SAMPLE_RECT = {
  left: 900,
  top: 80,
  width: 400,
  height: 260,
};

test('computeCameraTargetAngles aims straight ahead when cursor is on lens center', () => {
  const cx = SAMPLE_RECT.left + SAMPLE_RECT.width * 0.48;
  const cy = SAMPLE_RECT.top + SAMPLE_RECT.height * 0.45;
  const angles = computeCameraTargetAngles(cx, cy, SAMPLE_RECT);

  assert.equal(Math.abs(angles.yaw) < 1e-6, true);
  assert.equal(Math.abs(angles.pitch) < 1e-6, true);
});

test('computeCameraTargetAngles turns left and pitches down for bottom-left cursor', () => {
  const angles = computeCameraTargetAngles(180, 760, SAMPLE_RECT);

  assert.equal(angles.yaw < -0.5, true);
  assert.equal(angles.pitch > 0.25, true);
});

test('computeCameraTargetAngles turns right and pitches up for top-right cursor', () => {
  const angles = computeCameraTargetAngles(1400, 10, SAMPLE_RECT);

  assert.equal(angles.yaw > 0.2, true);
  assert.equal(angles.pitch < -0.1, true);
});

test('computeCameraTargetAngles respects mechanical gimbal stop limits', () => {
  const extremeLeftDown = computeCameraTargetAngles(-5000, 5000, SAMPLE_RECT);
  assert.equal(extremeLeftDown.yaw, DEFAULT_GIMBAL_LIMITS.minYaw);
  assert.equal(extremeLeftDown.pitch, DEFAULT_GIMBAL_LIMITS.maxPitch);

  const extremeRightUp = computeCameraTargetAngles(5000, -5000, SAMPLE_RECT);
  assert.equal(extremeRightUp.yaw, DEFAULT_GIMBAL_LIMITS.maxYaw);
  assert.equal(extremeRightUp.pitch, DEFAULT_GIMBAL_LIMITS.minPitch);
});

test('computeCameraTargetAngles falls back to default resting pose for empty rect', () => {
  const angles = computeCameraTargetAngles(500, 500, {
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });
  assert.deepEqual(angles, DEFAULT_REST_ANGLES);
});

test('dampAngle smoothly converges toward target and guards large dt spikes', () => {
  let angle = 0;
  for (let i = 0; i < 60; i++) {
    angle = dampAngle(angle, 0.5, 9, 1 / 60);
  }
  assert.equal(Math.abs(angle - 0.5) < 0.002, true);

  // Huge dt spike (e.g. background tab) should be clamped and never overshoot target
  const afterSpike = dampAngle(0, 1, 8, 10);
  assert.equal(afterSpike > 0 && afterSpike < 0.7, true);
});

test('hasGimbalSettled detects when both yaw and pitch are within epsilon', () => {
  assert.equal(
    hasGimbalSettled({ yaw: 0.2, pitch: -0.1 }, { yaw: 0.2005, pitch: -0.1004 }),
    true,
  );
  assert.equal(
    hasGimbalSettled({ yaw: 0.2, pitch: -0.1 }, { yaw: 0.25, pitch: -0.1 }),
    false,
  );
});
