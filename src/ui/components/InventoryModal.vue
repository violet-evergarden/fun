<script setup lang="ts">
import { computed } from 'vue';
import {
  ITEM_SLOTS,
  RARITY_INFO,
  type Item,
  type ItemSlot,
  type SlotInfo,
} from '@/game/items/ItemTypes';
import { formatAffix, formatBase, salvageValue } from '@/game/items/Equipment';
import { MAX_INVENTORY_ITEMS } from '@/game/progression/SaveData';
import { useGameStore } from '@/ui/stores/gameStore';

interface ItemView {
  id: string;
  name: string;
  color: string;
  rarityLabel: string;
  baseText: string;
  affixTexts: string[];
}

interface SlotCard {
  slot: ItemSlot;
  label: string;
  baseLabel: string;
  item: ItemView | null;
}

interface InventoryRow extends ItemView {
  index: number;
  slotLabel: string;
  salvage: number;
}

const store = useGameStore();

function slotInfoOf(slot: ItemSlot): SlotInfo {
  const found = ITEM_SLOTS.find((info) => info.slot === slot);
  return found ?? { slot, label: slot, baseLabel: '基础' };
}

function toItemView(item: Item): ItemView {
  const rarity = RARITY_INFO[item.rarity];
  return {
    id: item.id,
    name: item.name,
    color: rarity.color,
    rarityLabel: rarity.label,
    baseText: formatBase(item.slot, item.baseValue),
    affixTexts: item.affixes.map((affix) => formatAffix(affix)),
  };
}

const slots = computed<SlotCard[]>(() => {
  const equipment = store.telemetry.equipment;
  return ITEM_SLOTS.map((info) => {
    const item = equipment[info.slot] ?? null;
    return {
      slot: info.slot,
      label: info.label,
      baseLabel: info.baseLabel,
      item: item ? toItemView(item) : null,
    };
  });
});

const inventoryRows = computed<InventoryRow[]>(() =>
  store.telemetry.inventory.map((item, index) => ({
    ...toItemView(item),
    index,
    slotLabel: slotInfoOf(item.slot).label,
    salvage: salvageValue(item),
  })),
);

const inventoryCount = computed(() => store.telemetry.inventory.length);
</script>

<template>
  <div class="inventory-modal" role="dialog" aria-modal="true" aria-labelledby="inventory-title">
    <div class="inventory-modal__veil" aria-hidden="true"></div>
    <div class="inventory-modal__panel">
      <header class="inventory-modal__header">
        <p class="inventory-modal__eyebrow">TRAVELER'S PACK</p>
        <h2 id="inventory-title" class="inventory-modal__title">行囊与装备</h2>
        <div class="inventory-modal__divider" aria-hidden="true">
          <span></span>
          <i></i>
          <span></span>
        </div>
        <div class="inventory-modal__balance">
          <span class="inventory-modal__balance-icon" aria-hidden="true"></span>
          <span class="inventory-modal__balance-label">持有余烬</span>
          <strong class="inventory-modal__balance-value">{{ store.telemetry.embers }}</strong>
        </div>
      </header>

      <div class="inventory-modal__body">
        <section class="inventory-modal__column" aria-label="装备栏">
          <h3 class="inventory-modal__section-title">装备栏</h3>
          <ul class="slots">
            <li
              v-for="slot in slots"
              :key="slot.slot"
              class="slot"
              :class="{ 'slot--empty': !slot.item }"
            >
              <div class="slot__head">
                <span class="slot__label">{{ slot.label }}</span>
                <span v-if="slot.item" class="slot__rarity" :style="{ color: slot.item.color }">
                  {{ slot.item.rarityLabel }}
                </span>
              </div>

              <template v-if="slot.item">
                <p class="slot__name" :style="{ color: slot.item.color }">{{ slot.item.name }}</p>
                <p class="slot__base">
                  <span class="slot__base-label">{{ slot.baseLabel }}</span>
                  <span class="slot__base-value">{{ slot.item.baseText }}</span>
                </p>
                <ul v-if="slot.item.affixTexts.length" class="slot__affixes">
                  <li
                    v-for="(line, affixIndex) in slot.item.affixTexts"
                    :key="affixIndex"
                    class="slot__affix"
                  >
                    {{ line }}
                  </li>
                </ul>
                <button
                  type="button"
                  class="slot__unequip"
                  @click="store.requestUnequip(slot.slot)"
                >
                  卸下
                </button>
              </template>

              <template v-else>
                <p class="slot__empty">— 空 —</p>
                <p class="slot__hint">在行囊中挑选器物，装备于此槽位。</p>
              </template>
            </li>
          </ul>
        </section>

        <section class="inventory-modal__column" aria-label="背包">
          <h3 class="inventory-modal__section-title">
            <span>背包</span>
            <span class="inventory-modal__count"
              >{{ inventoryCount }} / {{ MAX_INVENTORY_ITEMS }}</span
            >
          </h3>

          <p v-if="inventoryRows.length === 0" class="pack__empty">
            击杀灰烬造物有机会掉落装备，靠近会自动收入行囊。
          </p>

          <ul v-else class="pack">
            <li v-for="row in inventoryRows" :key="row.id" class="pack__item">
              <span
                class="pack__bar"
                :style="{ backgroundColor: row.color }"
                aria-hidden="true"
              ></span>
              <div class="pack__info">
                <div class="pack__head">
                  <span class="pack__name" :style="{ color: row.color }">{{ row.name }}</span>
                  <span class="pack__meta">{{ row.slotLabel }} · {{ row.rarityLabel }}</span>
                </div>
                <p class="pack__base">{{ row.baseText }}</p>
                <ul v-if="row.affixTexts.length" class="pack__affixes">
                  <li
                    v-for="(line, affixIndex) in row.affixTexts"
                    :key="affixIndex"
                    class="pack__affix"
                  >
                    {{ line }}
                  </li>
                </ul>
              </div>
              <div class="pack__actions">
                <button
                  type="button"
                  class="pack__btn pack__btn--equip"
                  @click="store.requestEquip(row.index)"
                >
                  装备
                </button>
                <button
                  type="button"
                  class="pack__btn pack__btn--salvage"
                  @click="store.requestSalvage(row.index)"
                >
                  回收 <strong>+{{ row.salvage }}</strong> 余烬
                </button>
              </div>
            </li>
          </ul>
        </section>
      </div>

      <footer class="inventory-modal__footer">
        <button type="button" class="inventory-modal__close" @click="store.requestCloseInventory()">
          关闭
          <span class="inventory-modal__key">I</span>
          <span class="inventory-modal__key">Esc</span>
        </button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.inventory-modal {
  position: fixed;
  inset: 0;
  z-index: 15;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  animation: inventory-fade 0.25s ease both;
}

