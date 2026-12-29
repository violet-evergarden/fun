/** Persistent save schema, validation and storage helpers (pure module, no DOM globals). */

import {
  AFFIX_STATS,
  ITEM_SLOTS,
  RARITY_ORDER,
  type Affix,
  type Item,
  type ItemSlot,
} from '../items/ItemTypes';
import { UPGRADES, initialUpgrades, type UpgradeLevels } from './Upgrades';

export const SAVE_KEY = 'ashen-wood-save-v1';
export const SAVE_VERSION = 1;
export const MAX_INVENTORY_ITEMS = 12;

const MAX_EMBERS = 999_999;
const MAX_TOTAL_KILLS = 1_000_000_000;

export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SaveDataV1 {
  version: 1;
  embers: number;
  upgrades: UpgradeLevels;
  equipment: Partial<Record<ItemSlot, Item | null>>;
  inventory: Item[];
  muted: boolean;
  totalKills: number;
}

const SLOT_SET: ReadonlySet<string> = new Set<string>(ITEM_SLOTS.map((info) => info.slot));
const RARITY_SET: ReadonlySet<string> = new Set<string>(RARITY_ORDER);
const AFFIX_STAT_SET: ReadonlySet<string> = new Set<string>(AFFIX_STATS);

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

function isFiniteNumber(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isFinite(raw);
}

function isNonEmptyString(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.trim().length > 0;
}

/** Clamp a finite number into an integer range; non-numbers fall back to `fallback`. */
function clampInteger(raw: unknown, min: number, max: number, fallback = 0): number {
  if (!isFiniteNumber(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function isValidAffix(raw: unknown): raw is Affix {
  if (!isRecord(raw)) return false;
  return typeof raw.stat === 'string' && AFFIX_STAT_SET.has(raw.stat) && isFiniteNumber(raw.value);
}

/** Structural validation for a single item; rejects unknown stats/slots/rarities and NaN. */
export function isValidItem(raw: unknown): raw is Item {
  if (!isRecord(raw)) return false;
  if (typeof raw.slot !== 'string' || !SLOT_SET.has(raw.slot)) return false;
  if (typeof raw.rarity !== 'string' || !RARITY_SET.has(raw.rarity)) return false;
  if (!isNonEmptyString(raw.id) || !isNonEmptyString(raw.name)) return false;
  if (!isFiniteNumber(raw.baseValue)) return false;
  if (typeof raw.source !== 'string') return false;
  if (!Array.isArray(raw.affixes)) return false;
  return raw.affixes.every((affix) => isValidAffix(affix));
}

/** Copy only the known fields of a validated item (drops extra properties from untrusted JSON). */
function cleanItem(item: Item): Item {
  return {
    id: item.id,
    name: item.name,
    slot: item.slot,
    rarity: item.rarity,
    baseValue: item.baseValue,
    affixes: item.affixes.map((affix) => ({ stat: affix.stat, value: affix.value })),
    source: item.source,
  };
}

function sanitizeUpgrades(raw: unknown): UpgradeLevels {
  const levels = initialUpgrades();
  if (!isRecord(raw)) return levels;
  for (const def of UPGRADES) {
    const value = raw[def.id];
    if (!isFiniteNumber(value)) continue;
    levels[def.id] = Math.min(def.maxLevel, Math.max(0, Math.floor(value)));
  }
  return levels;
}

function sanitizeEquipment(raw: unknown): Partial<Record<ItemSlot, Item | null>> {
  const equipment: Partial<Record<ItemSlot, Item | null>> = {};
  if (!isRecord(raw)) return equipment;
  for (const info of ITEM_SLOTS) {
    const value = raw[info.slot];
    if (value === null) {
      equipment[info.slot] = null;
    } else if (isValidItem(value) && value.slot === info.slot) {
      equipment[info.slot] = cleanItem(value);
    }
  }
  return equipment;
}

function sanitizeInventory(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return [];
  const items: Item[] = [];
  for (const entry of raw) {
    if (items.length >= MAX_INVENTORY_ITEMS) break;
    if (isValidItem(entry)) items.push(cleanItem(entry));
  }
  return items;
}

export function createEmptySave(): SaveDataV1 {
  return {
    version: SAVE_VERSION,
    embers: 0,
    upgrades: initialUpgrades(),
    equipment: {},
    inventory: [],
    muted: false,
    totalKills: 0,
  };
}

/**
 * Validate and clean untrusted save data. Returns null when the payload is not
 * an object or does not carry the current schema version; missing fields are
 * filled with defaults and out-of-range numbers are clamped.
 */
export function sanitizeSave(raw: unknown): SaveDataV1 | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== SAVE_VERSION) return null;
  return {
    version: SAVE_VERSION,
    embers: clampInteger(raw.embers, 0, MAX_EMBERS),
    upgrades: sanitizeUpgrades(raw.upgrades),
    equipment: sanitizeEquipment(raw.equipment),
    inventory: sanitizeInventory(raw.inventory),
    muted: typeof raw.muted === 'boolean' ? raw.muted : false,
    totalKills: clampInteger(raw.totalKills, 0, MAX_TOTAL_KILLS),
  };
}

/** Read and sanitize the save blob; any storage/parse/shape failure yields null. */
export function loadSave(storage: SaveStorage): SaveDataV1 | null {
  try {
    const raw = storage.getItem(SAVE_KEY);
    if (typeof raw !== 'string' || raw.length === 0) return null;
    const parsed: unknown = JSON.parse(raw);
    return sanitizeSave(parsed);
  } catch {
    return null;
  }
}

/** Serialize and persist the save; returns false (never throws) on quota/access errors. */
export function writeSave(storage: SaveStorage, data: SaveDataV1): boolean {
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** Best-effort removal of the save slot; storage errors are swallowed. */
export function clearSave(storage: SaveStorage): void {
  try {
    storage.removeItem(SAVE_KEY);
  } catch {
    // Storage may be unavailable or blocked; clearing is best-effort.
  }
}
