import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/game/core/Noise';
import {
  computeGearStats,
  emptyGearStats,
  formatAffix,
  formatBase,
  salvageValue,
  slotBaseValue,
} from '../src/game/items/Equipment';
import {
  generateItem,
  rollRarity,
  type GenerateItemOptions,
} from '../src/game/items/ItemGenerator';
import {
  AFFIX_INFO,
  AFFIX_STATS,
  RARITY_INFO,
  RARITY_ORDER,
  SLOT_BASE_VALUES,
  type AffixStat,
  type Item,
  type ItemRarity,
  type ItemSlot,
} from '../src/game/items/ItemTypes';

const SLOT_BASE_NAMES: Record<ItemSlot, readonly string[]> = {
  weapon: ['灰烬残刃', '守夜长剑', '锈蚀弯刀', '碎星短剑'],
  armor: ['旅者皮甲', '灰林胸甲', '守墓人斗篷', '铁枝护甲'],
  charm: ['余温坠饰', '狼牙护符', '余烬圣徽', '林语骨环'],
};

const INTEGER_STATS: readonly AffixStat[] = ['health', 'potionHeal'];

const PREFIX_BY_STAT: Record<AffixStat, string> = {
  damage: '锋锐的',
  health: '坚韧的',
  crit: '锐目的',
  critDamage: '残酷的',
  reduction: '庇护的',
  potionHeal: '疗愈的',
  dodgeCooldown: '轻盈的',
};

const SUFFIX_BY_STAT: Record<AffixStat, string> = {
  damage: '锋锐',
  health: '坚韧',
  crit: '锐目',
  critDamage: '残酷',
  reduction: '庇护',
  potionHeal: '疗愈',
  dodgeCooldown: '轻盈',
};

function countRarities(rng: () => number, luck: number, total: number): Record<ItemRarity, number> {
  const counts: Record<ItemRarity, number> = { common: 0, magic: 0, rare: 0 };
  for (let i = 0; i < total; i += 1) {
    counts[rollRarity(rng, luck)] += 1;
  }
  return counts;
}

