import { clamp, lerp, smoothstep } from '../core/MathUtils';
import { fbm2D } from '../core/Noise';
import { BOSS_ARENA, RUINS_CENTER } from './Layout';

export interface TerrainFieldOptions {
  halfSize?: number;
  resolution?: number;
  waterLevel?: number;
  seed?: number;
  spawnX?: number;
  spawnZ?: number;
}

/**
 * Pure-data terrain description shared by rendering, physics, gameplay and UI.
 *
 * The height map is an analytic function (rolling hills + a carved river valley
 * + flattened spawn clearing + mountains on the world edge) sampled once onto a
 * grid. Runtime queries (heightAt / normalAt) read the cached grid in O(1) so
 * that per-frame gameplay code never pays for noise evaluation.
 */
export class TerrainField {
  readonly halfSize: number;
  readonly resolution: number;
  readonly waterLevel: number;
  readonly seed: number;
  readonly cellSize: number;
  readonly stride: number;
  readonly spawnX: number;
  readonly spawnZ: number;
  readonly spawnHeight: number;
  readonly ruinsHeight: number;
  readonly bossArenaHeight: number;
  /** Row-major grid: heights[iz * stride + ix], x = -half + ix * cellSize. */
  readonly heights: Float32Array;

  constructor(options: TerrainFieldOptions = {}) {
    this.halfSize = options.halfSize ?? 80;
    this.resolution = options.resolution ?? 160;
    this.waterLevel = options.waterLevel ?? 0;
    this.seed = options.seed ?? 1337;
    this.spawnX = options.spawnX ?? -14;
    this.spawnZ = options.spawnZ ?? 8;
    this.stride = this.resolution + 1;
    this.cellSize = (this.halfSize * 2) / this.resolution;
    this.spawnHeight = this.naturalHeight(this.spawnX, this.spawnZ);
    this.ruinsHeight = this.naturalHeight(RUINS_CENTER.x, RUINS_CENTER.z);
    this.bossArenaHeight = this.naturalHeight(BOSS_ARENA.x, BOSS_ARENA.z);
    this.heights = new Float32Array(this.stride * this.stride);

    for (let iz = 0; iz <= this.resolution; iz += 1) {
      const z = -this.halfSize + iz * this.cellSize;
      for (let ix = 0; ix <= this.resolution; ix += 1) {
        const x = -this.halfSize + ix * this.cellSize;
        this.heights[iz * this.stride + ix] = this.rawHeight(x, z);
      }
    }
  }

  /** Center line (x) of the meandering river at a given z. */
  riverCenterX(z: number): number {
    return 13 + 7 * Math.sin(z * 0.05) + 2.6 * Math.sin(z * 0.13 + 1.2);
  }

  riverSlopeX(z: number): number {
    return 7 * 0.05 * Math.cos(z * 0.05) + 2.6 * 0.13 * Math.cos(z * 0.13 + 1.2);
  }

  /** Approximate horizontal distance from (x, z) to the river center line. */
  riverDistance(x: number, z: number): number {
    const cx = this.riverCenterX(z);
    const slope = this.riverSlopeX(z);
    return Math.abs(x - cx) / Math.sqrt(1 + slope * slope);
  }

  /** Terrain height before spawn flattening and edge mountains. */
  naturalHeight(x: number, z: number): number {
    const s = this.seed;
    let h =
      1.15 +
      fbm2D(x * 0.016 + 31.7, z * 0.016 - 12.3, 4, s) * 9.5 +
      fbm2D(x * 0.06 + 5.1, z * 0.06 + 7.7, 3, s + 1) * 1.4;

    // Guarantee that the land outside the channel stays above the water line.
    const bankMin = 0.55 + 0.3 * fbm2D(x * 0.09 + 3.3, z * 0.09 - 8.1, 2, s + 2);
    h = Math.max(h, bankMin);

    const d = this.riverDistance(x, z);

    // Riparian lowland shelf: within ~21 m of the river the terrain settles to
    // a gentle 0.9–1.9 m bank so the player and pathfinder can wade across.
    const lowland = 0.9 + fbm2D(x * 0.07 + 3.7, z * 0.07 - 5.2, 2, s + 9) * 1.0;
    const shelf = 1 - smoothstep(9, 21, d);
    h = lerp(h, lowland, shelf);

    // Carve the river bed with a walkable slope.
    const carve = 1 - smoothstep(2.8, 9.6, d);
    if (carve > 0) {
      const bed = -1.9 + fbm2D(x * 0.12 + 9.0, z * 0.12 + 2.0, 2, s + 3) * 0.45;
      h = lerp(h, bed, carve);
    }

    // A soft natural levee just outside the lowland.
    const ridge = Math.exp(-((d - 19.0) * (d - 19.0)) / 9.0);
    h += 0.38 * ridge * (0.6 + 0.4 * fbm2D(x * 0.07, z * 0.07, 2, s + 5));
    return h;
  }