.inventory-modal__veil {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse at 50% 42%, rgba(74, 50, 22, 0.32) 0%, rgba(6, 5, 4, 0.84) 74%),
    rgba(4, 3, 2, 0.55);
  backdrop-filter: blur(1.5px);
}

.inventory-modal__panel {
  position: relative;
  z-index: 1;
  width: min(820px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  padding: 26px 30px 22px;
  background:
    linear-gradient(160deg, rgba(26, 22, 15, 0.97) 0%, rgba(11, 9, 7, 0.98) 100%), #0a0806;
  border: 1px solid rgba(200, 164, 92, 0.42);
  box-shadow:
    0 30px 90px rgba(0, 0, 0, 0.8),
    inset 0 0 0 1px rgba(0, 0, 0, 0.85),
    inset 0 0 70px rgba(200, 150, 70, 0.06);
  animation: inventory-rise 0.3s ease both;
}

.inventory-modal__panel::-webkit-scrollbar {
  width: 8px;
}

.inventory-modal__panel::-webkit-scrollbar-track {
  background: rgba(0, 0, 0, 0.3);
}

.inventory-modal__panel::-webkit-scrollbar-thumb {
  background: rgba(200, 164, 92, 0.3);
  border-radius: 4px;
}

.inventory-modal__header {
  text-align: center;
}

.inventory-modal__eyebrow {
  margin: 0 0 6px;
  font-family: var(--font-ui);
  font-size: 10px;
  letter-spacing: 0.5em;
  color: rgba(233, 203, 138, 0.72);
}

.inventory-modal__title {
  margin: 0;
  font-family: var(--font-display);
  font-size: 32px;
  font-weight: 600;
  letter-spacing: 0.26em;
  text-indent: 0.26em;
  color: #f4ead4;
  text-shadow:
    0 4px 20px rgba(0, 0, 0, 0.9),
    0 0 30px rgba(233, 190, 110, 0.28);
}

.inventory-modal__divider {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 12px auto;
  width: 220px;
}

.inventory-modal__divider span {
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(200, 164, 92, 0.65), transparent);
}

.inventory-modal__divider i {
  width: 7px;
  height: 7px;
  transform: rotate(45deg);
  background: #e9cb8a;
  box-shadow: 0 0 14px rgba(233, 190, 110, 0.8);
}

.inventory-modal__balance {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 14px;
  background: rgba(10, 8, 6, 0.85);
  border: 1px solid rgba(200, 164, 92, 0.4);
  border-radius: 2px;
}

