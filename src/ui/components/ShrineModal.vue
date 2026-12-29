<script setup lang="ts">
import { computed } from 'vue';
import { UPGRADES, upgradeCost } from '@/game/progression/Upgrades';
import { useGameStore } from '@/ui/stores/gameStore';

const store = useGameStore();

const rows = computed(() => {
  const levels = store.telemetry.upgrades;
  return UPGRADES.map((def) => {
    const level = levels[def.id];
    const cost = upgradeCost(def, level);
    const maxed = cost === null;
    const affordable = cost !== null && store.telemetry.embers >= cost;
    return {
      id: def.id,
      name: def.name,
      level,
      maxLevel: def.maxLevel,
      cost,
      maxed,
      affordable,
      currentDesc: def.description(level),
      nextDesc: maxed ? null : def.description(level + 1),
    };
  });
});
</script>

<template>
  <div class="shrine-modal" role="dialog" aria-modal="true" aria-labelledby="shrine-title">
    <div class="shrine-modal__veil" aria-hidden="true"></div>
    <div class="shrine-modal__panel">
      <header class="shrine-modal__header">
        <p class="shrine-modal__eyebrow">EMBER SHRINE</p>
        <h2 id="shrine-title" class="shrine-modal__title">灰烬祭坛</h2>
        <div class="shrine-modal__divider" aria-hidden="true">
          <span></span>
          <i></i>
          <span></span>
        </div>
        <p class="shrine-modal__lead">向沉睡的余烬献上战利品，换取向前的力量。</p>
        <div class="shrine-modal__balance">
          <span class="shrine-modal__balance-icon" aria-hidden="true"></span>
          <span class="shrine-modal__balance-label">持有余烬</span>
          <strong class="shrine-modal__balance-value">{{ store.telemetry.embers }}</strong>
        </div>
      </header>

      <ul class="shrine-modal__list">
        <li
          v-for="row in rows"
          :key="row.id"
          class="upgrade"
          :class="{ 'upgrade--maxed': row.maxed, 'upgrade--affordable': row.affordable }"
        >
          <div class="upgrade__info">
            <div class="upgrade__head">
              <span class="upgrade__name">{{ row.name }}</span>
              <span class="upgrade__pips" aria-hidden="true">
                <i
                  v-for="n in row.maxLevel"
                  :key="n"
                  :class="{ 'upgrade__pip--filled': n <= row.level }"
                ></i>
              </span>
              <span class="upgrade__level">{{ row.level }} / {{ row.maxLevel }}</span>
            </div>
            <p class="upgrade__current">当前：{{ row.currentDesc }}</p>
            <p v-if="row.nextDesc" class="upgrade__next">下一级：{{ row.nextDesc }}</p>
            <p v-else class="upgrade__next upgrade__next--maxed">已达上限</p>
          </div>
          <button
            type="button"
            class="upgrade__buy"
            :disabled="row.maxed || !row.affordable"
            @click="store.requestUpgrade(row.id)"
          >
            <template v-if="row.maxed">已圆满</template>
            <template v-else>
              献祭 <strong>{{ row.cost }}</strong> 余烬
            </template>
          </button>
        </li>
      </ul>

      <footer class="shrine-modal__footer">
        <button type="button" class="shrine-modal__close" @click="store.requestCloseShrine()">
          离开祭坛
          <span class="shrine-modal__key">E</span>
          <span class="shrine-modal__key">Esc</span>
        </button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.shrine-modal {
  position: fixed;
  inset: 0;
  z-index: 15;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  animation: shrine-fade 0.25s ease both;
}

.shrine-modal__veil {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse at 50% 42%, rgba(18, 54, 52, 0.34) 0%, rgba(4, 8, 8, 0.82) 74%),
    rgba(3, 6, 6, 0.5);
  backdrop-filter: blur(1.5px);
}

.shrine-modal__panel {
  position: relative;
  z-index: 1;
  width: min(660px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  padding: 28px 34px 24px;
  background:
    linear-gradient(160deg, rgba(18, 26, 25, 0.96) 0%, rgba(8, 12, 12, 0.97) 100%), #0a0f0f;
  border: 1px solid rgba(140, 200, 192, 0.42);
  box-shadow:
    0 30px 90px rgba(0, 0, 0, 0.78),
    inset 0 0 0 1px rgba(0, 0, 0, 0.85),
    inset 0 0 60px rgba(70, 180, 170, 0.07);
  animation: shrine-rise 0.3s ease both;
}

.shrine-modal__header {
  text-align: center;
}

.shrine-modal__eyebrow {
  margin: 0 0 6px;
  font-family: var(--font-ui);
  font-size: 10px;
  letter-spacing: 0.5em;
  color: rgba(127, 224, 212, 0.72);
}

.shrine-modal__title {
  margin: 0;
  font-family: var(--font-display);
  font-size: 34px;
  font-weight: 600;
  letter-spacing: 0.26em;
  text-indent: 0.26em;
  color: #e6f2ec;
  text-shadow:
    0 4px 20px rgba(0, 0, 0, 0.9),
    0 0 30px rgba(95, 220, 205, 0.35);
}

.shrine-modal__divider {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 12px auto 12px;
  width: 220px;
}

.shrine-modal__divider span {
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(127, 224, 212, 0.6), transparent);
}

