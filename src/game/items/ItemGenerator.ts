/**
 * Deterministic loot generator. Every roll consumes only the caller-supplied rng,
 * so identical seeds always produce identical items.
 */
import {
  AFFIX_INFO,
  AFFIX_STATS,
  RARITY_INFO,
  RARITY_ORDER,
  SLOT_BASE_VALUES,
  type Affix,
  type AffixStat,
  type Item,
  type ItemRarity,
  type ItemSlot,
} from './ItemTypes';

export interface GenerateItemOptions {
  /** 最低稀有度（如 Boss 保底稀有）。 */
  minRarity?: ItemRarity;
  /** 0..1 的幸运值，提高高稀有度概率。 */
  luck?: number;
  /** 可选外部 id 片段；不给时用 rng 生成唯一 id。 */
  idSeed?: string;
}

const SLOTS: readonly ItemSlot[] = ['weapon', 'armor', 'charm'];

/** Stats rounded to integers; every other stat is rounded to two decimals. */
const INTEGER_STATS: ReadonlySet<AffixStat> = new Set<AffixStat>(['health', 'potionHeal']);

const BASE_NAMES: Record<ItemSlot, readonly string[]> = {
  weapon: ['灰烬残刃', '守夜长剑', '锈蚀弯刀', '碎星短剑'],
  armor: ['旅者皮甲', '灰林胸甲', '守墓人斗篷', '铁枝护甲'],
  charm: ['余温坠饰', '狼牙护符', '余烬圣徽', '林语骨环'],
};

const AFFIX_PREFIX: Record<AffixStat, string> = {
  damage: '锋锐的',
  health: '坚韧的',
  crit: '锐目的',
  critDamage: '残酷的',
  reduction: '庇护的',
  potionHeal: '疗愈的',
  dodgeCooldown: '轻盈的',
};

const AFFIX_SUFFIX: Record<AffixStat, string> = {
  damage: '锋锐',
  health: '坚韧',
  crit: '锐目',
  critDamage: '残酷',
  reduction: '庇护',
  potionHeal: '疗愈',
  dodgeCooldown: '轻盈',
};

/** Shared title pool used as a fallback prefix / suffix. */
const TITLE_POOL: readonly string[] = ['守夜', '余温', '孤狼', '破晓', '灰林', '残誓'];

/** Draw a float in [0, 1), guarding against rng implementations that return 1 or NaN. */
function unitRoll(rng: () => number): number {
  const value = rng();
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value >= 1 ? 1 - Number.EPSILON : value;
}

function clampLuck(luck: number): number {
  if (Number.isNaN(luck)) return 0;
  return Math.min(1, Math.max(0, luck));
}

function randomInt(rng: () => number, min: number, max: number): number {
  const raw = min + Math.floor(unitRoll(rng) * (max - min + 1));
  return Math.min(max, Math.max(min, raw));
}

function pickOne<T>(rng: () => number, pool: readonly T[]): T {
  const index = Math.min(pool.length - 1, Math.floor(unitRoll(rng) * pool.length));
  return pool[index];
}

function applyMinRarity(rarity: ItemRarity, minRarity?: ItemRarity): ItemRarity {
  if (!minRarity) return rarity;
  const floorIndex = RARITY_ORDER.indexOf(minRarity);
  const rarityIndex = RARITY_ORDER.indexOf(rarity);
  if (floorIndex <= rarityIndex) return rarity;
  return RARITY_ORDER[Math.min(floorIndex, RARITY_ORDER.length - 1)];
}

/** Roll an item rarity, boosting rare/magic odds with luck and raising to minRarity. */
export function rollRarity(rng: () => number, luck: number, minRarity?: ItemRarity): ItemRarity {
  const clampedLuck = clampLuck(luck);
  const rareChance = 0.08 + 0.3 * clampedLuck;
  const magicChance = 0.3 + 0.25 * clampedLuck;
  const commonChance = Math.max(0, 1 - magicChance - rareChance);
  const roll = unitRoll(rng);
  let rarity: ItemRarity;
  if (roll < commonChance) rarity = 'common';
  else if (roll < commonChance + magicChance) rarity = 'magic';
  else rarity = 'rare';
  return applyMinRarity(rarity, minRarity);
}

function rollSlot(rng: () => number): ItemSlot {
  return pickOne(rng, SLOTS);
}

function rollAffixValue(rng: () => number, stat: AffixStat, rarity: ItemRarity): number {
  const [lo, hi] = AFFIX_INFO[stat].ranges[rarity];
  const raw = lo + unitRoll(rng) * (hi - lo);
  const rounded = INTEGER_STATS.has(stat) ? Math.round(raw) : Math.round(raw * 100) / 100;
  return Math.min(hi, Math.max(lo, rounded));
}

function rollAffixes(rng: () => number, rarity: ItemRarity): Affix[] {
  const [minCount, maxCount] = RARITY_INFO[rarity].affixCount;
  const count = randomInt(rng, minCount, maxCount);
  const pool = [...AFFIX_STATS];
  const affixes: Affix[] = [];
  while (affixes.length < count && pool.length > 0) {
    const index = Math.min(pool.length - 1, Math.floor(unitRoll(rng) * pool.length));
    const [stat] = pool.splice(index, 1);
    affixes.push({ stat, value: rollAffixValue(rng, stat, rarity) });
  }
  return affixes;
}

function buildName(
  rng: () => number,
  slot: ItemSlot,
  rarity: ItemRarity,
  affixes: readonly Affix[],
): string {
  const baseName = pickOne(rng, BASE_NAMES[slot]);
  if (rarity === 'common') return baseName;
  const first = affixes[0];
  const prefix = first ? AFFIX_PREFIX[first.stat] : pickOne(rng, TITLE_POOL);
  if (rarity === 'magic') return `${prefix}${baseName}`;
  const second = affixes[1];
  const suffix = second ? AFFIX_SUFFIX[second.stat] : pickOne(rng, TITLE_POOL);
  return `${prefix}${baseName} · ${suffix}`;
}

function randomIdSegment(rng: () => number): string {
  const value = Math.floor(unitRoll(rng) * 0x1_0000_0000) >>> 0;
  return value.toString(36);
}

function resolveId(rng: () => number, idSeed?: string): string {
  if (idSeed !== undefined && idSeed.length > 0) return `it-${idSeed}`;
  return `it-${randomIdSegment(rng)}-${randomIdSegment(rng)}`;
}

/** Roll one complete item using only the supplied rng. */
export function generateItem(
  rng: () => number,
  source: string,
  options: GenerateItemOptions = {},
): Item {
  const rarity = rollRarity(rng, options.luck ?? 0, options.minRarity);
  const slot = rollSlot(rng);
  const baseValue = SLOT_BASE_VALUES[slot][rarity];
  const affixes = rollAffixes(rng, rarity);
  const name = buildName(rng, slot, rarity, affixes);
  const id = resolveId(rng, options.idSeed);
  return { id, name, slot, rarity, baseValue, affixes, source };
}
