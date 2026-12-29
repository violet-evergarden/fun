import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp, smoothstep, TAU } from '../core/MathUtils';
import { mulberry32, noise3D } from '../core/Noise';

export interface TreeGeometrySet {
  high: THREE.BufferGeometry;
  low: THREE.BufferGeometry;
}

export interface SwayConfig {
  base: number;
  tip: number;
  ref: number;
}

export type PartColor =
  THREE.ColorRepresentation | ((y: number, normalY: number, out: THREE.Color) => void);

const UP = new THREE.Vector3(0, 1, 0);
const scratchColor = new THREE.Color();

/** Bake vertex colours + wind sway weights into a part; strip unused attributes. */
export function finalizePart(
  geometry: THREE.BufferGeometry,
  color: PartColor,
  sway: SwayConfig,
): THREE.BufferGeometry {
  let g = geometry;
  if (g.index) {
    const nonIndexed = g.toNonIndexed();
    g.dispose();
    g = nonIndexed;
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  }
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  let normal = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!normal) {
    g.computeVertexNormals();
    normal = g.getAttribute('normal') as THREE.BufferAttribute;
  }
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const swayAttr = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const y = pos.getY(i);
    const ny = normal.getY(i);
    if (typeof color === 'function') {
      color(y, ny, scratchColor);
    } else {
      scratchColor.set(color);
    }
    colors[i * 3] = scratchColor.r;
    colors[i * 3 + 1] = scratchColor.g;
    colors[i * 3 + 2] = scratchColor.b;
    const t = clamp(y / sway.ref, 0, 1);
    swayAttr[i] = lerp(sway.base, sway.tip, t * t * (3 - 2 * t));
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('aSway', new THREE.BufferAttribute(swayAttr, 1));
  return g;
}

export function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('Failed to merge flora geometry parts');
  merged.computeBoundingSphere();
  return merged;
}

/** Cylinder with its base at y = 0, extending along +Y. */
export function makeTrunk(
  rTop: number,
  rBottom: number,
  height: number,
  radialSegments: number,
  heightSegments = 1,
): THREE.CylinderGeometry {
  const g = new THREE.CylinderGeometry(
    rTop,
    rBottom,
    height,
    radialSegments,
    heightSegments,
    false,
  );
  g.translate(0, height / 2, 0);
  return g;
}

/** Rotate a +Y aligned part so it points along `dir` starting at `origin`. */
export function orientAlong(
  geometry: THREE.BufferGeometry,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3(dx, dy, dz).normalize();
  const quat = new THREE.Quaternion().setFromUnitVectors(UP, dir);
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(ox, oy, oz),
    quat,
    new THREE.Vector3(1, 1, 1),
  );
  geometry.applyMatrix4(matrix);
  return geometry;
}

/** Radially jitter vertices; displacement is position-keyed so seams never split. */
function jitterRadial(geometry: THREE.BufferGeometry, amount: number, seed: number): void {
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = noise3D(x * 1.1 + seed * 7.3, y * 0.9, z * 1.1 - seed * 3.1, seed);
    const k = 1 + (n - 0.5) * 2 * amount;
    pos.setXYZ(i, x * k, y, z * k);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
}

/** Irregular foliage / rock blob: a displaced icosphere. */
export function makeBlob(
  radius: number,
  detail: number,
  seed: number,
  squashY = 1,
  roughness = 0.32,
): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = noise3D(
      (x / radius) * 0.95 + seed * 1.7,
      (y / radius) * 0.95 + seed * 0.31,
      (z / radius) * 0.95 - seed * 0.93,
      seed,
    );
    const k = 1 + (n - 0.5) * 2 * roughness;
    pos.setXYZ(i, x * k, y * k * squashY, z * k);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

const blobShade =
  (base: THREE.ColorRepresentation, topLight = 0.45) =>
  (_y: number, ny: number, out: THREE.Color): void => {
    out.set(base).multiplyScalar(0.68 + topLight * 1.6 * clamp(ny * 0.5 + 0.5, 0, 1));
  };

