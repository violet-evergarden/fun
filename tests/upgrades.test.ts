import { describe, expect, it } from 'vitest';
import {
  UPGRADES,
  computeModifiers,
  findUpgrade,
  initialUpgrades,
  upgradeCost,
} from '../src/game/progression/Upgrades';

describe('Upgrades', () => {
  it('starts with sane base modifiers', () => {
    const mods = computeModifiers(initialUpgrades());
    expect(mods).toEqual({
      damageMultiplier: 1,
      maxHealth: 100,
      dodgeCooldown: 0.85,
      dodgeCost: 26,
      maxPotions: 3,
    });
  });

  it('scales each track with its level', () => {
    const mods = computeModifiers({ edge: 3, vigor: 2, swiftness: 1, alchemy: 2 });
    expect(mods.damageMultiplier).toBeCloseTo(1.6, 5);
    expect(mods.maxHealth).toBe(150);
    expect(mods.dodgeCooldown).toBeCloseTo(0.73, 5);
    expect(mods.dodgeCost).toBe(22);
    expect(mods.maxPotions).toBe(5);
  });

  it('returns ascending costs and null at max level', () => {
    for (const def of UPGRADES) {
      expect(def.costs.length).toBe(def.maxLevel);
      for (let l = 1; l < def.costs.length; l += 1) {
        expect(def.costs[l]).toBeGreaterThan(def.costs[l - 1]);
      }
      expect(upgradeCost(def, 0)).toBe(def.costs[0]);
      expect(upgradeCost(def, def.maxLevel - 1)).toBe(def.costs[def.maxLevel - 1]);
      expect(upgradeCost(def, def.maxLevel)).toBeNull();
    }
  });

  it('descriptions reflect the level', () => {
    const edge = findUpgrade('edge');
    expect(edge.description(0)).toContain('+0%');
    expect(edge.description(2)).toContain('+40%');
    expect(findUpgrade('vigor').description(3)).toContain('175');
    expect(findUpgrade('alchemy').description(2)).toContain('5');
  });
});
