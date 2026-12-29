export const TAU = Math.PI * 2;

export const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Frame-rate independent exponential smoothing factor. */
export const dampFactor = (lambda: number, dt: number): number => 1 - Math.exp(-lambda * dt);

export const damp = (current: number, target: number, lambda: number, dt: number): number =>
  lerp(current, target, dampFactor(lambda, dt));

/** Exponential smoothing on the shortest arc between two angles. */
export const dampAngle = (current: number, target: number, lambda: number, dt: number): number => {
  let delta = (target - current) % TAU;
  if (delta > Math.PI) delta -= TAU;
  if (delta < -Math.PI) delta += TAU;
  return current + delta * dampFactor(lambda, dt);
};

export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

export const easeInCubic = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * c;
};

export const easeInOutQuad = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
};

export const easeOutQuad = (t: number): number => {
  const c = clamp(t, 0, 1);
  return 1 - (1 - c) * (1 - c);
};

export const smoothPulse = (t: number, attack: number, release: number): number => {
  if (t <= 0 || t >= attack + release) return 0;
  if (t < attack) return smoothstep(0, attack, t);
  return 1 - smoothstep(attack, attack + release, t);
};
