/** Equipment & affix catalogue (pure data shared by gameplay, loot, UI and save). */

export type ItemSlot = 'weapon' | 'armor' | 'charm';
export type ItemRarity = 'common' | 'magic' | 'rare';

export type AffixStat =
  'damage' | 'health' | 'crit' | 'critDamage' | 'reduction' | 'potionHeal' | 'dodgeCooldown';

export interface Affix {
  stat: AffixStat;
  value: number;
}

export interface Item {
  id: string;
  name: string;
  slot: ItemSlot;
  rarity: ItemRarity;
  /** Implicit bonus of the slot, scaled by rarity (see slotBaseStat). */
  baseValue: number;
  affixes: Affix[];
  /** Which enemy family dropped the item. */
  source: string;
}

export interface GearStats {
  /** Additive damage fraction (+0.25 = +25% sword damage). */
  damageBonus: number;
  maxHealthBonus: number;
  /** Additive crit chance fraction. */
  critChanceBonus: number;
  /** Additive crit multiplier fraction (0.2 = +20 percentage points on the ×multiplier). */
  critDamageBonus: number;
  /** Fraction of incoming damage ignored (clamped when applied). */
  damageReduction: number;
  potionHealBonus: number;
  dodgeCooldownReduction: number;
}

export interface SlotInfo {
  slot: ItemSlot;
  label: string;
  baseLabel: string;
}

export const ITEM_SLOTS: SlotInfo[] = [
  { slot: 'weapon', label: '武器', baseLabel: '基础 · 斩击伤害' },
  { slot: 'armor', label: '护甲', baseLabel: '基础 · 所受伤害减免' },
  { slot: 'charm', label: '护符', baseLabel: '基础 · 药剂回复' },
];

export const RARITY_ORDER: ItemRarity[] = ['common', 'magic', 'rare'];

export interface RarityInfo {
  label: string;
  color: string;
  /** Inclusive range of rolled affixes. */
  affixCount: [number, number];
  /** Embers granted when salvaged at camp. */
  salvage: number;
}

export const RARITY_INFO: Record<ItemRarity, RarityInfo> = {
  common: { label: '普通', color: '#cbc5b4', affixCount: [0, 1], salvage: 2 },
  magic: { label: '魔法', color: '#86b4ff', affixCount: [1, 2], salvage: 5 },
  rare: { label: '稀有', color: '#ffcf5a', affixCount: [2, 3], salvage: 12 },
};

/** Implicit slot bonus by rarity. */
export const SLOT_BASE_VALUES: Record<ItemSlot, Record<ItemRarity, number>> = {
  weapon: { common: 0.08, magic: 0.14, rare: 0.22 },
  armor: { common: 0.06, magic: 0.1, rare: 0.15 },
  charm: { common: 10, magic: 15, rare: 20 },
};

export interface AffixInfo {
  label: string;
  format: (value: number) => string;
  ranges: Record<ItemRarity, [number, number]>;
}

const pct = (value: number): string => `${Math.round(value * 100)}%`;

export const AFFIX_INFO: Record<AffixStat, AffixInfo> = {
  damage: {
    label: '斩击伤害',
    format: (v) => `+${pct(v)}`,
    ranges: { common: [0.04, 0.08], magic: [0.08, 0.14], rare: [0.12, 0.2] },
  },
  health: {
    label: '最大生命',
    format: (v) => `+${Math.round(v)}`,
    ranges: { common: [10, 20], magic: [20, 35], rare: [30, 50] },
  },
  crit: {
    label: '暴击率',
    format: (v) => `+${pct(v)}`,
    ranges: { common: [0.02, 0.04], magic: [0.04, 0.06], rare: [0.05, 0.09] },
  },
  critDamage: {
    label: '暴击伤害',
    format: (v) => `+${pct(v)}`,
    ranges: { common: [0.08, 0.15], magic: [0.15, 0.25], rare: [0.2, 0.35] },
  },
  reduction: {
    label: '所受伤害减免',
    format: (v) => `+${pct(v)}`,
    ranges: { common: [0.02, 0.04], magic: [0.04, 0.07], rare: [0.06, 0.1] },
  },
  potionHeal: {
    label: '药剂回复',
    format: (v) => `+${Math.round(v)}`,
    ranges: { common: [6, 10], magic: [10, 18], rare: [15, 24] },
  },
  dodgeCooldown: {
    label: '影步冷却',
    format: (v) => `−${v.toFixed(2)}s`,
    ranges: { common: [0.03, 0.06], magic: [0.06, 0.1], rare: [0.09, 0.14] },
  },
};

export const AFFIX_STATS: AffixStat[] = Object.keys(AFFIX_INFO) as AffixStat[];
