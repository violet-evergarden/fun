import { describe, expect, it } from 'vitest';
import { ENEMY_STATS, isInMeleeArc, rollDamage } from '../src/game/entities/EnemyConfig';

describe('isInMeleeArc', () => {
  const dirX = Math.sin(0);
  const dirZ = Math.cos(0); // facing +Z

  it('hits a target straight ahead within range', () => {
    expect(isInMeleeArc(0, 0, dirX, dirZ, 0, 2.0, 3.0, Math.PI / 3)).toBe(true);
  });

  it('misses a target beyond range plus its radius', () => {
    expect(isInMeleeArc(0, 0, dirX, dirZ, 0, 3.5, 3.0, Math.PI / 3, 0.4)).toBe(false);
    expect(isInMeleeArc(0, 0, dirX, dirZ, 0, 3.2, 3.0, Math.PI / 3, 0.4)).toBe(true);
  });

  it('misses a target behind the attacker', () => {
    expect(isInMeleeArc(0, 0, dirX, dirZ, 0, -2.0, 3.0, Math.PI / 3)).toBe(false);
  });

  it('respects the half angle', () => {
    // 60 degrees off-axis, half-angle 45 deg -> miss; 30 deg -> hit.
    const off60 = [Math.sin(Math.PI / 3) * 2, Math.cos(Math.PI / 3) * 2] as const;
    const off30 = [Math.sin(Math.PI / 6) * 2, Math.cos(Math.PI / 6) * 2] as const;
    expect(isInMeleeArc(0, 0, dirX, dirZ, off60[0], off60[1], 3.0, Math.PI / 4)).toBe(false);
    expect(isInMeleeArc(0, 0, dirX, dirZ, off30[0], off30[1], 3.0, Math.PI / 4)).toBe(true);
  });

  it('target radius widens the effective arc for adjacent hits', () => {
    const off68 = [Math.sin((68 * Math.PI) / 180) * 2, Math.cos((68 * Math.PI) / 180) * 2] as const;
    expect(isInMeleeArc(0, 0, dirX, dirZ, off68[0], off68[1], 3.0, Math.PI / 3, 0)).toBe(false);
    expect(isInMeleeArc(0, 0, dirX, dirZ, off68[0], off68[1], 3.0, Math.PI / 3, 0.5)).toBe(true);
  });

  it('always hits a target on top of the attacker', () => {
    expect(isInMeleeArc(1, 1, 0, 1, 1, 1, 1.0, 0.2)).toBe(true);
  });
});

describe('rollDamage', () => {
  it('stays within the variance band and rounds to at least 1', () => {
    let seed = 0;
    const rng = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed & 0xffff) / 0x10000;
    };
    for (let i = 0; i < 200; i += 1) {
      const { amount } = rollDamage(rng, 34, 0.15, 0, 1);
      expect(amount).toBeGreaterThanOrEqual(Math.ceil(34 * 0.85));
      expect(amount).toBeLessThanOrEqual(Math.round(34 * 1.15));
    }
  });

  it('applies crit multiplier when the roll succeeds', () => {
    const alwaysCrit = rollDamage(() => 0, 30, 0, 0.2, 1.7);
    expect(alwaysCrit.crit).toBe(true);
    expect(alwaysCrit.amount).toBe(51);
    const neverCrit = rollDamage(() => 0.99, 30, 0, 0.2, 1.7);
    expect(neverCrit.crit).toBe(false);
    expect(neverCrit.amount).toBe(30);
  });
});

describe('ENEMY_STATS', () => {
  it('exposes both enemy kinds with sane numbers', () => {
    for (const stats of Object.values(ENEMY_STATS)) {
      expect(stats.maxHp).toBeGreaterThan(0);
      expect(stats.moveSpeed).toBeGreaterThan(0);
      expect(stats.aggroRadius).toBeLessThan(stats.leashRadius);
      expect(stats.attackHitRange).toBeGreaterThanOrEqual(stats.attackRange);
      expect(stats.damage).toBeGreaterThan(0);
      expect(stats.windupTime).toBeGreaterThan(0);
    }
    expect(ENEMY_STATS.brute.maxHp).toBeGreaterThan(ENEMY_STATS.wraith.maxHp);
    expect(ENEMY_STATS.brute.damage).toBeGreaterThan(ENEMY_STATS.wraith.damage);
    expect(ENEMY_STATS.brute.moveSpeed).toBeLessThan(ENEMY_STATS.wraith.moveSpeed);
  });
});
