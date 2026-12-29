import {
  AFFIX_INFO,
  RARITY_INFO,
  SLOT_BASE_VALUES,
  type Affix,
  type GearStats,
  type Item,
  type ItemSlot,
} from './ItemTypes';

export type EquipmentMap = Partial<Record<ItemSlot, Item | null>>;

export function emptyGearStats(): GearStats {
  return {
    damageBonus: 0,
    maxHealthBonus: 0,
    critChanceBonus: 0,
    critDamageBonus: 0,
    damageReduction: 0,
    potionHealBonus: 0,
    dodgeCooldownReduction: 0,
  };
}

/** Add one item's implicit bonus and affixes into an aggregated stat block. */
export function applyItemToGearStats(stats: GearStats, item: Item | null | undefined): void {
  if (!item) return;
  if (item.slot === 'weapon') stats.damageBonus += item.baseValue;
  else if (item.slot === 'armor') stats.damageReduction += item.baseValue;
  else stats.potionHealBonus += item.baseValue;
  for (const affix of item.affixes) {
    switch (affix.stat) {
      case 'damage':
        stats.damageBonus += affix.value;
        break;
      case 'health':
        stats.maxHealthBonus += affix.value;
        break;
      case 'crit':
        stats.critChanceBonus += affix.value;
        break;
      case 'critDamage':
        stats.critDamageBonus += affix.value;
        break;
      case 'reduction':
        stats.damageReduction += affix.value;
        break;
      case 'potionHeal':
        stats.potionHealBonus += affix.value;
        break;
      case 'dodgeCooldown':
        stats.dodgeCooldownReduction += affix.value;
        break;
    }
  }
}

/** Aggregate implicit + affix stats over every equipped slot. */
export function computeGearStats(equipment: EquipmentMap): GearStats {
  const stats = emptyGearStats();
  for (const slot of ['weapon', 'armor', 'charm'] as ItemSlot[]) {
    applyItemToGearStats(stats, equipment[slot]);
  }
  return stats;
}

/** Embers granted for salvaging an item. */
export function salvageValue(item: Item): number {
  return RARITY_INFO[item.rarity].salvage;
}

/** Human readable implicit bonus line for an item card. */
export function formatBase(slot: ItemSlot, baseValue: number): string {
  if (slot === 'weapon') return `斩击伤害 +${Math.round(baseValue * 100)}%`;
  if (slot === 'armor') return `所受伤害减免 +${Math.round(baseValue * 100)}%`;
  return `药剂回复 +${Math.round(baseValue)}`;
}

/** Human readable affix line, e.g. "+12% 暴击率". */
export function formatAffix(affix: Affix): string {
  const info = AFFIX_INFO[affix.stat];
  return `${info.label} ${info.format(affix.value)}`;
}

export function slotBaseValue(slot: ItemSlot, rarity: Item['rarity']): number {
  return SLOT_BASE_VALUES[slot][rarity];
}