describe('ItemGenerator', () => {
  it('produces identical items for identical seeds', () => {
    const optionsList: GenerateItemOptions[] = [
      {},
      { luck: 0.35 },
      { luck: 1, minRarity: 'magic' },
      { minRarity: 'rare', idSeed: 'fixed-1' },
    ];
    for (const options of optionsList) {
      const a = mulberry32(12345);
      const b = mulberry32(12345);
      const left: Item[] = [];
      const right: Item[] = [];
      for (let i = 0; i < 25; i += 1) {
        left.push(generateItem(a, 'wolf', options));
        right.push(generateItem(b, 'wolf', options));
      }
      expect(left).toEqual(right);
    }
  });

  it('generates unique ids in bulk', () => {
    const rng = mulberry32(99);
    const ids = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      const item = generateItem(rng, 'test');
      expect(item.id).toMatch(/^it-[0-9a-z]+-[0-9a-z]+$/);
      ids.add(item.id);
    }
    expect(ids.size).toBe(500);
  });

  it('embeds an external idSeed without disturbing other rolls', () => {
    const a = generateItem(mulberry32(42), 'wolf', { idSeed: 'alpha' });
    const b = generateItem(mulberry32(42), 'wolf', { idSeed: 'beta' });
    expect(a.id).toBe('it-alpha');
    expect(b.id).toBe('it-beta');
    expect({ ...a, id: '' }).toEqual({ ...b, id: '' });
  });

  it('rolls rarities close to the base weights without luck', () => {
    const total = 5000;
    const counts = countRarities(mulberry32(1337), 0, total);
    expect(counts.common + counts.magic + counts.rare).toBe(total);
    expect(counts.rare / total).toBeGreaterThanOrEqual(0.04);
    expect(counts.rare / total).toBeLessThanOrEqual(0.12);
    expect(counts.magic / total).toBeGreaterThanOrEqual(0.24);
    expect(counts.magic / total).toBeLessThanOrEqual(0.36);
  });

  it('raises the rare rate with luck and clamps out-of-range luck', () => {
    const total = 5000;
    const unlucky = countRarities(mulberry32(2718), 0, total);
    const lucky = countRarities(mulberry32(2718), 1, total);
    expect(lucky.rare).toBeGreaterThan(unlucky.rare * 2);
    expect(lucky.rare / total).toBeGreaterThan(0.28);
    expect(lucky.rare / total).toBeLessThan(0.48);
    expect(countRarities(mulberry32(2718), 9, total)).toEqual(lucky);
    expect(countRarities(mulberry32(2718), -3, total)).toEqual(unlucky);
  });

  it('uses cumulative common -> magic -> rare thresholds', () => {
    const constant = (value: number) => () => value;
    // luck 0: common [0, 0.62), magic [0.62, 0.92), rare [0.92, 1)
    expect(rollRarity(constant(0), 0)).toBe('common');
    expect(rollRarity(constant(0.619), 0)).toBe('common');
    expect(rollRarity(constant(0.621), 0)).toBe('magic');
    expect(rollRarity(constant(0.919), 0)).toBe('magic');
    expect(rollRarity(constant(0.921), 0)).toBe('rare');
    // luck 1: common [0, 0.07), magic [0.07, 0.62), rare [0.62, 1)
    expect(rollRarity(constant(0.069), 1)).toBe('common');
    expect(rollRarity(constant(0.071), 1)).toBe('magic');
    expect(rollRarity(constant(0.619), 1)).toBe('magic');
    expect(rollRarity(constant(0.621), 1)).toBe('rare');
  });

  it('honours minRarity as a floor', () => {
    const rng = mulberry32(555);
    for (let i = 0; i < 400; i += 1) {
      expect(generateItem(rng, 'boss', { minRarity: 'rare' }).rarity).toBe('rare');
    }
    const counts: Record<ItemRarity, number> = { common: 0, magic: 0, rare: 0 };
    for (let i = 0; i < 3000; i += 1) {
      counts[generateItem(rng, 'elite', { minRarity: 'magic' }).rarity] += 1;
    }
    expect(counts.common).toBe(0);
    expect(counts.magic).toBeGreaterThan(0);
    expect(counts.rare).toBeGreaterThan(0);
    expect(rollRarity(() => 0, 0, 'rare')).toBe('rare');
    expect(rollRarity(() => 0, 0, 'magic')).toBe('magic');
    expect(rollRarity(() => 0, 0, 'common')).toBe('common');
  });

  it('rolls three equally likely slots', () => {
    const rng = mulberry32(2024);
    const counts: Record<ItemSlot, number> = { weapon: 0, armor: 0, charm: 0 };
    const total = 3000;
    for (let i = 0; i < total; i += 1) {
      counts[generateItem(rng, 'test').slot] += 1;
    }
    for (const slot of ['weapon', 'armor', 'charm'] as ItemSlot[]) {
      expect(counts[slot] / total).toBeGreaterThan(0.27);
      expect(counts[slot] / total).toBeLessThan(0.39);
    }
  });

  it('keeps every field within the data tables', () => {
    const rng = mulberry32(424242);
    const optionSets: GenerateItemOptions[] = [
      {},
      { luck: 1 },
      { minRarity: 'magic', luck: 0.5 },
      { minRarity: 'rare' },
    ];
    const slotsSeen = new Set<ItemSlot>();
    const raritiesSeen = new Set<ItemRarity>();
    const affixCountsSeen: Record<ItemRarity, Set<number>> = {
      common: new Set<number>(),
      magic: new Set<number>(),
      rare: new Set<number>(),
    };
    for (let i = 0; i < 800; i += 1) {
      const options = optionSets[i % optionSets.length];
      const source = `enemy-${i % 3}`;
      const item = generateItem(rng, source, options);
      slotsSeen.add(item.slot);
      raritiesSeen.add(item.rarity);
      expect(typeof item.id).toBe('string');
      expect(item.id.length).toBeGreaterThan(0);
      expect(typeof item.name).toBe('string');
      expect(item.name.length).toBeGreaterThan(0);
      // Longest rare name: 3-char prefix + 5-char base (守墓人斗篷) + ' · ' + 2-char suffix.
      expect(item.name.length).toBeLessThanOrEqual(13);
      expect(item.source).toBe(source);
      expect(['weapon', 'armor', 'charm']).toContain(item.slot);
      expect(RARITY_ORDER).toContain(item.rarity);
      if (options.minRarity) {
        expect(RARITY_ORDER.indexOf(item.rarity)).toBeGreaterThanOrEqual(
          RARITY_ORDER.indexOf(options.minRarity),
        );
      }
      expect(item.baseValue).toBe(SLOT_BASE_VALUES[item.slot][item.rarity]);

      const [minAffixes, maxAffixes] = RARITY_INFO[item.rarity].affixCount;
      expect(item.affixes.length).toBeGreaterThanOrEqual(minAffixes);
      expect(item.affixes.length).toBeLessThanOrEqual(maxAffixes);
      affixCountsSeen[item.rarity].add(item.affixes.length);

      const stats = new Set<AffixStat>();
      for (const affix of item.affixes) {
        expect(AFFIX_STATS).toContain(affix.stat);
        expect(stats.has(affix.stat)).toBe(false);
        stats.add(affix.stat);
        const [lo, hi] = AFFIX_INFO[affix.stat].ranges[item.rarity];
        expect(affix.value).toBeGreaterThanOrEqual(lo);
        expect(affix.value).toBeLessThanOrEqual(hi);
        if (INTEGER_STATS.includes(affix.stat)) {
          expect(Number.isInteger(affix.value)).toBe(true);
        } else {
          expect(Math.round(affix.value * 100) / 100).toBe(affix.value);
        }
      }
    }
    expect(slotsSeen.size).toBe(3);
    expect(raritiesSeen.size).toBe(3);
    expect([...affixCountsSeen.common].sort()).toEqual([0, 1]);
    expect([...affixCountsSeen.magic].sort()).toEqual([1, 2]);
    expect([...affixCountsSeen.rare].sort()).toEqual([2, 3]);
  });

  it('names items after their slot with rarity-appropriate decoration', () => {
    const rng = mulberry32(777);
    const seen: Record<ItemRarity, number> = { common: 0, magic: 0, rare: 0 };
    for (let i = 0; i < 600; i += 1) {
      const item = generateItem(rng, 'test', { luck: 1 });
      seen[item.rarity] += 1;
      const base = SLOT_BASE_NAMES[item.slot].find((name) => item.name.includes(name));
      if (!base) throw new Error(`name "${item.name}" lacks a ${item.slot} base name`);

      if (item.rarity === 'common') {
        expect(item.name).toBe(base);
      } else if (item.rarity === 'magic') {
        const first = item.affixes[0];
        if (!first) throw new Error(`magic item "${item.name}" has no affix`);
        expect(item.name).toBe(`${PREFIX_BY_STAT[first.stat]}${base}`);
      } else {
        const first = item.affixes[0];
        const second = item.affixes[1];
        if (!first || !second) throw new Error(`rare item "${item.name}" has too few affixes`);
        expect(item.name).toBe(
          `${PREFIX_BY_STAT[first.stat]}${base} · ${SUFFIX_BY_STAT[second.stat]}`,
        );
      }
    }
    expect(seen.common).toBeGreaterThan(0);
    expect(seen.magic).toBeGreaterThan(0);
    expect(seen.rare).toBeGreaterThan(0);
  });
});

