/** Ember shrine upgrade catalogue and derived player modifiers (pure data). */

export type UpgradeId = 'edge' | 'vigor' | 'swiftness' | 'alchemy';

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  maxLevel: number;
  /** Ember cost for each level, index = current level before purchase. */
  costs: number[];
  /** Human readable effect at a given level. */
  description: (level: number) => string;
}

export const UPGRADES: UpgradeDef[] = [
  {
    id: 'edge',
    name: '锋刃祝祷',
    maxLevel: 3,
    costs: [2, 8, 16],
    description: (level) => `斩击伤害 +${level * 20}%`,
  },
  {
    id: 'vigor',
    name: '炉心血脉',
    maxLevel: 3,
    costs: [2, 8, 16],
    description: (level) => `最大生命 ${100 + level * 25}`,
  },
  {
    id: 'swiftness',
    name: '烬影疾行',
    maxLevel: 3,
    costs: [2, 8, 16],
    description: (level) =>
      `影步冷却 ${(0.85 - level * 0.12).toFixed(2)}s · 耐力消耗 ${26 - level * 4}`,
  },
  {
    id: 'alchemy',
    name: '药剂师之艺',
    maxLevel: 2,
    costs: [4, 12],
    description: (level) => `余烬药剂携带上限 ${3 + level}`,
  },
];

export type UpgradeLevels = Record<UpgradeId, number>;

export function initialUpgrades(): UpgradeLevels {
  return { edge: 0, vigor: 0, swiftness: 0, alchemy: 0 };
}

export interface PlayerModifiers {
  damageMultiplier: number;
  maxHealth: number;
  dodgeCooldown: number;
  dodgeCost: number;
  maxPotions: number;
}

export function computeModifiers(levels: UpgradeLevels): PlayerModifiers {
  return {
    damageMultiplier: 1 + levels.edge * 0.2,
    maxHealth: 100 + levels.vigor * 25,
    dodgeCooldown: Math.max(0.4, 0.85 - levels.swiftness * 0.12),
    dodgeCost: Math.max(10, 26 - levels.swiftness * 4),
    maxPotions: 3 + levels.alchemy,
  };
}

export function findUpgrade(id: UpgradeId): UpgradeDef {
  const def = UPGRADES.find((u) => u.id === id);
  if (!def) throw new Error(`Unknown upgrade: ${id}`);
  return def;
}

/** Cost of the next level, or null when already at max level. */
export function upgradeCost(def: UpgradeDef, currentLevel: number): number | null {
  if (currentLevel >= def.maxLevel) return null;
  return def.costs[currentLevel] ?? null;
}