/** Tall dark conifer; ~9.6 m at scale 1. */
export function buildPineTree(seed: number): TreeGeometrySet {
  const highParts: THREE.BufferGeometry[] = [];
  highParts.push(
    finalizePart(
      makeTrunk(0.16, 0.38, 5.6, 7, 3),
      (y, _ny, out) => {
        out.set(0x5d4a37).multiplyScalar(0.85 + 0.2 * clamp(y / 5.6, 0, 1));
      },
      { base: 0.02, tip: 0.12, ref: 9.5 },
    ),
  );

  const tiers = [
    { y: 2.7, r: 2.6, h: 2.9, c: 0x2d5643 },
    { y: 4.4, r: 2.15, h: 2.7, c: 0x325e48 },
    { y: 5.9, r: 1.65, h: 2.4, c: 0x38664e },
    { y: 7.3, r: 1.1, h: 2.2, c: 0x3d6e54 },
    { y: 8.5, r: 0.6, h: 1.6, c: 0x43765a },
  ];
  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i];
    const cone = new THREE.ConeGeometry(t.r, t.h, 9, 2, false);
    jitterRadial(cone, 0.11, seed + i * 3);
    cone.rotateY(i * 0.73 + seed);
    cone.translate(0, t.y + t.h / 2, 0);
    highParts.push(
      finalizePart(
        cone,
        (y, _ny, out) => {
          const k = clamp((y - t.y) / t.h, 0, 1);
          out.set(t.c).multiplyScalar(0.78 + 0.42 * k);
        },
        { base: 0.1 + i * 0.04, tip: 0.62 + i * 0.1, ref: 10 },
      ),
    );
  }
  const high = mergeParts(highParts);

  const lowParts: THREE.BufferGeometry[] = [];
  lowParts.push(
    finalizePart(makeTrunk(0.17, 0.38, 5.6, 5, 1), 0x5d4a37, { base: 0.02, tip: 0.12, ref: 9.5 }),
  );
  const lowTiers = [
    { y: 3.0, r: 2.7, h: 3.6, c: 0x2c5643 },
    { y: 6.0, r: 1.85, h: 3.9, c: 0x366650 },
  ];
  for (let i = 0; i < lowTiers.length; i += 1) {
    const t = lowTiers[i];
    const cone = new THREE.ConeGeometry(t.r, t.h, 6, 1, false);
    cone.translate(0, t.y + t.h / 2, 0);
    lowParts.push(finalizePart(cone, t.c, { base: 0.15, tip: 0.7 + i * 0.15, ref: 10 }));
  }
  return { high, low: mergeParts(lowParts) };
}

/** Broad, mossy old oak with a lobed canopy; ~10 m at scale 1. */
export function buildOakTree(seed: number): TreeGeometrySet {
  const highParts: THREE.BufferGeometry[] = [];
  highParts.push(
    finalizePart(
      makeTrunk(0.34, 0.58, 4.7, 8, 3),
      (y, _ny, out) => {
        out.set(0x5f4b36).multiplyScalar(0.82 + 0.24 * clamp(y / 4.7, 0, 1));
      },
      { base: 0.02, tip: 0.12, ref: 10 },
    ),
  );
  const flare = new THREE.ConeGeometry(0.95, 1.25, 7, 1, true);
  flare.translate(0, 0.45, 0);
  highParts.push(finalizePart(flare, 0x524030, { base: 0, tip: 0.06, ref: 10 }));

  const branchDefs = [
    { o: [0.18, 3.6, 0.06] as const, d: [0.78, 0.55, 0.24] as const, len: 2.4 },
    { o: [-0.14, 4.0, -0.08] as const, d: [-0.72, 0.6, -0.3] as const, len: 2.2 },
  ];
  for (const b of branchDefs) {
    const branch = makeTrunk(0.09, 0.2, b.len, 6, 2);
    orientAlong(branch, b.o[0], b.o[1], b.o[2], b.d[0], b.d[1], b.d[2]);
    highParts.push(finalizePart(branch, 0x5f4b36, { base: 0.08, tip: 0.3, ref: 10 }));
  }

  const rng = mulberry32(seed * 97 + 13);
  const blobs = [
    { x: 0.0, y: 7.5, z: 0.0, r: 2.7, c: 0x3d5c37 },
    { x: 2.0, y: 6.5, z: 0.6, r: 2.0, c: 0x45683d },
    { x: -1.9, y: 6.7, z: -0.5, r: 2.1, c: 0x3a5735 },
    { x: 0.5, y: 6.0, z: -1.8, r: 1.8, c: 0x41633b },
    { x: -0.6, y: 8.6, z: 0.5, r: 1.9, c: 0x4a7042 },
    { x: 0.8, y: 7.9, z: 1.7, r: 1.6, c: 0x446840 },
    { x: -1.2, y: 7.6, z: 1.2, r: 1.4, c: 0x385533 },
  ];
  for (let i = 0; i < blobs.length; i += 1) {
    const b = blobs[i];
    const blob = makeBlob(b.r, 2, seed + i * 5 + 1, 0.82, 0.24);
    blob.translate(b.x + (rng() - 0.5) * 0.4, b.y, b.z + (rng() - 0.5) * 0.4);
    highParts.push(finalizePart(blob, blobShade(b.c), { base: 0.32, tip: 0.92, ref: 10.5 }));
  }
  const high = mergeParts(highParts);

  const lowParts: THREE.BufferGeometry[] = [];
  lowParts.push(
    finalizePart(makeTrunk(0.34, 0.58, 4.7, 5, 1), 0x5f4b36, { base: 0.02, tip: 0.12, ref: 10 }),
  );
  const lowBlobs = [
    { x: 0, y: 7.4, z: 0, r: 3.0, c: 0x3d5c37 },
    { x: 1.8, y: 6.4, z: -0.7, r: 2.2, c: 0x446840 },
    { x: -1.7, y: 6.9, z: 0.8, r: 2.0, c: 0x3a5a36 },
  ];
  for (let i = 0; i < lowBlobs.length; i += 1) {
    const b = lowBlobs[i];
    const blob = makeBlob(b.r, 0, seed + i * 11, 0.85, 0.25);
    blob.translate(b.x, b.y, b.z);
    lowParts.push(finalizePart(blob, blobShade(b.c), { base: 0.32, tip: 0.92, ref: 10.5 }));
  }
  return { high, low: mergeParts(lowParts) };
}