  /** Final height including the spawn clearing and the surrounding mountains. */
  rawHeight(x: number, z: number): number {
    let h = this.naturalHeight(x, z);

    const ds = Math.hypot(x - this.spawnX, z - this.spawnZ);
    const flat = 1 - smoothstep(2.5, 8.5, ds);
    if (flat > 0) h = lerp(h, this.spawnHeight, flat);

    // Flat stone plaza under the ruins.
    const dr = Math.hypot(x - RUINS_CENTER.x, z - RUINS_CENTER.z);
    const plaza = 1 - smoothstep(3.8, 7.8, dr);
    if (plaza > 0) h = lerp(h, this.ruinsHeight, plaza);

    // Wide, flat clearing for the Ember Warden boss arena.
    const da = Math.hypot(x - BOSS_ARENA.x, z - BOSS_ARENA.z);
    const arena = 1 - smoothstep(5.5, 10.5, da);
    if (arena > 0) h = lerp(h, this.bossArenaHeight, arena);

    const edge = smoothstep(54, 80, Math.max(Math.abs(x), Math.abs(z)));
    if (edge > 0) {
      h += edge * (24 + fbm2D(x * 0.07 + 4.2, z * 0.07 + 1.8, 3, this.seed + 4) * 12);
    }
    return h;
  }

  /** Bilinearly sampled terrain height at any world position. */
  heightAt(x: number, z: number): number {
    const gx = clamp((x + this.halfSize) / this.cellSize, 0, this.resolution);
    const gz = clamp((z + this.halfSize) / this.cellSize, 0, this.resolution);
    const ix = Math.min(Math.floor(gx), this.resolution - 1);
    const iz = Math.min(Math.floor(gz), this.resolution - 1);
    const fx = gx - ix;
    const fz = gz - iz;
    const row0 = iz * this.stride;
    const row1 = row0 + this.stride;
    const h00 = this.heights[row0 + ix];
    const h10 = this.heights[row0 + ix + 1];
    const h01 = this.heights[row1 + ix];
    const h11 = this.heights[row1 + ix + 1];
    return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
  }

  /** Unit surface normal from central differences on the height grid. */
  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void {
    const e = this.cellSize * 0.75;
    const dx = this.heightAt(x - e, z) - this.heightAt(x + e, z);
    const dz = this.heightAt(x, z - e) - this.heightAt(x, z + e);
    const nx = dx / (2 * e);
    const nz = dz / (2 * e);
    const inv = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
    out.x = nx * inv;
    out.y = inv;
    out.z = nz * inv;
  }

  /** Normal.y at (x, z): 1 is flat, 0 is a vertical wall. */
  slopeAt(x: number, z: number): number {
    const e = this.cellSize * 0.75;
    const dx = this.heightAt(x - e, z) - this.heightAt(x + e, z);
    const dz = this.heightAt(x, z - e) - this.heightAt(x, z + e);
    const nx = dx / (2 * e);
    const nz = dz / (2 * e);
    return 1 / Math.sqrt(nx * nx + 1 + nz * nz);
  }

  /** Positive when the point is under the water surface. */
  waterDepthAt(x: number, z: number): number {
    return this.waterLevel - this.heightAt(x, z);
  }

  isInside(x: number, z: number, margin = 0): boolean {
    const limit = this.halfSize - margin;
    return x >= -limit && x <= limit && z >= -limit && z <= limit;
  }
}
