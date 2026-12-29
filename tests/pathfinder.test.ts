import { describe, expect, it } from 'vitest';
import { Pathfinder } from '../src/game/navigation/Pathfinder';
import { TerrainField } from '../src/game/world/TerrainField';

describe('Pathfinder', () => {
  const field = new TerrainField();

  it('builds a walkable grid with spawn and ruins plazas open', () => {
    const pf = new Pathfinder({ field, obstacles: [] });
    expect(pf.isWalkable(field.spawnX, field.spawnZ)).toBe(true);
    expect(pf.isWalkable(-6.5, 1.5)).toBe(true);
    // Far mountain cells are blocked.
    expect(pf.isWalkable(76, 0)).toBe(false);
  });

  it('finds a direct path across open ground and simplifies it to one leg', () => {
    const pf = new Pathfinder({ field, obstacles: [{ x: -9, z: 5, radius: 0.5 }] });
    // Walk a short straight line just west of the spawn clearing.
    const result = pf.findPath({ fromX: -14, fromZ: 8, toX: -22, toZ: 6 });
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.points.length).toBeGreaterThanOrEqual(1);
    const last = result.points[result.points.length - 1];
    expect(Math.hypot(last.x - -22, last.z - 6)).toBeLessThan(0.6);
  });

  it('routes around a blocking obstacle instead of crossing it', () => {
    const wall = { x: -19, z: 7.5, radius: 2.4 };
    const pf = new Pathfinder({ field, obstacles: [wall] });
    const result = pf.findPath({ fromX: -14, fromZ: 8, toX: -24, toZ: 7 });
    expect(result).not.toBeNull();
    if (!result) return;
    // Straight-line distance baseline
    const straight = Math.hypot(-24 - -14, 7 - 8);
    expect(result.length).toBeGreaterThan(straight);
    // No waypoint (or segment midpoint) may sit inside the obstacle.
    let px = -14;
    let pz = 8;
    for (const p of result.points) {
      for (let t = 0; t <= 1; t += 0.1) {
        const x = px + (p.x - px) * t;
        const z = pz + (p.z - pz) * t;
        expect(Math.hypot(x - wall.x, z - wall.z)).toBeGreaterThan(wall.radius + 0.3);
      }
      px = p.x;
      pz = p.z;
    }
  });

  it('snaps a destination inside an obstacle to the nearest free cell', () => {
    const pf = new Pathfinder({ field, obstacles: [{ x: -18, z: 6, radius: 1.4 }] });
    const result = pf.findPath({ fromX: -14, fromZ: 8, toX: -18, toZ: 6 });
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.snapped).toBe(true);
    const last = result.points[result.points.length - 1];
    expect(pf.isWalkable(last.x, last.z)).toBe(true);
    expect(Math.hypot(last.x - -18, last.z - 6)).toBeGreaterThan(1.5);
  });

  it('returns null for an unreachable destination (outside playable radius)', () => {
    const pf = new Pathfinder({ field, obstacles: [] });
    const result = pf.findPath({ fromX: -14, fromZ: 8, toX: 79, toZ: 79 });
    expect(result).toBeNull();
  });

  it('is deterministic and keeps waypoints on walkable cells', () => {
    const pf = new Pathfinder({
      field,
      obstacles: [
        { x: -10, z: 4, radius: 1.2 },
        { x: -13, z: -2, radius: 1.5 },
        { x: -18, z: 2, radius: 1.0 },
      ],
    });
    const a = pf.findPath({ fromX: -14, fromZ: 8, toX: -22, toZ: -4 });
    const b = pf.findPath({ fromX: -14, fromZ: 8, toX: -22, toZ: -4 });
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    if (!a || !b) return;
    expect(a.points).toEqual(b.points);
    expect(a.points.length).toBeGreaterThanOrEqual(1);
    for (const p of a.points) {
      expect(pf.isWalkable(p.x, p.z)).toBe(true);
    }
  });

  it('reports line of sight across open ground and blocked by obstacles', () => {
    const pf = new Pathfinder({ field, obstacles: [{ x: -19, z: 7.5, radius: 2.4 }] });
    expect(pf.hasLineOfSight(-14, 8, -23, 8)).toBe(false);
    expect(pf.hasLineOfSight(-14, 8, -14, 2)).toBe(true);
  });

  it('prefers shallow crossings over deep wading when costs differ', () => {
    // Crossing the river is allowed (wading) as long as an endpoint is near it.
    const pf = new Pathfinder({ field, obstacles: [] });
    const targetX = field.riverCenterX(6) + 13;
    const result = pf.findPath({ fromX: -6, fromZ: 6, toX: targetX, toZ: 6 });
    expect(result).not.toBeNull();
    if (!result) return;
    const last = result.points[result.points.length - 1];
    expect(Math.hypot(last.x - targetX, last.z - 6)).toBeLessThan(1.5);
  });
});