.shrine-modal__divider i {
  width: 7px;
  height: 7px;
  transform: rotate(45deg);
  background: #7fe0d4;
  box-shadow: 0 0 14px rgba(95, 220, 205, 0.85);
}

.shrine-modal__lead {
  margin: 0 0 12px;
  font-family: var(--font-display);
  font-size: 13px;
  letter-spacing: 0.1em;
  color: rgba(214, 228, 220, 0.78);
}

.shrine-modal__balance {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 14px;
  background: rgba(10, 14, 13, 0.85);
  border: 1px solid rgba(200, 164, 92, 0.4);
  border-radius: 2px;
}

.shrine-modal__balance-icon {
  width: 10px;
  height: 10px;
  transform: rotate(45deg);
  background: linear-gradient(135deg, #ffe2a6 0%, #ff9a3d 55%, #c8521e 100%);
  box-shadow: 0 0 10px rgba(255, 150, 60, 0.75);
}

.shrine-modal__balance-label {
  font-family: var(--font-ui);
  font-size: 11px;
  letter-spacing: 0.16em;
  color: var(--parchment-dim);
}

.shrine-modal__balance-value {
  font-family: var(--font-mono);
  font-size: 16px;
  color: #ffd994;
}

.shrine-modal__list {
  list-style: none;
  margin: 18px 0 16px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.upgrade {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 11px 14px;
  background: linear-gradient(120deg, rgba(20, 28, 27, 0.85), rgba(11, 15, 15, 0.85));
  border: 1px solid rgba(140, 200, 192, 0.18);
  border-radius: 2px;
  transition: border-color 0.15s ease;
}

.upgrade--affordable {
  border-color: rgba(127, 224, 212, 0.45);
}

.upgrade--affordable:hover {
  border-color: rgba(150, 235, 224, 0.7);
}

.upgrade--maxed {
  opacity: 0.78;
}

.upgrade__info {
  flex: 1;
  min-width: 0;
}

.upgrade__head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.upgrade__name {
  font-family: var(--font-display);
  font-size: 16px;
  letter-spacing: 0.12em;
  color: #ecdfc2;
}

.upgrade__pips {
  display: inline-flex;
  gap: 4px;
}

.upgrade__pips i {
  width: 8px;
  height: 8px;
  transform: rotate(45deg);
  background: rgba(30, 40, 38, 0.9);
  border: 1px solid rgba(140, 200, 192, 0.35);
}

.upgrade__pips i.upgrade__pip--filled {
  background: #7fe0d4;
  border-color: #b6f5ec;
  box-shadow: 0 0 8px rgba(95, 220, 205, 0.75);
}

.upgrade__level {
  margin-left: auto;
  font-family: var(--font-mono);
  font-size: 11px;
  color: rgba(214, 228, 220, 0.6);
}

.upgrade__current,
.upgrade__next {
  margin: 4px 0 0;
  font-family: var(--font-ui);
  font-size: 11.5px;
  letter-spacing: 0.03em;
  line-height: 1.45;
}

.upgrade__current {
  color: rgba(226, 232, 220, 0.82);
}

.upgrade__next {
  color: rgba(127, 224, 212, 0.82);
}

.upgrade__next--maxed {
  color: rgba(200, 180, 130, 0.7);
}

.upgrade__buy {
  flex: 0 0 auto;
  min-width: 124px;
  padding: 8px 12px;
  font-family: var(--font-ui);
  font-size: 12px;
  letter-spacing: 0.06em;
  color: #ffe3b0;
  cursor: pointer;
  background: linear-gradient(180deg, rgba(74, 46, 22, 0.9), rgba(38, 24, 12, 0.95));
  border: 1px solid rgba(210, 160, 92, 0.55);
  border-radius: 2px;
  transition:
    filter 0.15s ease,
    transform 0.15s ease;
}

.upgrade__buy strong {
  font-family: var(--font-mono);
  font-size: 13px;
  color: #ffd27a;
}

.upgrade__buy:hover:not(:disabled) {
  filter: brightness(1.18);
  transform: translateY(-1px);
}

.upgrade__buy:active:not(:disabled) {
  transform: translateY(1px);
}

.upgrade__buy:disabled {
  cursor: not-allowed;
  color: rgba(200, 196, 184, 0.45);
  background: rgba(20, 24, 23, 0.8);
  border-color: rgba(120, 124, 116, 0.3);
}

.upgrade__buy:disabled strong {
  color: rgba(200, 196, 184, 0.5);
}

.shrine-modal__footer {
  display: flex;
  justify-content: center;
  padding-top: 6px;
}

.shrine-modal__close {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 22px;
  font-family: var(--font-display);
  font-size: 13px;
  letter-spacing: 0.18em;
  color: #d9e6e0;
  cursor: pointer;
  background: rgba(14, 20, 19, 0.9);
  border: 1px solid rgba(140, 200, 192, 0.38);
  border-radius: 2px;
  transition:
    filter 0.15s ease,
    transform 0.15s ease;
}

.shrine-modal__close:hover {
  filter: brightness(1.2);
  transform: translateY(-1px);
}

.shrine-modal__key {
  padding: 0 6px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  color: #bfe9e2;
  background: rgba(8, 12, 12, 0.9);
  border: 1px solid rgba(140, 200, 192, 0.4);
  border-radius: 2px;
}

@keyframes shrine-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes shrine-rise {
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
