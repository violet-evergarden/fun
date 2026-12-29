import { describe, expect, it } from 'vitest';
import { ENEMY_STATS, isInMeleeArc, type EnemyKind } from '../src/game/entities/EnemyConfig';
import { buildEnemyGeometries } from '../src/game/entities/EnemyGeometry';

const OTHER_KINDS: EnemyKind[] = ['wraith', 'brute', 'acolyte'];

describe('Ember Warden stats', () => {
  it('uses the tuned boss numbers', () => {
    const warden = ENEMY_STATS.warden;
    expect(warden.kind).toBe('warden');
    expect(warden.name).toBe('烬冠守卫');
    expect(warden.maxHp).toBe(520);
    expect(warden.moveSpeed).toBe(3.2);
    expect(warden.aggroRadius).toBe(16);
    expect(warden.leashRadius).toBe(42);
    expect(warden.attackRange).toBe(3.7);
    expect(warden.attackHitRange).toBe(4.4);
    expect(warden.attackHalfAngleDeg).toBe(180);
    expect(warden.damage).toBe(24);
    expect(warden.windupTime).toBe(1.0);
    expect(warden.recoverTime).toBe(0.9);
    expect(warden.hitstunTime).toBe(0.05);
    expect(warden.radius).toBe(0.85);
    expect(warden.halfHeight).toBe(1.0);
    expect(warden.scale).toBe(1.75);
    expect(warden.knockbackScale).toBe(0.6);
    expect(warden.respawnTime).toBe(30);
    expect(warden.ranged).toBe(false);
    expect(warden.volley).toBe(true);
    expect(warden.volleyRange).toBe(13);
    expect(warden.volleyCount).toBe(3);
    expect(warden.volleySpreadRad).toBe(0.28);
    expect(warden.volleyCooldown).toBe(6.5);
    expect(warden.volleyDamage).toBe(14);
    expect(warden.volleySpeed).toBe(10.5);
  });

  it('is the toughest enemy in every offensive and defensive stat', () => {
    const warden = ENEMY_STATS.warden;
    for (const kind of OTHER_KINDS) {
      const stats = ENEMY_STATS[kind];
      expect(warden.maxHp).toBeGreaterThan(stats.maxHp);
      expect(warden.damage).toBeGreaterThan(stats.damage);
      if (!stats.ranged) {
        expect(warden.attackHitRange).toBeGreaterThan(stats.attackHitRange);
      }
      expect(stats.volley).toBe(false);
    }
  });

  it('keeps every enemy kind valid for the combat rules', () => {
    for (const stats of Object.values(ENEMY_STATS)) {
      expect(stats.aggroRadius).toBeLessThan(stats.leashRadius);
      expect(stats.attackHitRange).toBeGreaterThanOrEqual(stats.attackRange);
      expect(stats.damage).toBeGreaterThan(0);
      expect(stats.windupTime).toBeGreaterThan(0);
      expect(stats.volleyCount).toBeGreaterThanOrEqual(1);
      if (stats.volley) {
        expect(stats.volleyRange).toBeGreaterThanOrEqual(stats.attackRange);
        expect(stats.volleySpreadRad).toBeGreaterThan(0);
        expect(stats.volleyCooldown).toBeGreaterThan(0);
        expect(stats.volleyDamage).toBeGreaterThan(0);
        expect(stats.volleySpeed).toBeGreaterThan(0);
      }
    }
  });
});

describe('Ember Warden attacks', () => {
  const warden = ENEMY_STATS.warden;

  it('melee slam is a full-circle shockwave', () => {
    const halfArc = (warden.attackHalfAngleDeg * Math.PI) / 180;
    const fx = Math.sin(0);
    const fz = Math.cos(0);
    const reach = warden.attackHitRange;
    // Directly behind the boss at close range still gets hit.
    expect(isInMeleeArc(0, 0, fx, fz, 0, -3.5, reach, halfArc, 0.44)).toBe(true);
    expect(isInMeleeArc(0, 0, fx, fz, -3.5, 0, reach, halfArc, 0.44)).toBe(true);
    // Beyond reach + player radius it misses.
    expect(isInMeleeArc(0, 0, fx, fz, 0, reach + 0.44 + 0.1, reach, halfArc, 0.44)).toBe(false);
  });

  it('volley fans three orbs inside the telegraph cone', () => {
    const offsets: number[] = [];
    for (let i = 0; i < warden.volleyCount; i += 1) {
      const t = warden.volleyCount > 1 ? i / (warden.volleyCount - 1) : 0.5;
      offsets.push((t * 2 - 1) * warden.volleySpreadRad);
    }
    expect(offsets).toEqual([-warden.volleySpreadRad, 0, warden.volleySpreadRad]);
    for (const offset of offsets) {
      expect(Math.abs(offset)).toBeLessThan(0.42);
    }
  });

  it('volley cooldown is longer than the windup + recover cycle', () => {
    expect(warden.volleyCooldown).toBeGreaterThan(warden.windupTime + warden.recoverTime);
  });
});

describe('Ember Warden geometry', () => {
  it('builds towering armoured body, arm and ember parts', () => {
    const set = buildEnemyGeometries('warden');
    for (const part of [set.body, set.arm, set.ember]) {
      expect(part.getAttribute('position').count).toBeGreaterThan(0);
    }
    set.body.computeBoundingBox();
    set.arm.computeBoundingBox();
    set.ember.computeBoundingBox();
    const bodyBox = set.body.boundingBox;
    const armBox = set.arm.boundingBox;
    const emberBox = set.ember.boundingBox;
    expect(bodyBox).not.toBeNull();
    expect(armBox).not.toBeNull();
    expect(emberBox).not.toBeNull();
    if (bodyBox && armBox && emberBox) {
      // Local model is ~2.6 m to the helm and ~3 m to the crown tip.
      expect(bodyBox.max.y).toBeGreaterThan(2.5);
      expect(bodyBox.max.y).toBeLessThan(3.4);
      expect(bodyBox.min.y).toBeGreaterThan(-0.1);
      // Arm hangs below the shoulder pivot and ends near the greatsword grip.
      expect(armBox.min.y).toBeLessThan(-0.9);
      expect(armBox.max.y).toBeLessThanOrEqual(0.1);
      // Ember includes chest cracks/core (~1.4 m up), eyes, crown gem and sword runes.
      expect(emberBox.max.y).toBeGreaterThan(2.4);
      expect(emberBox.min.y).toBeGreaterThan(0.8);
      expect(emberBox.min.y).toBeLessThan(1.6);
    }
    set.body.dispose();
    set.arm.dispose();
    set.ember.dispose();
  });
});
