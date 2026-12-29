import { PLAYABLE_RADIUS } from '../world/Layout';
import type { TerrainField } from '../world/TerrainField';

export interface ObstacleCircle {
  x: number;
  z: number;
  radius: number;
}

export interface PathRequest {
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
}

export interface PathResult {
  /** Smoothed waypoints ending at the (snapped) destination. */
  points: { x: number; z: number }[];
  /** Total polyline length in metres. */
  length: number;
  /** True when the destination had to be moved out of an obstacle. */
  snapped: boolean;
}

export interface PathfinderOptions {
  field: TerrainField;
  obstacles: ObstacleCircle[];
  cellSize?: number;
  /** Extra clearance added around every obstacle (default 0.55 m). */
  obstaclePadding?: number;
}

const SQRT2 = Math.SQRT2;
const MAX_HEIGHT = 13.2;
const MIN_SLOPE = 0.72;

/**
 * Grid A* navigator over the terrain height field.
 *
 * Walkability combines terrain height/slope with circular obstacle claims
 * (trees, rocks, ruins) and the circular world boundary. Rivers stay walkable
 * at a higher traversal cost (wading). Paths are string-pulled with a grid
 * line-of-sight test so the player walks straight segments instead of zigzags.
 */
export class Pathfinder {
  readonly cellSize: number;
  readonly size: number;
  readonly originX: number;
  readonly originZ: number;
  readonly walkable: Uint8Array;
  /** Terrain traversal cost multiplier (1 = normal, >1 = wading / rough). */
  readonly terrainCost: Float32Array;

  private readonly obstacles: ObstacleCircle[];

  // A* scratch buffers (reused between queries).
  private readonly gScore: Float32Array;
  private readonly fScore: Float32Array;
  private readonly cameFrom: Int32Array;
  private readonly closed: Uint8Array;
  private readonly inOpen: Uint8Array;
  private readonly heap: Int32Array;
  private heapSize = 0;

  constructor(options: PathfinderOptions) {
    this.cellSize = options.cellSize ?? 1.0;
    this.size = Math.ceil((PLAYABLE_RADIUS * 2) / this.cellSize);
    this.originX = -PLAYABLE_RADIUS;
    this.originZ = -PLAYABLE_RADIUS;
    this.obstacles = options.obstacles;
    const total = this.size * this.size;
    this.walkable = new Uint8Array(total);
    this.terrainCost = new Float32Array(total);
    this.gScore = new Float32Array(total);
    this.fScore = new Float32Array(total);
    this.cameFrom = new Int32Array(total);
    this.closed = new Uint8Array(total);
    this.inOpen = new Uint8Array(total);
    this.heap = new Int32Array(total);

    this.buildGrid(options.field, options.obstaclePadding ?? 0.55);
  }

  private buildGrid(field: TerrainField, padding: number): void {
    const { size, cellSize, originX, originZ, walkable, terrainCost } = this;
    for (let j = 0; j < size; j += 1) {
      const z = originZ + (j + 0.5) * cellSize;
      for (let i = 0; i < size; i += 1) {
        const idx = j * size + i;
        const x = originX + (i + 0.5) * cellSize;
        if (Math.hypot(x, z) > PLAYABLE_RADIUS - 1.2) {
          walkable[idx] = 0;
          terrainCost[idx] = 1;
          continue;
        }
        const h = field.heightAt(x, z);
        const slope = field.slopeAt(x, z);
        if (h > MAX_HEIGHT || slope < MIN_SLOPE) {
          walkable[idx] = 0;
          terrainCost[idx] = 1;
          continue;
        }
        let cost = 1;
        // Wading in deeper water is slower than walking on land.
        const depth = field.waterDepthAt(x, z);
        if (depth > 0.25) cost += 1.6;
        else if (depth > 0.05) cost += 0.4;
        // Prefer flatter ground slightly.
        cost += (1 - slope) * 0.5;
        walkable[idx] = 1;
        terrainCost[idx] = cost;
      }
    }

    for (const ob of this.obstacles) {
      const r = ob.radius + padding;
      const r2 = r * r;
      const minI = Math.max(0, Math.floor((ob.x - r - originX) / cellSize) - 1);
      const maxI = Math.min(size - 1, Math.ceil((ob.x + r - originX) / cellSize) + 1);
      const minJ = Math.max(0, Math.floor((ob.z - r - originZ) / cellSize) - 1);
      const maxJ = Math.min(size - 1, Math.ceil((ob.z + r - originZ) / cellSize) + 1);
      for (let j = minJ; j <= maxJ; j += 1) {
        const cz = originZ + (j + 0.5) * cellSize;
        for (let i = minI; i <= maxI; i += 1) {
          const cx = originX + (i + 0.5) * cellSize;
          const dx = cx - ob.x;
          const dz = cz - ob.z;
          if (dx * dx + dz * dz <= r2) walkable[j * size + i] = 0;
        }
      }
    }
  }

