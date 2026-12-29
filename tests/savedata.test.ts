import { describe, expect, it } from 'vitest';
import {
  SAVE_KEY,
  SAVE_VERSION,
  clearSave,
  createEmptySave,
  isValidItem,
  loadSave,
  sanitizeSave,
  writeSave,
  type SaveDataV1,
  type SaveStorage,
} from '../src/game/progression/SaveData';
import type { Affix, Item, ItemRarity, ItemSlot } from '../src/game/items/ItemTypes';

interface MemoryStorage extends SaveStorage {
  data: Map<string, string>;
}

function createMemoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 'item-1',
    name: '余烬短剑',
    slot: 'weapon',
    rarity: 'rare',
    baseValue: 0.22,
    affixes: [{ stat: 'crit', value: 0.05 }],
    source: 'ashen-knight',
    ...overrides,
  };
}

function makeItemForSlot(slot: ItemSlot, id: string, rarity: ItemRarity = 'magic'): Item {
  const baseValue = slot === 'charm' ? 15 : 0.14;
  return makeItem({ id, name: `${slot}-${id}`, slot, rarity, baseValue });
}

describe('SaveData', () => {
  it('exposes the expected key and schema version', () => {
    expect(SAVE_KEY).toBe('ashen-wood-save-v1');
    expect(SAVE_VERSION).toBe(1);
  });

  describe('createEmptySave', () => {
    it('returns a fresh default save', () => {
      const save = createEmptySave();
      expect(save).toEqual({
        version: 1,
        embers: 0,
        upgrades: { edge: 0, vigor: 0, swiftness: 0, alchemy: 0 },
        equipment: {},
        inventory: [],
        muted: false,
        totalKills: 0,
      });
    });

    it('returns independent objects on each call', () => {
      const a = createEmptySave();
      const b = createEmptySave();
      a.upgrades.edge = 3;
      a.inventory.push(makeItem());
      expect(b.upgrades.edge).toBe(0);
      expect(b.inventory).toHaveLength(0);
    });
  });

  describe('writeSave / loadSave round-trip', () => {
    it('persists and restores a full save with upgrades, gear and inventory', () => {
      const storage = createMemoryStorage();
      const weapon = makeItem({
        id: 'w-1',
        name: '灰烬之刃',
        slot: 'weapon',
        rarity: 'rare',
        baseValue: 0.22,
        affixes: [
          { stat: 'damage', value: 0.16 },
          { stat: 'crit', value: 0.07 },
        ],
        source: 'ashen-knight',
      });
      const charm = makeItem({
        id: 'c-1',
        name: '余温护符',
        slot: 'charm',
        rarity: 'magic',
        baseValue: 15,
        affixes: [{ stat: 'potionHeal', value: 14 }],
        source: 'cinder-wraith',
      });
      const invA = makeItem({
        id: 'inv-1',
        name: '锈蚀护甲',
        slot: 'armor',
        rarity: 'common',
        baseValue: 0.06,
        affixes: [],
        source: 'hollow-guard',
      });
      const invB = makeItem({
        id: 'inv-2',
        name: '疾风符',
        slot: 'charm',
        rarity: 'rare',
        baseValue: 20,
        affixes: [
          { stat: 'dodgeCooldown', value: 0.12 },
          { stat: 'health', value: 42 },
        ],
        source: 'boss-warden',
      });
      const data: SaveDataV1 = {
        version: 1,
        embers: 137,
        upgrades: { edge: 2, vigor: 1, swiftness: 3, alchemy: 2 },
        equipment: { weapon, charm, armor: null },
        inventory: [invA, invB],
        muted: true,
        totalKills: 421,
      };

      expect(writeSave(storage, data)).toBe(true);
      expect(storage.data.has(SAVE_KEY)).toBe(true);

      const loaded = loadSave(storage);
      expect(loaded).toEqual(data);
    });

    it('clearSave removes the stored blob', () => {
      const storage = createMemoryStorage();
      writeSave(storage, createEmptySave());
      expect(storage.data.has(SAVE_KEY)).toBe(true);
      clearSave(storage);
      expect(storage.data.has(SAVE_KEY)).toBe(false);
      expect(loadSave(storage)).toBeNull();
    });

    it('clearSave swallows storage errors', () => {
      const storage: SaveStorage = {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => {
          throw new Error('blocked');
        },
      };
      expect(() => clearSave(storage)).not.toThrow();
    });
  });

  describe('loadSave failure paths', () => {
    it('returns null when the slot is empty', () => {
      expect(loadSave(createMemoryStorage())).toBeNull();
    });

    it('returns null for malformed JSON', () => {
      const storage = createMemoryStorage({ [SAVE_KEY]: '{not valid json' });
      expect(loadSave(storage)).toBeNull();
    });

    it('returns null when getItem throws', () => {
      const storage: SaveStorage = {
        getItem: () => {
          throw new Error('storage unavailable');
        },
        setItem: () => undefined,
        removeItem: () => undefined,
      };
      expect(loadSave(storage)).toBeNull();
    });

    it('returns null when the version does not match', () => {
      const storage = createMemoryStorage({
        [SAVE_KEY]: JSON.stringify({ ...createEmptySave(), version: 2 }),
      });
      expect(loadSave(storage)).toBeNull();
    });

    it.each(['null', '[]', '"text"', '42', 'true'])(
      'returns null for non-object JSON payload %s',
      (payload) => {
        const storage = createMemoryStorage({ [SAVE_KEY]: payload });
        expect(loadSave(storage)).toBeNull();
      },
    );
  });

  describe('writeSave failure paths', () => {
    it('returns false instead of throwing when setItem throws', () => {
      const storage: SaveStorage = {
        getItem: () => null,
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => undefined,
      };
      expect(writeSave(storage, createEmptySave())).toBe(false);
    });
  });

  describe('isValidItem', () => {
    it('accepts a complete valid item', () => {
      expect(isValidItem(makeItem())).toBe(true);
      expect(isValidItem(makeItem({ slot: 'armor', affixes: [] }))).toBe(true);
      expect(isValidItem(makeItem({ slot: 'charm', source: '' }))).toBe(true);
    });

    it('rejects malformed shapes and field values', () => {
      const affixes: Affix[] = [{ stat: 'crit', value: 0.05 }];
      expect(isValidItem(null)).toBe(false);
      expect(isValidItem('item')).toBe(false);
      expect(isValidItem([])).toBe(false);
      expect(isValidItem({ ...makeItem(), slot: 'ring' })).toBe(false);
      expect(isValidItem({ ...makeItem(), rarity: 'legendary' })).toBe(false);
      expect(isValidItem({ ...makeItem(), name: '' })).toBe(false);
      expect(isValidItem({ ...makeItem(), name: '   ' })).toBe(false);
      expect(isValidItem({ ...makeItem(), id: '' })).toBe(false);
      expect(isValidItem({ ...makeItem(), baseValue: Number.NaN })).toBe(false);
      expect(isValidItem({ ...makeItem(), baseValue: Number.POSITIVE_INFINITY })).toBe(false);
      expect(isValidItem({ ...makeItem(), baseValue: '0.2' })).toBe(false);
      expect(isValidItem({ ...makeItem(), affixes: 'none' })).toBe(false);
      expect(isValidItem({ ...makeItem(), affixes: [{ stat: 'luck', value: 1 }] })).toBe(false);
      expect(isValidItem({ ...makeItem(), affixes: [{ stat: 'crit', value: Number.NaN }] })).toBe(
        false,
      );
      expect(isValidItem({ ...makeItem(), affixes: [{ stat: 'crit' }] })).toBe(false);
      expect(isValidItem({ ...makeItem(), source: undefined })).toBe(false);
      expect(isValidItem({ ...makeItem(), source: 7 })).toBe(false);
      const withoutSource: Record<string, unknown> = { ...makeItem() };
      delete withoutSource.source;
      expect(isValidItem(withoutSource)).toBe(false);
      expect(isValidItem({ ...makeItem(), affixes })).toBe(true);
    });
  });

  describe('sanitizeSave', () => {
    it('returns null for non-objects and wrong versions', () => {
      expect(sanitizeSave(null)).toBeNull();
      expect(sanitizeSave(undefined)).toBeNull();
      expect(sanitizeSave('save')).toBeNull();
      expect(sanitizeSave(123)).toBeNull();
      expect(sanitizeSave([])).toBeNull();
      expect(sanitizeSave({ version: 2 })).toBeNull();
      expect(sanitizeSave({ version: '1' })).toBeNull();
      expect(sanitizeSave({ embers: 10 })).toBeNull();
    });

    it('fills missing fields with defaults', () => {
      expect(sanitizeSave({ version: 1 })).toEqual(createEmptySave());
      expect(sanitizeSave({ version: 1, unknownField: 'ignored' })).toEqual(createEmptySave());
    });

    it('clamps embers into [0, 999999] as an integer', () => {
      expect(sanitizeSave({ version: 1, embers: -50 })?.embers).toBe(0);
      expect(sanitizeSave({ version: 1, embers: 5_000_000 })?.embers).toBe(999_999);
      expect(sanitizeSave({ version: 1, embers: 42.6 })?.embers).toBe(43);
      expect(sanitizeSave({ version: 1, embers: '42' })?.embers).toBe(0);
      expect(sanitizeSave({ version: 1, embers: Number.NaN })?.embers).toBe(0);
      expect(sanitizeSave({ version: 1, embers: Number.POSITIVE_INFINITY })?.embers).toBe(0);
    });

    it('clamps totalKills into [0, 1e9] as an integer', () => {
      expect(sanitizeSave({ version: 1, totalKills: -3 })?.totalKills).toBe(0);
      expect(sanitizeSave({ version: 1, totalKills: 5e12 })?.totalKills).toBe(1_000_000_000);
      expect(sanitizeSave({ version: 1, totalKills: 12 })?.totalKills).toBe(12);
      expect(sanitizeSave({ version: 1, totalKills: 'many' })?.totalKills).toBe(0);
    });

    it('coerces muted to a boolean', () => {
      expect(sanitizeSave({ version: 1, muted: true })?.muted).toBe(true);
      expect(sanitizeSave({ version: 1, muted: 'true' })?.muted).toBe(false);
      expect(sanitizeSave({ version: 1, muted: 1 })?.muted).toBe(false);
      expect(sanitizeSave({ version: 1 })?.muted).toBe(false);
    });

    it('clamps upgrade levels, zeroes invalid values and ignores unknown keys', () => {
      const save = sanitizeSave({
        version: 1,
        upgrades: {
          edge: 99,
          vigor: -4,
          swiftness: 'two',
          alchemy: 1.9,
          luck: 5,
        },
      });
      expect(save?.upgrades).toEqual({ edge: 3, vigor: 0, swiftness: 0, alchemy: 1 });
      expect(Object.keys(save?.upgrades ?? {}).sort()).toEqual([
        'alchemy',
        'edge',
        'swiftness',
        'vigor',
      ]);

      const nanSave = sanitizeSave({
        version: 1,
        upgrades: { edge: Number.NaN, vigor: Number.POSITIVE_INFINITY, swiftness: 2, alchemy: 2 },
      });
      expect(nanSave?.upgrades).toEqual({ edge: 0, vigor: 0, swiftness: 2, alchemy: 2 });

      const nonObject = sanitizeSave({ version: 1, upgrades: 'maxed' });
      expect(nonObject?.upgrades).toEqual({ edge: 0, vigor: 0, swiftness: 0, alchemy: 0 });
    });

    it('drops invalid equipment slots and keeps null or valid matching items', () => {
      const weapon = makeItem({ id: 'w', slot: 'weapon' });
      const armor = makeItemForSlot('armor', 'a');
      const charm = makeItemForSlot('charm', 'c');

      const save = sanitizeSave({
        version: 1,
        equipment: {
          weapon: null,
          armor,
          charm: { ...charm, affixes: [{ stat: 'bogus', value: 1 }] },
          ring: makeItem({ id: 'ring', slot: 'weapon' }),
          offhand: weapon,
        },
      });
      expect(save?.equipment).toEqual({ weapon: null, armor });
      expect('charm' in (save?.equipment ?? {})).toBe(false);
      expect('ring' in (save?.equipment ?? {})).toBe(false);

      const mismatched = sanitizeSave({
        version: 1,
        equipment: {
          weapon: makeItem({ id: 'charm-in-weapon', slot: 'charm' }),
          armor: makeItem({ id: 'weapon-in-armor', slot: 'weapon' }),
        },
      });
      expect(mismatched?.equipment).toEqual({});

      const nonObject = sanitizeSave({ version: 1, equipment: [weapon] });
      expect(nonObject?.equipment).toEqual({});
    });

    it('keeps the first twelve valid inventory items and filters invalid entries', () => {
      const valid = Array.from({ length: 15 }, (_, index) =>
        makeItem({ id: `valid-${index}`, name: `物品 ${index}`, slot: 'weapon' }),
      );
      const save = sanitizeSave({
        version: 1,
        inventory: [
          valid[0],
          { ...valid[1], slot: 'boots' },
          null,
          'not-an-item',
          { ...valid[2], rarity: 'mythic' },
          { ...valid[3], affixes: [{ stat: 'crit', value: 'high' }] },
          ...valid.slice(4),
          makeItem({ id: 'overflow', name: '超出行囊' }),
        ],
      });
      expect(save?.inventory).toHaveLength(12);
      expect(save?.inventory.map((item) => item.id)).toEqual([
        'valid-0',
        'valid-4',
        'valid-5',
        'valid-6',
        'valid-7',
        'valid-8',
        'valid-9',
        'valid-10',
        'valid-11',
        'valid-12',
        'valid-13',
        'valid-14',
      ]);

      const nonArray = sanitizeSave({ version: 1, inventory: { 0: valid[0] } });
      expect(nonArray?.inventory).toEqual([]);
    });

    it('strips unknown properties from stored items', () => {
      const dirty = { ...makeItem({ id: 'dirty' }), extra: 'junk', affixes: [] };
      const save = sanitizeSave({ version: 1, inventory: [dirty] });
      expect(save?.inventory).toHaveLength(1);
      expect(save?.inventory[0]).toEqual(makeItem({ id: 'dirty', affixes: [] }));
      expect('extra' in (save?.inventory[0] ?? {})).toBe(false);
    });

    it('loadSave returns sanitized data from raw JSON', () => {
      const storage = createMemoryStorage({
        [SAVE_KEY]: JSON.stringify({
          version: 1,
          embers: -9,
          upgrades: { edge: 100 },
          inventory: [makeItem({ id: 'kept' }), { broken: true }],
        }),
      });
      const loaded = loadSave(storage);
      expect(loaded).toEqual({
        version: 1,
        embers: 0,
        upgrades: { edge: 3, vigor: 0, swiftness: 0, alchemy: 0 },
        equipment: {},
        inventory: [makeItem({ id: 'kept' })],
        muted: false,
        totalKills: 0,
      });
    });
  });
});