/** Bare, twisted dead tree with sparse rust-coloured foliage; ~8.5 m at scale 1. */
export function buildDeadTree(seed: number): TreeGeometrySet {
  const highParts: THREE.BufferGeometry[] = [];
  highParts.push(
    finalizePart(
      makeTrunk(0.15, 0.36, 3.3, 7, 2),
      (y, _ny, out) => {
        out.set(0x6b5f52).multiplyScalar(0.82 + 0.25 * clamp(y / 3.3, 0, 1));
      },
      { base: 0.02, tip: 0.1, ref: 9 },
    ),
  );
  const upper = makeTrunk(0.07, 0.16, 2.9, 6, 2);
  upper.rotateZ(0.2);
  upper.rotateX(-0.12);
  upper.translate(0.02, 3.1, 0);
  highParts.push(finalizePart(upper, 0x6e6255, { base: 0.08, tip: 0.24, ref: 9 }));

  const branchDefs = [
    { o: [0.2, 3.1, 0.04] as const, d: [0.78, 0.5, 0.28] as const, len: 2.2, r: 0.18 },
    { o: [0.18, 3.7, 0.02] as const, d: [-0.74, 0.55, 0.32] as const, len: 2.4, r: 0.17 },
    { o: [0.3, 4.4, 0.06] as const, d: [0.22, 0.64, -0.72] as const, len: 2.1, r: 0.15 },
    { o: [0.42, 4.9, 0.08] as const, d: [-0.3, 0.8, 0.5] as const, len: 2.0, r: 0.13 },
    { o: [0.55, 5.4, 0.05] as const, d: [0.55, 0.72, -0.4] as const, len: 1.8, r: 0.11 },
  ];
  const tips: { x: number; y: number; z: number }[] = [];
  for (const b of branchDefs) {
    const len = Math.hypot(b.d[0], b.d[1], b.d[2]);
    const nx = b.d[0] / len;
    const ny = b.d[1] / len;
    const nz = b.d[2] / len;
    const branch = makeTrunk(b.r * 0.3, b.r, b.len, 5, 1);
    orientAlong(branch, b.o[0], b.o[1], b.o[2], nx, ny, nz);
    highParts.push(
      finalizePart(
        branch,
        (y, _ny, out) => {
          out.set(0x6b6053).multiplyScalar(0.85 + 0.2 * clamp(y / 6.5, 0, 1));
        },
        { base: 0.1, tip: 0.42, ref: 9 },
      ),
    );
    tips.push({
      x: b.o[0] + nx * b.len * 0.96,
      y: b.o[1] + ny * b.len * 0.96,
      z: b.o[2] + nz * b.len * 0.96,
    });
  }

  const rng = mulberry32(seed * 41 + 5);
  const leafColors = [0x7f4a2c, 0x73452d, 0x8c552f];
  for (let i = 0; i < 4; i += 1) {
    const tip = tips[i];
    const r = 0.95 + rng() * 0.5;
    const blob = makeBlob(r, 1, seed + i * 7 + 3, 0.72, 0.42);
    blob.translate(tip.x, tip.y + 0.1, tip.z);
    highParts.push(
      finalizePart(blob, blobShade(leafColors[i % leafColors.length], 0.35), {
        base: 0.5,
        tip: 0.98,
        ref: 9,
      }),
    );
  }
  const high = mergeParts(highParts);

  const lowParts: THREE.BufferGeometry[] = [];
  lowParts.push(
    finalizePart(makeTrunk(0.16, 0.36, 5.6, 5, 1), 0x6b5f52, { base: 0.02, tip: 0.22, ref: 9 }),
  );
  const lowBranchDefs = [branchDefs[0], branchDefs[2]];
  for (const b of lowBranchDefs) {
    const branch = makeTrunk(b.r * 0.3, b.r, b.len, 4, 1);
    orientAlong(branch, b.o[0], b.o[1], b.o[2], b.d[0], b.d[1], b.d[2]);
    lowParts.push(finalizePart(branch, 0x6e6255, { base: 0.1, tip: 0.4, ref: 9 }));
  }
  const lowBlob = makeBlob(1.35, 0, seed + 3, 0.75, 0.35);
  lowBlob.translate(tips[0].x, tips[0].y + 0.1, tips[0].z);
  lowParts.push(finalizePart(lowBlob, blobShade(0x7f4a2c, 0.35), { base: 0.5, tip: 0.95, ref: 9 }));
  return { high, low: mergeParts(lowParts) };
}

