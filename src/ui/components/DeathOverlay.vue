<script setup lang="ts">
import { computed } from 'vue';
import { useGameStore } from '@/ui/stores/gameStore';

const store = useGameStore();
const kills = computed(() => store.telemetry.kills);
</script>

<template>
  <div class="death" role="alertdialog" aria-labelledby="death-title">
    <div class="death__veil" aria-hidden="true"></div>
    <div class="death__panel">
      <p class="death__eyebrow">ASHEN WOOD</p>
      <h2 id="death-title" class="death__title">你已陨落</h2>
      <div class="death__divider" aria-hidden="true">
        <span></span>
        <i></i>
        <span></span>
      </div>
      <p class="death__subtitle">灰烬吞没了行者，但余温尚未熄灭。</p>
      <p class="death__kills">
        本次肃清 <strong>{{ kills }}</strong> 个灰烬造物
      </p>
      <button type="button" class="death__button" @click="store.requestRespawn()">
        重返灰烬营地
        <span class="death__button-key">R</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.death {
  position: fixed;
  inset: 0;
  z-index: 12;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  animation: death-in 0.9s ease both;
}

.death__veil {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse at 50% 45%, rgba(60, 8, 6, 0.35) 0%, rgba(8, 2, 2, 0.86) 72%),
    rgba(4, 2, 2, 0.55);
  backdrop-filter: grayscale(0.6) blur(1.5px);
}

.death__panel {
  position: relative;
  z-index: 1;
  min-width: 380px;
  padding: 34px 52px 32px;
  text-align: center;
  border-top: 1px solid rgba(190, 74, 52, 0.45);
  border-bottom: 1px solid rgba(190, 74, 52, 0.45);
  background: linear-gradient(180deg, rgba(18, 8, 6, 0.55), rgba(8, 4, 3, 0.82));
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.7);
  animation: death-panel 0.7s 0.15s ease both;
}

.death__eyebrow {
  margin: 0 0 10px;
  font-family: var(--font-ui);
  font-size: 10px;
  letter-spacing: 0.52em;
  color: rgba(198, 128, 92, 0.75);
}

.death__title {
  margin: 0;
  font-family: var(--font-display);
  font-size: 46px;
  font-weight: 600;
  letter-spacing: 0.28em;
  text-indent: 0.28em;
  color: #e9c2ae;
  text-shadow:
    0 4px 24px rgba(0, 0, 0, 0.9),
    0 0 36px rgba(210, 70, 40, 0.35);
}

.death__divider {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 16px auto 16px;
  width: 220px;
}

.death__divider span {
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(190, 74, 52, 0.65), transparent);
}

.death__divider i {
  width: 7px;
  height: 7px;
  transform: rotate(45deg);
  background: #c2543a;
  box-shadow: 0 0 14px rgba(255, 90, 50, 0.8);
}

.death__subtitle {
  margin: 0 0 8px;
  font-family: var(--font-display);
  font-size: 14px;
  letter-spacing: 0.14em;
  color: rgba(226, 196, 176, 0.82);
}

.death__kills {
  margin: 0 0 22px;
  font-family: var(--font-ui);
  font-size: 12px;
  letter-spacing: 0.16em;
  color: rgba(214, 190, 168, 0.68);
}

.death__kills strong {
  font-family: var(--font-mono);
  font-size: 15px;
  color: #f0c78a;
}

.death__button {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  padding: 10px 26px;
  font-family: var(--font-display);
  font-size: 15px;
  letter-spacing: 0.22em;
  color: #f3dfbd;
  cursor: pointer;
  background: linear-gradient(180deg, rgba(84, 34, 22, 0.85), rgba(38, 14, 10, 0.92));
  border: 1px solid rgba(210, 150, 92, 0.55);
  border-radius: 2px;
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.75),
    0 8px 22px rgba(0, 0, 0, 0.55);
  transition:
    transform 0.15s ease,
    box-shadow 0.15s ease,
    filter 0.15s ease;
}

.death__button:hover {
  filter: brightness(1.18);
  transform: translateY(-1px);
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.75),
    0 0 24px rgba(255, 110, 60, 0.35),
    0 8px 22px rgba(0, 0, 0, 0.55);
}

.death__button:active {
  transform: translateY(1px);
}

.death__button-key {
  padding: 1px 7px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
  color: #ffd9a0;
  background: rgba(12, 8, 6, 0.85);
  border: 1px solid rgba(210, 150, 92, 0.5);
  border-radius: 2px;
}

@keyframes death-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes death-panel {
  from {
    opacity: 0;
    transform: translateY(14px) scale(0.97);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
</style>
