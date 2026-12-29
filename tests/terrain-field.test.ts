import { describe, expect, it } from 'vitest';
import { TerrainField } from '../src/game/world/TerrainField';
import { fbm2D, mulberry32, valueNoise2D } from '../src/game/core/Noise';
import { damp, dampAngle, smoothstep } from '../src/game/core/MathUtils';

describe('noise', () => {
  it('is deterministic for a given seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 8; i += 1) expect(a()).toBe(b());
    expect(valueNoise2D(1.3, 2.7, 9)).toBe(valueNoise2D(1.3, 2.7, 9));
    expect(fbm2D(1.3, 2.7, 4, 9)).toBe(fbm2D(1.3, 2.7, 4, 9));
  });

  it('stays inside [0, 1]', () => {
    for (let i = 0; i < 200; i += 1) {
      const n = fbm2D(i * 0.37 - 10, i * 0.21 + 4, 4, 7);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
    }
  });
});

describe('math utils', () => {
  it('smoothstep clamps at both ends', () => {
    expect(smoothstep(0, 1, -2)).toBe(0);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5, 6);
  });

  it('damp converges towards the target', () => {
    expect(damp(0, 10, 10, 1)).toBeCloseTo(10, 3);
  });

  it('dampAngle takes the shortest arc across +/-PI', () => {
    const target = -Math.PI + 0.1;
    const next = dampAngle(Math.PI - 0.1, target, 100, 1);
    let diff = (next - target) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    if (diff < -Math.PI) diff += Math.PI * 2;
    expect(Math.abs(diff)).toBeLessThan(1e-6);
  });
});

describe('TerrainField', () => {
  const field = new TerrainField();

  it('carves a river channel below the water line', () => {
    for (const z of [-40, -10, 0, 15, 45]) {
      const x = field.riverCenterX(z);
      expect(field.heightAt(x, z)).toBeLessThan(field.waterLevel - 1.0);
      expect(field.waterDepthAt(x, z)).toBeGreaterThan(1.0);
    }
  });

  it('keeps land outside the channel above the water line', () => {
    for (const z of [-30, -5, 0, 20, 38]) {
      const x = field.riverCenterX(z);
      expect(field.heightAt(x - 16, z)).toBeGreaterThan(field.waterLevel + 0.3);
      expect(field.heightAt(x + 16, z)).toBeGreaterThan(field.waterLevel + 0.3);
    }
  });

  it('has a flat spawn clearing', () => {
    const { spawnX, spawnZ, spawnHeight } = field;
    expect(Math.abs(field.heightAt(spawnX, spawnZ) - spawnHeight)).toBeLessThan(0.02);
    expect(Math.abs(field.heightAt(spawnX + 2, spawnZ - 1) - spawnHeight)).toBeLessThan(0.05);
    expect(field.spawnHeight).toBeGreaterThan(field.waterLevel + 0.5);
  });

  it('flattens a plaza around the ruins', () => {
    const cx = -6.5;
    const cz = 1.5;
    const base = field.heightAt(cx, cz);
    expect(base).toBeCloseTo(field.ruinsHeight, 2);
    expect(Math.abs(field.heightAt(cx + 4, cz + 1) - base)).toBeLessThan(0.05);
    expect(Math.abs(field.heightAt(cx - 3, cz - 2.5) - base)).toBeLessThan(0.05);
  });

  it('flattens an open clearing for the boss arena', () => {
    const cx = -30;
    const cz = -10;
    const base = field.heightAt(cx, cz);
    expect(base).toBeCloseTo(field.bossArenaHeight, 2);
    expect(Math.abs(field.heightAt(cx + 6, cz - 3) - base)).toBeLessThan(0.06);
    expect(Math.abs(field.heightAt(cx - 4, cz + 5) - base)).toBeLessThan(0.06);
  });

  it('raises mountains at the world edge', () => {
    expect(field.heightAt(0, 78)).toBeGreaterThan(15);
    expect(field.heightAt(-78, 0)).toBeGreaterThan(15);
  });

  it('grid samples match heightAt exactly', () => {
    const ix = 37;
    const iz = 88;
    const x = -field.halfSize + ix * field.cellSize;
    const z = -field.halfSize + iz * field.cellSize;
    expect(field.heightAt(x, z)).toBeCloseTo(field.heights[iz * field.stride + ix], 5);
  });

  it('normals are unit length and vertical on flat ground', () => {
    const out = { x: 0, y: 0, z: 0 };
    field.normalAt(0, 0, out);
    expect(Math.hypot(out.x, out.y, out.z)).toBeCloseTo(1, 5);
    field.normalAt(field.spawnX, field.spawnZ, out);
    expect(out.y).toBeGreaterThan(0.98);
  });

  it('is deterministic across instances', () => {
    const other = new TerrainField();
    expect(Array.from(other.heights.subarray(0, 64))).toEqual(
      Array.from(field.heights.subarray(0, 64)),
    );
  });
});