/** Weathered boulder with mossy top; unit-ish radius, bottom flattened for embedding. */
export function buildRock(seed: number): THREE.BufferGeometry {
  const g = makeBlob(1, 1, seed, 0.74, 0.34);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i);
    if (y < -0.38) pos.setY(i, -0.38 + (y + 0.38) * 0.15);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  const moss = new THREE.Color(0x6a7a48);
  return finalizePart(
    g,
    (y, ny, out) => {
      out.set(0x92938a).multiplyScalar(0.72 + 0.34 * clamp(y * 0.7 + 0.6, 0, 1));
      const mossMix = smoothstep(0.3, 0.8, ny) * clamp(y + 0.35, 0, 1) * 0.8;
      out.lerp(moss, mossMix);
    },
    { base: 0, tip: 0, ref: 1 },
  );
}

/** Low woodland shrub: a handful of leafy clumps. */
export function buildBush(seed: number): THREE.BufferGeometry {
  const rng = mulberry32(seed * 53 + 19);
  const parts: THREE.BufferGeometry[] = [];
  const defs = [
    { x: 0, y: 0.42, z: 0, r: 0.72, c: 0x3f5e38 },
    { x: 0.48, y: 0.32, z: 0.18, r: 0.55, c: 0x486b3e },
    { x: -0.42, y: 0.34, z: -0.15, r: 0.58, c: 0x3c5936 },
    { x: 0.08, y: 0.3, z: -0.45, r: 0.5, c: 0x44663c },
  ];
  for (let i = 0; i < defs.length; i += 1) {
    const d = defs[i];
    const blob = makeBlob(d.r, 1, seed + i * 3, 0.7, 0.36);
    blob.translate(d.x + (rng() - 0.5) * 0.15, d.y, d.z + (rng() - 0.5) * 0.15);
    parts.push(finalizePart(blob, blobShade(d.c, 0.5), { base: 0.1, tip: 0.55, ref: 1.3 }));
  }
  return mergeParts(parts);
}

/**
 * Grass tuft: 4 tapered, leaning blades. uv.y is the normalised height (used by
 * the wind shader) and vertex colours shade from dark roots to lighter tips.
 */