.inventory-modal__balance-icon {
  width: 10px;
  height: 10px;
  transform: rotate(45deg);
  background: linear-gradient(135deg, #ffe2a6 0%, #ff9a3d 55%, #c8521e 100%);
  box-shadow: 0 0 10px rgba(255, 150, 60, 0.75);
}

.inventory-modal__balance-label {
  font-family: var(--font-ui);
  font-size: 11px;
  letter-spacing: 0.16em;
  color: var(--parchment-dim);
}

.inventory-modal__balance-value {
  font-family: var(--font-mono);
  font-size: 16px;
  color: #ffd994;
}

.inventory-modal__body {
  display: grid;
  grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.28fr);
  gap: 20px;
  margin-top: 18px;
}

.inventory-modal__column {
  min-width: 0;
}

.inventory-modal__section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 10px;
  padding-bottom: 6px;
  font-family: var(--font-display);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.18em;
  color: #e6d5b0;
  border-bottom: 1px solid rgba(200, 164, 92, 0.22);
}

.inventory-modal__count {
  padding: 2px 8px;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0.04em;
  color: #d9bd84;
  background: rgba(200, 164, 92, 0.1);
  border: 1px solid rgba(200, 164, 92, 0.28);
  border-radius: 2px;
}

.slots {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.slot {
  padding: 10px 12px 11px;
  background: linear-gradient(120deg, rgba(30, 25, 17, 0.88), rgba(14, 11, 8, 0.88));
  border: 1px solid rgba(200, 164, 92, 0.2);
  border-radius: 2px;
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.slot:hover {
  border-color: rgba(200, 164, 92, 0.36);
}

.slot--empty {
  border-style: dashed;
  border-color: rgba(200, 164, 92, 0.18);
  background: linear-gradient(120deg, rgba(18, 15, 11, 0.7), rgba(10, 8, 6, 0.7));
}

.slot--empty:hover {
  border-color: rgba(200, 164, 92, 0.28);
}

.slot__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.slot__label {
  font-family: var(--font-ui);
  font-size: 10.5px;
  letter-spacing: 0.22em;
  color: rgba(214, 198, 165, 0.62);
}

.slot__rarity {
  padding: 1px 7px;
  font-family: var(--font-ui);
  font-size: 10px;
  letter-spacing: 0.1em;
  background: rgba(0, 0, 0, 0.28);
  border: 1px solid currentColor;
  border-radius: 2px;
}

.slot__name {
  margin: 6px 0 0;
  font-family: var(--font-display);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.06em;
  line-height: 1.3;
  text-shadow: 0 2px 10px rgba(0, 0, 0, 0.7);
}

.slot__base {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 2px 10px;
  margin: 6px 0 0;
  font-family: var(--font-ui);
  font-size: 11px;
  letter-spacing: 0.02em;
  line-height: 1.45;
}

.slot__base-label {
  color: rgba(214, 198, 165, 0.5);
}

.slot__base-value {
  color: #e4d5b6;
}

.slot__affixes,
.pack__affixes {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.slot__affix,
.pack__affix {
  position: relative;
  padding-left: 10px;
  font-family: var(--font-ui);
  font-size: 11px;
  letter-spacing: 0.02em;
  line-height: 1.5;
  color: rgba(158, 196, 255, 0.86);
}

.slot__affix::before,
.pack__affix::before {
  content: '';
  position: absolute;
  left: 1px;
  top: 0.58em;
  width: 4px;
  height: 4px;
  transform: rotate(45deg);
  background: rgba(158, 196, 255, 0.55);
}

.slot__unequip {
  margin-top: 9px;
  padding: 5px 14px;
  font-family: var(--font-ui);
  font-size: 11px;
  letter-spacing: 0.14em;
  color: #ecd5a4;
  cursor: pointer;
  background: linear-gradient(180deg, rgba(52, 40, 22, 0.85), rgba(28, 21, 12, 0.92));
  border: 1px solid rgba(200, 164, 92, 0.42);
  border-radius: 2px;
  transition:
    filter 0.15s ease,
    transform 0.15s ease,
    border-color 0.15s ease;
}

.slot__unequip:hover {
  filter: brightness(1.2);
  border-color: rgba(233, 203, 138, 0.72);
  transform: translateY(-1px);
}

.slot__unequip:active {
  transform: translateY(1px);
}

.slot__empty {
  margin: 10px 0 3px;
  text-align: center;
  font-family: var(--font-display);
  font-size: 13px;
  letter-spacing: 0.3em;
  text-indent: 0.3em;
  color: rgba(200, 164, 92, 0.42);
}

.slot__hint {
  margin: 0;
  text-align: center;
  font-family: var(--font-ui);
  font-size: 10.5px;
  letter-spacing: 0.04em;
  line-height: 1.5;
  color: rgba(214, 198, 165, 0.4);
}

.pack {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pack__empty {
  margin: 0;
  padding: 26px 18px;
  text-align: center;
  font-family: var(--font-ui);
  font-size: 12px;
  letter-spacing: 0.04em;
  line-height: 1.7;
  color: rgba(214, 198, 165, 0.6);
  background: linear-gradient(120deg, rgba(18, 15, 11, 0.6), rgba(10, 8, 6, 0.6));
  border: 1px dashed rgba(200, 164, 92, 0.22);
  border-radius: 2px;
}

.pack__item {
  display: flex;
  align-items: stretch;
  gap: 11px;
  padding: 9px 11px 10px 10px;
  background: linear-gradient(120deg, rgba(28, 23, 16, 0.88), rgba(13, 10, 8, 0.9));
  border: 1px solid rgba(200, 164, 92, 0.18);
  border-radius: 2px;
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.pack__item:hover {
  border-color: rgba(200, 164, 92, 0.42);
  background: linear-gradient(120deg, rgba(34, 28, 19, 0.92), rgba(15, 12, 9, 0.94));
}

.pack__bar {
  flex: 0 0 3px;
  border-radius: 1px;
  box-shadow: 0 0 8px rgba(0, 0, 0, 0.4);
}

.pack__info {
  flex: 1 1 auto;
  min-width: 0;
}

.pack__head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 3px 9px;
}

.pack__name {
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.05em;
  line-height: 1.3;
  text-shadow: 0 2px 10px rgba(0, 0, 0, 0.7);
}

.pack__meta {
  font-family: var(--font-ui);
  font-size: 10px;
  letter-spacing: 0.12em;
  color: rgba(214, 198, 165, 0.52);
}

.pack__base {
  margin: 4px 0 0;
  font-family: var(--font-ui);
  font-size: 11.5px;
  letter-spacing: 0.02em;
  line-height: 1.45;
  color: #e0d2b4;
}

.pack__actions {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6px;
}

.pack__btn {
  min-width: 112px;
  padding: 6px 11px;
  font-family: var(--font-ui);
  font-size: 11px;
  letter-spacing: 0.08em;
  white-space: nowrap;
  cursor: pointer;
  border-radius: 2px;
  transition:
    filter 0.15s ease,
    transform 0.15s ease,
    border-color 0.15s ease;
}

.pack__btn:hover {
  filter: brightness(1.18);
  transform: translateY(-1px);
}

.pack__btn:active {
  transform: translateY(1px);
}

.pack__btn--equip {
  font-weight: 600;
  color: #241708;
  background: linear-gradient(180deg, #e9c987 0%, #c79b52 100%);
  border: 1px solid rgba(255, 226, 166, 0.7);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
}

.pack__btn--equip:hover {
  filter: brightness(1.08);
}

.pack__btn--salvage {
  color: #e3c692;
  background: linear-gradient(180deg, rgba(48, 37, 21, 0.9), rgba(26, 20, 11, 0.95));
  border: 1px solid rgba(200, 164, 92, 0.45);
}

.pack__btn--salvage strong {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  color: #ffd27a;
}

.inventory-modal button:focus-visible {
  outline: 1px solid rgba(233, 203, 138, 0.9);
  outline-offset: 2px;
}

.inventory-modal__footer {
  display: flex;
  justify-content: center;
  padding-top: 18px;
}

.inventory-modal__close {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 22px;
  font-family: var(--font-display);
  font-size: 13px;
  letter-spacing: 0.18em;
  color: #f0e2c6;
  cursor: pointer;
  background: rgba(16, 12, 8, 0.9);
  border: 1px solid rgba(200, 164, 92, 0.42);
  border-radius: 2px;
  transition:
    filter 0.15s ease,
    transform 0.15s ease,
    border-color 0.15s ease;
}

.inventory-modal__close:hover {
  filter: brightness(1.2);
  border-color: rgba(233, 203, 138, 0.75);
  transform: translateY(-1px);
}

.inventory-modal__close:active {
  transform: translateY(1px);
}

.inventory-modal__key {
  padding: 0 6px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  color: #f2daa4;
  background: rgba(8, 6, 4, 0.9);
  border: 1px solid rgba(200, 164, 92, 0.45);
  border-radius: 2px;
}

@media (max-width: 720px) {
  .inventory-modal__panel {
    padding: 22px 18px 18px;
  }

  .inventory-modal__body {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }

  .pack__item {
    flex-wrap: wrap;
  }

  .pack__actions {
    flex-direction: row;
    flex-wrap: wrap;
    width: 100%;
    padding-left: 14px;
  }

  .pack__btn {
    flex: 1 1 auto;
  }
}

@keyframes inventory-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes inventory-rise {
  from {
    opacity: 0;
    transform: translateY(12px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
</style>