describe('Equipment helpers', () => {
  const weapon: Item = {
    id: 'it-w',
    name: '锋锐的灰烬残刃',
    slot: 'weapon',
    rarity: 'magic',
    baseValue: 0.14,
    affixes: [
      { stat: 'damage', value: 0.12 },
      { stat: 'crit', value: 0.05 },
      { stat: 'critDamage', value: 0.2 },
    ],
    source: 'test',
  };
  const armor: Item = {
    id: 'it-a',
    name: '坚韧的灰林胸甲',
    slot: 'armor',
    rarity: 'magic',
    baseValue: 0.1,
    affixes: [
      { stat: 'health', value: 25 },
      { stat: 'reduction', value: 0.05 },
    ],
    source: 'test',
  };
  const charm: Item = {
    id: 'it-c',
    name: '疗愈的余温坠饰 · 轻盈',
    slot: 'charm',
    rarity: 'rare',
    baseValue: 20,
    affixes: [
      { stat: 'potionHeal', value: 15 },
      { stat: 'dodgeCooldown', value: 0.09 },
    ],
    source: 'test',
  };

  it('emptyGearStats returns a fresh zeroed block', () => {
    expect(emptyGearStats()).toEqual({
      damageBonus: 0,
      maxHealthBonus: 0,
      critChanceBonus: 0,
      critDamageBonus: 0,
      damageReduction: 0,
      potionHealBonus: 0,
      dodgeCooldownReduction: 0,
    });
    expect(emptyGearStats()).not.toBe(emptyGearStats());
  });

  it('computeGearStats aggregates implicit bonuses and all affix types', () => {
    const stats = computeGearStats({ weapon, armor, charm });
    expect(stats.damageBonus).toBeCloseTo(0.26, 6);
    expect(stats.maxHealthBonus).toBe(25);
    expect(stats.critChanceBonus).toBeCloseTo(0.05, 6);
    expect(stats.critDamageBonus).toBeCloseTo(0.2, 6);
    expect(stats.damageReduction).toBeCloseTo(0.15, 6);
    expect(stats.potionHealBonus).toBe(35);
    expect(stats.dodgeCooldownReduction).toBeCloseTo(0.09, 6);
  });

  it('computeGearStats ignores missing or null slots', () => {
    expect(computeGearStats({})).toEqual(emptyGearStats());
    expect(computeGearStats({ weapon: null, armor: undefined, charm: null })).toEqual(
      emptyGearStats(),
    );
    const onlyWeapon = computeGearStats({ weapon });
    expect(onlyWeapon.damageBonus).toBeCloseTo(0.26, 6);
    expect(onlyWeapon.damageReduction).toBe(0);
    expect(onlyWeapon.potionHealBonus).toBe(0);
  });

  it('aggregates generated items into the matching stats', () => {
    const rng = mulberry32(2024);
    const rollForSlot = (slot: ItemSlot): Item => {
      for (let n = 0; n < 1000; n += 1) {
        const item = generateItem(rng, 'test');
        if (item.slot === slot) return item;
      }
      throw new Error(`failed to roll a ${slot} item`);
    };
    for (let i = 0; i < 20; i += 1) {
      const equipment = {
        weapon: rollForSlot('weapon'),
        armor: rollForSlot('armor'),
        charm: rollForSlot('charm'),
      };
      const stats = computeGearStats(equipment);
      let damageBonus = 0;
      let maxHealthBonus = 0;
      let critChanceBonus = 0;
      let critDamageBonus = 0;
      let damageReduction = 0;
      let potionHealBonus = 0;
      let dodgeCooldownReduction = 0;
      for (const slot of ['weapon', 'armor', 'charm'] as ItemSlot[]) {
        const item = equipment[slot];
        if (slot === 'weapon') damageBonus += item.baseValue;
        else if (slot === 'armor') damageReduction += item.baseValue;
        else potionHealBonus += item.baseValue;
        for (const affix of item.affixes) {
          if (affix.stat === 'damage') damageBonus += affix.value;
          else if (affix.stat === 'health') maxHealthBonus += affix.value;
          else if (affix.stat === 'crit') critChanceBonus += affix.value;
          else if (affix.stat === 'critDamage') critDamageBonus += affix.value;
          else if (affix.stat === 'reduction') damageReduction += affix.value;
          else if (affix.stat === 'potionHeal') potionHealBonus += affix.value;
          else dodgeCooldownReduction += affix.value;
        }
      }
      expect(stats.damageBonus).toBeCloseTo(damageBonus, 6);
      expect(stats.maxHealthBonus).toBeCloseTo(maxHealthBonus, 6);
      expect(stats.critChanceBonus).toBeCloseTo(critChanceBonus, 6);
      expect(stats.critDamageBonus).toBeCloseTo(critDamageBonus, 6);
      expect(stats.damageReduction).toBeCloseTo(damageReduction, 6);
      expect(stats.potionHealBonus).toBeCloseTo(potionHealBonus, 6);
      expect(stats.dodgeCooldownReduction).toBeCloseTo(dodgeCooldownReduction, 6);
    }
  });

  it('salvageValue matches the rarity table', () => {
    for (const rarity of RARITY_ORDER) {
      expect(salvageValue({ ...weapon, rarity })).toBe(RARITY_INFO[rarity].salvage);
    }
    expect(salvageValue(weapon)).toBe(5);
    expect(salvageValue(charm)).toBe(12);
    const rng = mulberry32(8);
    for (let i = 0; i < 50; i += 1) {
      const item = generateItem(rng, 'test', { luck: 1 });
      expect(salvageValue(item)).toBe(RARITY_INFO[item.rarity].salvage);
    }
  });

  it('slotBaseValue matches SLOT_BASE_VALUES', () => {
    for (const slot of ['weapon', 'armor', 'charm'] as ItemSlot[]) {
      for (const rarity of RARITY_ORDER) {
        expect(slotBaseValue(slot, rarity)).toBe(SLOT_BASE_VALUES[slot][rarity]);
      }
    }
  });

  it('formatBase renders slot-specific implicit lines', () => {
    expect(formatBase('weapon', 0.22)).toBe('斩击伤害 +22%');
    expect(formatBase('armor', 0.15)).toBe('所受伤害减免 +15%');
    expect(formatBase('charm', 20)).toBe('药剂回复 +20');
    expect(formatBase('weapon', SLOT_BASE_VALUES.weapon.common)).toBe('斩击伤害 +8%');
    expect(formatBase('armor', SLOT_BASE_VALUES.armor.magic)).toBe('所受伤害减免 +10%');
    expect(formatBase('charm', SLOT_BASE_VALUES.charm.rare)).toBe('药剂回复 +20');
  });

  it('formatAffix renders numbers, percent signs and seconds', () => {
    expect(formatAffix({ stat: 'damage', value: 0.14 })).toBe('斩击伤害 +14%');
    expect(formatAffix({ stat: 'health', value: 25 })).toBe('最大生命 +25');
    expect(formatAffix({ stat: 'crit', value: 0.06 })).toBe('暴击率 +6%');
    expect(formatAffix({ stat: 'critDamage', value: 0.25 })).toBe('暴击伤害 +25%');
    expect(formatAffix({ stat: 'reduction', value: 0.1 })).toBe('所受伤害减免 +10%');
    expect(formatAffix({ stat: 'potionHeal', value: 18 })).toBe('药剂回复 +18');
    expect(formatAffix({ stat: 'dodgeCooldown', value: 0.08 })).toBe('影步冷却 −0.08s');
    for (const stat of AFFIX_STATS) {
      const [lo] = AFFIX_INFO[stat].ranges.rare;
      const line = formatAffix({ stat, value: lo });
      expect(line).toContain(AFFIX_INFO[stat].label);
      expect(line).toMatch(/\d/);
      if (stat === 'dodgeCooldown') expect(line).toContain('s');
      else if (!INTEGER_STATS.includes(stat)) expect(line).toContain('%');
    }
  });

  it('formats affixes on generated items', () => {
    const rng = mulberry32(3);
    for (let i = 0; i < 40; i += 1) {
      const item = generateItem(rng, 'test', { minRarity: 'rare' });
      expect(formatBase(item.slot, item.baseValue)).toContain('+');
      for (const affix of item.affixes) {
        expect(formatAffix(affix)).toContain(AFFIX_INFO[affix.stat].label);
      }
    }
  });
});