export function buildGrassClump(seed = 4242): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const root = new THREE.Color(0x273c1d);
  const mid = new THREE.Color(0x486434);
  const tip = new THREE.Color(0x6f8a48);
  const blades = 4;

  const push = (px: number, py: number, pz: number, u: number, v: number, c: THREE.Color): void => {
    positions.push(px, py, pz);
    normals.push(0, 1, 0);
    uvs.push(u, v);
    colors.push(c.r, c.g, c.b);
  };

  for (let b = 0; b < blades; b += 1) {
    const angle = (b / blades) * TAU + rng() * 0.7;
    const lean = 0.14 + rng() * 0.2;
    const h = 0.5 + rng() * 0.3;
    const w = 0.07 + rng() * 0.035;
    const ox = Math.cos(angle) * 0.06;
    const oz = Math.sin(angle) * 0.06;
    const lx = Math.cos(angle);
    const lz = Math.sin(angle);
    const wx = Math.cos(angle + Math.PI / 2);
    const wz = Math.sin(angle + Math.PI / 2);
    const midY = h * 0.55;
    const bendMid = lean * 0.32;
    const bw = w * 0.55;

    // Row 0: base
    const a0x = ox - wx * w * 0.5;
    const a0z = oz - wz * w * 0.5;
    const b0x = ox + wx * w * 0.5;
    const b0z = oz + wz * w * 0.5;
    // Row 1: mid
    const a1x = ox + lx * bendMid - wx * bw;
    const a1z = oz + lz * bendMid - wz * bw;
    const b1x = ox + lx * bendMid + wx * bw;
    const b1z = oz + lz * bendMid + wz * bw;
    // Tip
    const t2x = ox + lx * lean;
    const t2z = oz + lz * lean;

    push(a0x, 0, a0z, 0, 0, root);
    push(b0x, 0, b0z, 1, 0, root);
    push(b1x, midY, b1z, 1, 0.55, mid);

    push(a0x, 0, a0z, 0, 0, root);
    push(b1x, midY, b1z, 1, 0.55, mid);
    push(a1x, midY, a1z, 0, 0.55, mid);

    push(a1x, midY, a1z, 0, 0.55, mid);
    push(b1x, midY, b1z, 1, 0.55, mid);
    push(t2x, h, t2z, 0.5, 1, tip);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
}

/** Fern: five arching fronds. uv.y again drives the wind bend. */
export function buildFern(seed = 777): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const root = new THREE.Color(0x28401f);
  const tip = new THREE.Color(0x648547);
  const c = new THREE.Color();
  const fronds = 5;
  const rows = [0, 0.28, 0.55, 0.8, 1];

  const push = (px: number, py: number, pz: number, u: number, v: number): void => {
    positions.push(px, py, pz);
    normals.push(0, 1, 0);
    uvs.push(u, v);
    c.copy(root).lerp(tip, v);
    colors.push(c.r, c.g, c.b);
  };

  for (let f = 0; f < fronds; f += 1) {
    const angle = (f / fronds) * TAU + rng() * 0.5;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const px = Math.cos(angle + Math.PI / 2);
    const pz = Math.sin(angle + Math.PI / 2);
    const len = 0.95 + rng() * 0.35;
    const maxW = 0.2 + rng() * 0.06;
    const heights = [0.06, 0.42, 0.62, 0.55, 0.32];

    let prevL: [number, number, number] | null = null;
    let prevR: [number, number, number] | null = null;
    let prevT = 0;
    for (let r = 0; r < rows.length; r += 1) {
      const t = rows[r];
      const dist = t * len;
      const w = 0.02 + maxW * Math.sin(Math.min(t * 1.05, 1) * Math.PI);
      const cx = ca * dist;
      const cz = sa * dist;
      const cy = heights[r] * (0.8 + len * 0.2);
      const L: [number, number, number] = [cx - px * w * 0.5, cy, cz - pz * w * 0.5];
      const R: [number, number, number] = [cx + px * w * 0.5, cy, cz + pz * w * 0.5];
      if (prevL && prevR) {
        push(prevL[0], prevL[1], prevL[2], 0, prevT);
        push(prevR[0], prevR[1], prevR[2], 1, prevT);
        push(R[0], R[1], R[2], 1, t);
        push(prevL[0], prevL[1], prevL[2], 0, prevT);
        push(R[0], R[1], R[2], 1, t);
        push(L[0], L[1], L[2], 0, t);
      }
      prevL = L;
      prevR = R;
      prevT = t;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
}
