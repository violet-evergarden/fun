<script setup lang="ts">
import { computed } from 'vue';
import { useGameStore } from '@/ui/stores/gameStore';

const store = useGameStore();

const boss = computed(() => store.telemetry.boss);
const visible = computed(
  () => !!boss.value && boss.value.alive && (boss.value.aggro || boss.value.hp < boss.value.maxHp),
);
const ratio = computed(() =>
  Math.max(0, Math.min(1, (boss.value?.hp ?? 0) / Math.max(1, boss.value?.maxHp ?? 1))),
);
const hpText = computed(() => Math.ceil(boss.value?.hp ?? 0));
const maxHpText = computed(() => Math.ceil(boss.value?.maxHp ?? 1));
</script>

<template>
  <div v-if="visible && boss" class="boss-bar" role="status" aria-label="首领血量">
    <div class="boss-bar__title">
      <span class="boss-bar__wing" aria-hidden="true"></span>
      <span class="boss-bar__name">{{ boss.name }}</span>
      <span class="boss-bar__wing" aria-hidden="true"></span>
    </div>
    <div class="boss-bar__frame">
      <i class="boss-bar__diamond" aria-hidden="true"></i>
      <div
        class="boss-bar__track"
        role="progressbar"
        aria-valuemin="0"
        :aria-valuemax="maxHpText"
        :aria-valuenow="hpText"
      >
        <div class="boss-bar__fill" :style="{ width: `${ratio * 100}%` }"></div>
        <span class="boss-bar__value">{{ hpText }} / {{ maxHpText }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.boss-bar {
  position: fixed;
  top: 22px;
  left: 50%;
  z-index: 6;
  width: min(560px, 52vw);
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  pointer-events: none;
  user-select: none;
  font-family: var(--font-ui);
  animation: boss-bar-in 0.35s ease both;
}

.boss-bar__title {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  width: 100%;
}

.boss-bar__wing {
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(200, 164, 92, 0.6));
}

.boss-bar__wing:last-child {
  transform: scaleX(-1);
}

.boss-bar__name {
  font-family: var(--font-display);
  font-size: 19px;
  font-weight: 600;
  letter-spacing: 0.34em;
  text-indent: 0.34em;
  white-space: nowrap;
  color: var(--gold-bright);
  text-shadow:
    0 2px 10px rgba(0, 0, 0, 0.95),
    0 0 22px rgba(255, 120, 50, 0.35);
}

.boss-bar__frame {
  position: relative;
  width: 100%;
}

.boss-bar__diamond {
  position: absolute;
  top: -5px;
  left: 50%;
  z-index: 2;
  width: 9px;
  height: 9px;
  transform: translateX(-50%) rotate(45deg);
  background: linear-gradient(135deg, #ffe9b8 0%, #e0a54e 55%, #8a5a22 100%);
  border: 1px solid rgba(255, 226, 166, 0.85);
  box-shadow: 0 0 12px rgba(255, 150, 70, 0.75);
}

.boss-bar__track {
  position: relative;
  height: 18px;
  overflow: hidden;
  background: linear-gradient(180deg, rgba(20, 10, 8, 0.92), rgba(8, 5, 4, 0.94));
  border: 1px solid rgba(200, 164, 92, 0.58);
  border-radius: 2px;
  box-shadow:
    0 8px 24px rgba(0, 0, 0, 0.6),
    0 0 22px rgba(255, 106, 58, 0.14),
    inset 0 0 0 1px rgba(0, 0, 0, 0.85),
    inset 0 2px 6px rgba(0, 0, 0, 0.8);
}

.boss-bar__fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  background: linear-gradient(180deg, #ff8f4a 0%, #e2522a 38%, #a51f17 100%);
  box-shadow: 0 0 14px rgba(255, 96, 44, 0.65);
  transition: width 0.12s linear;
}

.boss-bar__fill::after {
  content: '';
  position: absolute;
  inset: 1px 1px auto 1px;
  height: 38%;
  background: linear-gradient(180deg, rgba(255, 236, 200, 0.42), rgba(255, 236, 200, 0));
}

.boss-bar__value {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.08em;
  color: #ffe9c8;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.95);
}

@keyframes boss-bar-in {
  from {
    opacity: 0;
    transform: translate(-50%, -8px);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
}
</style>
