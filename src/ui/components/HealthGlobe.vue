<script setup lang="ts">
import { computed } from 'vue';
import { useGameStore } from '@/ui/stores/gameStore';

const store = useGameStore();

const healthPercent = computed(() => `${(store.healthRatio * 100).toFixed(1)}%`);
const staminaPercent = computed(() => `${(store.staminaRatio * 100).toFixed(1)}%`);
const healthValue = computed(() => Math.ceil(store.telemetry.health));
const healthMax = computed(() => Math.round(store.telemetry.maxHealth));
const staminaValue = computed(() => Math.floor(store.telemetry.stamina));
const lowHealth = computed(() => store.healthRatio < 0.35);
</script>

<template>
  <div class="hud-globe" aria-label="生命与耐力">
    <div class="globe" :class="{ 'globe--low': lowHealth }">
      <div class="globe__liquid" :style="{ height: healthPercent }">
        <div class="globe__wave"></div>
      </div>
      <div class="globe__shine"></div>
      <div class="globe__ring"></div>
      <div class="globe__value">
        <span class="globe__num">{{ healthValue }}</span>
        <span class="globe__max">/ {{ healthMax }}</span>
      </div>
    </div>
    <div class="stamina">
      <div class="stamina__head">
        <span class="stamina__label">耐力</span>
        <span class="stamina__value"
          >{{ staminaValue }} / {{ Math.round(store.telemetry.maxStamina) }}</span
        >
      </div>
      <div class="stamina__track">
        <div class="stamina__fill" :style="{ width: staminaPercent }"></div>
        <div class="stamina__ticks"></div>
      </div>
    </div>
    <div class="embers" aria-label="余烬">
      <span class="embers__icon" aria-hidden="true"></span>
      <span class="embers__label">余烬</span>
      <span class="embers__value">{{ store.telemetry.embers }}</span>
    </div>
  </div>
</template>

<style scoped>
.hud-globe {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  pointer-events: none;
}

.globe {
  position: relative;
  width: 128px;
  height: 128px;
  border-radius: 50%;
  overflow: hidden;
  background: radial-gradient(circle at 42% 34%, #2a1412 0%, #140908 55%, #070403 100%);
  box-shadow:
    0 0 0 2px #1b1610,
    0 0 0 4px #a88a4e,
    0 0 0 5px #2a2216,
    0 10px 26px rgba(0, 0, 0, 0.65),
    inset 0 0 18px rgba(0, 0, 0, 0.75);
}

.globe__liquid {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  background: linear-gradient(to top, #5c0b0c 0%, #9f1717 45%, #d63722 82%, #f0603a 100%);
  transition: height 0.18s ease-out;
  box-shadow: 0 0 18px rgba(224, 64, 32, 0.55);
}

.globe__wave {
  position: absolute;
  left: -35%;
  right: -35%;
  top: -7px;
  height: 14px;
  border-radius: 50%;
  background: #f27a4a;
  opacity: 0.75;
  animation: globe-wave 3.4s ease-in-out infinite alternate;
}

@keyframes globe-wave {
  0% {
    transform: translateX(-6%) scaleY(0.85);
  }
  100% {
    transform: translateX(6%) scaleY(1.1);
  }
}

.globe__shine {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background:
    radial-gradient(circle at 33% 26%, rgba(255, 250, 235, 0.34) 0%, rgba(255, 250, 235, 0) 34%),
    radial-gradient(circle at 50% 50%, rgba(0, 0, 0, 0) 55%, rgba(0, 0, 0, 0.55) 100%);
  pointer-events: none;
}

.globe__ring {
  position: absolute;
  inset: 7px;
  border-radius: 50%;
  border: 1px solid rgba(255, 224, 170, 0.22);
}

.globe--low .globe__liquid {
  animation: globe-pulse 0.9s ease-in-out infinite alternate;
}

@keyframes globe-pulse {
  from {
    filter: brightness(0.9);
  }
  to {
    filter: brightness(1.35);
  }
}

.globe__value {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-shadow: 0 2px 6px rgba(0, 0, 0, 0.9);
  line-height: 1;
}

.globe__num {
  font-family: var(--font-display);
  font-size: 34px;
  font-weight: 700;
  color: #f7ead0;
  letter-spacing: 0.02em;
}

.globe__max {
  margin-top: 3px;
  font-family: var(--font-ui);
  font-size: 11px;
  color: rgba(240, 225, 196, 0.72);
  letter-spacing: 0.08em;
}

.stamina {
  width: 236px;
}

.stamina__head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 4px;
  font-family: var(--font-ui);
  font-size: 11px;
  letter-spacing: 0.14em;
  color: var(--parchment-dim);
  text-shadow: 0 1px 3px #000;
}

.stamina__value {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  color: rgba(230, 216, 184, 0.7);
}

.stamina__track {
  position: relative;
  height: 9px;
  border-radius: 2px;
  background: rgba(6, 9, 8, 0.8);
  box-shadow:
    inset 0 0 0 1px rgba(168, 138, 78, 0.55),
    inset 0 2px 4px rgba(0, 0, 0, 0.8);
  overflow: hidden;
}

.stamina__fill {
  height: 100%;
  background: linear-gradient(90deg, #6f7d3a 0%, #a7b45a 55%, #d6cf82 100%);
  box-shadow: 0 0 10px rgba(180, 190, 100, 0.45);
  transition: width 0.12s linear;
}

.stamina__ticks {
  position: absolute;
  inset: 0;
  background: repeating-linear-gradient(
    90deg,
    transparent 0,
    transparent 23px,
    rgba(0, 0, 0, 0.65) 23px,
    rgba(0, 0, 0, 0.65) 24px
  );
  pointer-events: none;
}

.embers {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px 4px 10px;
  background: linear-gradient(90deg, rgba(16, 12, 8, 0.82) 0%, rgba(10, 8, 6, 0.35) 100%);
  border: 1px solid rgba(200, 164, 92, 0.35);
  border-radius: 2px;
  font-family: var(--font-ui);
  text-shadow: 0 1px 3px #000;
}

.embers__icon {
  width: 10px;
  height: 10px;
  transform: rotate(45deg);
  background: linear-gradient(135deg, #ffe2a6 0%, #ff9a3d 55%, #c8521e 100%);
  box-shadow: 0 0 10px rgba(255, 150, 60, 0.75);
}

.embers__label {
  font-size: 11px;
  letter-spacing: 0.18em;
  color: var(--parchment-dim);
}

.embers__value {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  color: #ffd994;
  letter-spacing: 0.04em;
}
</style>
