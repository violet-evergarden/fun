import { lerp } from './MathUtils';

/** Fast deterministic 32-bit PRNG (Mulberry32). Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashInt2(ix: number, iz: number, seed: number): number {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Deterministic hash of an integer lattice point, in [0, 1). */
export function hash2(ix: number, iz: number, seed = 0): number {
  return hashInt2(ix, iz, seed) / 4294967296;
}

/** Smooth value noise on the integer lattice. Returns [0, 1]. */
export function valueNoise2D(x: number, z: number, seed = 0): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

/** Fractal Brownian motion composed of value noise octaves. Returns [0, 1]. */
export function fbm2D(
  x: number,
  z: number,
  octaves = 4,
  seed = 0,
  lacunarity = 2,
  gain = 0.5,
): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum +=
      valueNoise2D(x * frequency + i * 17.13, z * frequency - i * 9.71, seed + i * 1013) *
      amplitude;
    norm += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return sum / norm;
}

/** Ridged variant: highlights crests, useful for rocky silhouettes. Returns [0, 1]. */
export function ridged2D(x: number, z: number, octaves = 3, seed = 0): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    const n = valueNoise2D(x * frequency + i * 7.3, z * frequency - i * 3.9, seed + i * 733);
    sum += (1 - Math.abs(n * 2 - 1)) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.1;
  }
  return sum / norm;
}

/** 3D-ish noise built from two decorrelated 2D samples. Returns [0, 1]. */
export function noise3D(x: number, y: number, z: number, seed = 0): number {
  const a = valueNoise2D(x + z * 0.71, y - z * 0.37, seed);
  const b = valueNoise2D(y * 1.13 + z * 0.29, x * 0.87 - z * 0.53, seed + 9173);
  return a * 0.62 + b * 0.38;
}