  private cellOf(x: number, z: number): { i: number; j: number } {
    return {
      i: Math.min(this.size - 1, Math.max(0, Math.floor((x - this.originX) / this.cellSize))),
      j: Math.min(this.size - 1, Math.max(0, Math.floor((z - this.originZ) / this.cellSize))),
    };
  }

  private centerX(i: number): number {
    return this.originX + (i + 0.5) * this.cellSize;
  }

  private centerZ(j: number): number {
    return this.originZ + (j + 0.5) * this.cellSize;
  }

  isWalkable(x: number, z: number): boolean {
    const { i, j } = this.cellOf(x, z);
    return this.walkable[j * this.size + i] === 1;
  }

  /** Nearest walkable cell centre within `maxRadius` cells, or null. */
  nearestWalkable(x: number, z: number, maxRadius = 8): { x: number; z: number } | null {
    const { i, j } = this.cellOf(x, z);
    if (this.walkable[j * this.size + i] === 1) return { x, z };
    let best: { x: number; z: number } | null = null;
    let bestDist = Infinity;
    for (let ring = 1; ring <= maxRadius; ring += 1) {
      for (let dj = -ring; dj <= ring; dj += 1) {
        for (let di = -ring; di <= ring; di += 1) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== ring) continue;
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= this.size || nj >= this.size) continue;
          if (this.walkable[nj * this.size + ni] !== 1) continue;
          const wx = this.centerX(ni);
          const wz = this.centerZ(nj);
          const d = (wx - x) * (wx - x) + (wz - z) * (wz - z);
          if (d < bestDist) {
            bestDist = d;
            best = { x: wx, z: wz };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  private heuristic(i: number, j: number, gi: number, gj: number): number {
    const dx = Math.abs(i - gi);
    const dy = Math.abs(j - gj);
    return (Math.max(dx, dy) + (SQRT2 - 1) * Math.min(dx, dy)) * this.cellSize;
  }

  private heapPush(index: number): void {
    let pos = this.heapSize;
    this.heapSize += 1;
    this.heap[pos] = index;
    while (pos > 0) {
      const parent = (pos - 1) >> 1;
      if (this.fScore[this.heap[parent]] <= this.fScore[this.heap[pos]]) break;
      const tmp = this.heap[parent];
      this.heap[parent] = this.heap[pos];
      this.heap[pos] = tmp;
      pos = parent;
    }
  }

  private heapPop(): number {
    const top = this.heap[0];
    this.heapSize -= 1;
    if (this.heapSize > 0) {
      this.heap[0] = this.heap[this.heapSize];
      let pos = 0;
      for (;;) {
        const left = pos * 2 + 1;
        const right = left + 1;
        let smallest = pos;
        if (
          left < this.heapSize &&
          this.fScore[this.heap[left]] < this.fScore[this.heap[smallest]]
        ) {
          smallest = left;
        }
        if (
          right < this.heapSize &&
          this.fScore[this.heap[right]] < this.fScore[this.heap[smallest]]
        ) {
          smallest = right;
        }
        if (smallest === pos) break;
        const tmp = this.heap[pos];
        this.heap[pos] = this.heap[smallest];
        this.heap[smallest] = tmp;
        pos = smallest;
      }
    }
    return top;
  }

  /** True when the straight segment between two world points stays on walkable cells. */
  hasLineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const dist = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(dist / (this.cellSize * 0.35)));
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      const x = ax + dx * t;
      const z = az + dz * t;
      if (!this.isWalkable(x, z)) return false;
    }
    return true;
  }

  /**
   * Find a route between two world positions. Returns null when either endpoint
   * has no walkable cell nearby or no path exists.
   */
  findPath(request: PathRequest): PathResult | null {
    const start = this.nearestWalkable(request.fromX, request.fromZ, 6);
    const goalCell = this.nearestWalkable(request.toX, request.toZ, 10);
    if (!start || !goalCell) return null;

    const { size, cellSize, walkable, terrainCost } = this;
    this.gScore.fill(Infinity);
    this.closed.fill(0);
    this.inOpen.fill(0);
    this.cameFrom.fill(-1);
    this.heapSize = 0;

    const sI = this.cellOf(start.x, start.z);
    const gI = this.cellOf(goalCell.x, goalCell.z);
    const startIdx = sI.j * size + sI.i;
    const goalIdx = gI.j * size + gI.i;
    if (walkable[startIdx] !== 1 || walkable[goalIdx] !== 1) return null;
    if (startIdx === goalIdx) {
      return {
        points: [{ x: goalCell.x, z: goalCell.z }],
        length: Math.hypot(goalCell.x - request.fromX, goalCell.z - request.fromZ),
        snapped: Math.hypot(goalCell.x - request.toX, goalCell.z - request.toZ) > 0.05,
      };
    }

    this.gScore[startIdx] = 0;
    this.fScore[startIdx] = this.heuristic(sI.i, sI.j, gI.i, gI.j);
    this.heapPush(startIdx);
    this.inOpen[startIdx] = 1;

    let found = false;
    while (this.heapSize > 0) {
      const current = this.heapPop();
      if (this.closed[current] === 1) continue;
      this.closed[current] = 1;
      if (current === goalIdx) {
        found = true;
        break;
      }
      const ci = current % size;
      const cj = (current - ci) / size;
      for (let dj = -1; dj <= 1; dj += 1) {
        for (let di = -1; di <= 1; di += 1) {
          if (di === 0 && dj === 0) continue;
          const ni = ci + di;
          const nj = cj + dj;
          if (ni < 0 || nj < 0 || ni >= size || nj >= size) continue;
          const nIdx = nj * size + ni;
          if (walkable[nIdx] !== 1 || this.closed[nIdx] === 1) continue;
          if (di !== 0 && dj !== 0) {
            // No corner cutting: both orthogonal neighbours must be open.
            if (walkable[cj * size + ni] !== 1 || walkable[nj * size + ci] !== 1) continue;
          }
          const step = (di !== 0 && dj !== 0 ? SQRT2 : 1) * cellSize * terrainCost[nIdx];
          const tentative = this.gScore[current] + step;
          if (tentative < this.gScore[nIdx]) {
            this.gScore[nIdx] = tentative;
            this.cameFrom[nIdx] = current;
            this.fScore[nIdx] = tentative + this.heuristic(ni, nj, gI.i, gI.j);
            if (this.inOpen[nIdx] !== 1) {
              this.inOpen[nIdx] = 1;
              this.heapPush(nIdx);
            }
          }
        }
      }
    }
    if (!found) return null;

    // Reconstruct cell centres from start to goal.
    const raw: { x: number; z: number }[] = [];
    let cursor = goalIdx;
    let guard = 0;
    while (cursor !== -1 && guard < 100000) {
      guard += 1;
      const ci = cursor % size;
      const cj = (cursor - ci) / size;
      raw.push({ x: this.centerX(ci), z: this.centerZ(cj) });
      if (cursor === startIdx) break;
      cursor = this.cameFrom[cursor];
    }
    raw.reverse();
    raw[0] = { x: request.fromX, z: request.fromZ };
    const snapped = Math.hypot(goalCell.x - request.toX, goalCell.z - request.toZ) > 0.05;
    // The destination keeps its exact click position when its cell was free.
    raw[raw.length - 1] = snapped ? goalCell : { x: request.toX, z: request.toZ };

    // String pulling: greedily skip intermediate cells that are in line of sight.
    const smoothed: { x: number; z: number }[] = [raw[0]];
    let anchor = 0;
    while (anchor < raw.length - 1) {
      let next = anchor + 1;
      for (let probe = raw.length - 1; probe > anchor + 1; probe -= 1) {
        if (this.hasLineOfSight(raw[anchor].x, raw[anchor].z, raw[probe].x, raw[probe].z)) {
          next = probe;
          break;
        }
      }
      smoothed.push(raw[next]);
      anchor = next;
    }

    // Drop the starting point (the player is already there).
    const points = smoothed.slice(1);
    let length = 0;
    let px = request.fromX;
    let pz = request.fromZ;
    for (const p of points) {
      length += Math.hypot(p.x - px, p.z - pz);
      px = p.x;
      pz = p.z;
    }
    return { points, length, snapped };
  }
}
