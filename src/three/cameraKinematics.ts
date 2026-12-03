export interface CameraViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CameraGimbalLimits {
  minYaw: number;
  maxYaw: number;
  minPitch: number;
  maxPitch: number;
  /** Virtual distance in pixels from screen plane to pivot for natural angular response */
  focalDistancePx: number;
}

export interface GimbalAngles {
  yaw: number;
  pitch: number;
}

export const DEFAULT_GIMBAL_LIMITS: CameraGimbalLimits = {
  minYaw: -0.88,
  maxYaw: 0.62,
  minPitch: -0.46,
  maxPitch: 0.54,
  focalDistancePx: 540,
};

/** Iconic 3/4 hero resting angle aiming gently toward the left hero headline */
export const DEFAULT_REST_ANGLES: GimbalAngles = {
  yaw: -0.34,
  pitch: 0.08,
};

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Computes target yaw (Y-axis) and pitch (X-axis) angles in radians for a +Z-facing
 * security camera head tracking a screen-space pointer coordinate.
 *
 * Sign conventions (Three.js right-handed space, lens facing +Z):
 * - Cursor left of camera center (dx < 0) -> negative yaw (turns toward -X)
 * - Cursor right of camera center (dx > 0) -> positive yaw (turns toward +X)
 * - Cursor below camera center (dy > 0) -> positive pitch (tilts lens down toward -Y)
 * - Cursor above camera center (dy < 0) -> negative pitch (tilts lens up toward +Y)
 */
export function computeCameraTargetAngles(
  cursorX: number,
  cursorY: number,
  rect: CameraViewportRect,
  limits: CameraGimbalLimits = DEFAULT_GIMBAL_LIMITS,
): GimbalAngles {
  if (rect.width <= 0 || rect.height <= 0) {
    return { ...DEFAULT_REST_ANGLES };
  }

  const centerX = rect.left + rect.width * 0.48;
  const centerY = rect.top + rect.height * 0.45;

  const dx = cursorX - centerX;
  const dy = cursorY - centerY;
  const depth = Math.max(180, limits.focalDistancePx);

  const rawYaw = Math.atan2(dx, depth);
  const horizontalDist = Math.hypot(dx, depth);
  const rawPitch = Math.atan2(dy, horizontalDist);

  return {
    yaw: clamp(rawYaw, limits.minYaw, limits.maxYaw),
    pitch: clamp(rawPitch, limits.minPitch, limits.maxPitch),
  };
}

/**
 * Frame-rate independent exponential damping for smooth mechanical servo motion.
 */
export function dampAngle(
  current: number,
  target: number,
  lambda: number,
  dtSeconds: number,
): number {
  const safeDt = clamp(dtSeconds, 0, 0.1);
  if (safeDt === 0) return current;
  const t = 1 - Math.exp(-lambda * safeDt);
  return current + (target - current) * t;
}

/**
 * Returns true once both yaw and pitch are within epsilon radians of their targets,
 * allowing the renderer to sleep when the pointer is stationary.
 */
export function hasGimbalSettled(
  current: GimbalAngles,
  target: GimbalAngles,
  epsilon = 0.0012,
): boolean {
  return (
    Math.abs(current.yaw - target.yaw) <= epsilon &&
    Math.abs(current.pitch - target.pitch) <= epsilon
  );
}
