<script setup lang="ts">
import { useGameStore } from '@/ui/stores/gameStore';
import ZonePlate from './ZonePlate.vue';
import PerfPanel from './PerfPanel.vue';
import HealthGlobe from './HealthGlobe.vue';
import SkillBar from './SkillBar.vue';
import Minimap from './Minimap.vue';
import DeathOverlay from './DeathOverlay.vue';
import ShrineModal from './ShrineModal.vue';
import InventoryModal from './InventoryModal.vue';
import BossBar from './BossBar.vue';

const store = useGameStore();
</script>

<template>
  <div class="hud">
    <div class="hud__zone">
      <ZonePlate />
    </div>
    <div class="hud__perf">
      <PerfPanel v-if="store.showPerf" />
    </div>
    <div class="hud__globe">
      <HealthGlobe />
    </div>
    <div class="hud__skills">
      <SkillBar />
    </div>
    <div class="hud__minimap">
      <Minimap />
    </div>
    <div
      v-if="store.damageFlash > 0"
      :key="store.damageFlash"
      class="hud__hurt"
      aria-hidden="true"
    ></div>
    <Transition name="shrine-prompt">
      <div
        v-if="
          store.telemetry.shrineNear &&
          !store.telemetry.shrineOpen &&
          store.telemetry.state !== 'dead'
        "
        class="hud__shrine-prompt"
      >
        <kbd class="hud__shrine-key">E</kbd>
        <span class="hud__shrine-text">灰烬祭坛 · 献祭余烬强化</span>
        <span class="hud__shrine-embers">余烬 {{ store.telemetry.embers }}</span>
      </div>
    </Transition>
    <DeathOverlay v-if="store.telemetry.state === 'dead'" />
    <ShrineModal v-if="store.telemetry.shrineOpen" />
    <InventoryModal v-if="store.telemetry.inventoryOpen" />
    <BossBar />
    <div
      v-if="store.bossBannerKey > 0"
      :key="store.bossBannerKey"
      class="hud__banner"
      aria-live="polite"
    >
      <span class="hud__banner-sub">EMBER WARDEN SLAIN</span>
      <span class="hud__banner-title">烬冠守卫已被讨伐</span>
    </div>
  </div>
</template>

<style scoped>
.hud {
  position: fixed;
  inset: 0;
  z-index: 5;
  pointer-events: none;
  user-select: none;
}

.hud__zone {
  position: absolute;
  top: 22px;
  left: 24px;
}

.hud__perf {
  position: absolute;
  top: 22px;
  right: 24px;
}

.hud__globe {
  position: absolute;
  left: 34px;
  bottom: 30px;
}

.hud__skills {
  position: absolute;
  left: 50%;
  bottom: 26px;
  transform: translateX(-50%);
}

.hud__minimap {
  position: absolute;
  right: 38px;
  bottom: 52px;
}

.hud__hurt {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(
    ellipse at 50% 50%,
    rgba(120, 10, 6, 0) 42%,
    rgba(150, 18, 10, 0.55) 100%
  );
  animation: hud-hurt 0.5s ease-out forwards;
}

.hud__shrine-prompt {
  position: absolute;
  left: 50%;
  bottom: 196px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 16px;
  background: linear-gradient(180deg, rgba(12, 20, 19, 0.88), rgba(6, 10, 10, 0.86));
  border: 1px solid rgba(127, 224, 212, 0.45);
  border-radius: 2px;
  box-shadow:
    0 10px 26px rgba(0, 0, 0, 0.55),
    0 0 22px rgba(95, 220, 205, 0.16);
  font-family: var(--font-ui);
  text-shadow: 0 1px 3px #000;
}

.hud__shrine-key {
  padding: 1px 8px;
  font-family: var(--font-mono);
  font-size: 12px;
  color: #d8fff8;
  background: rgba(8, 14, 14, 0.9);
  border: 1px solid rgba(127, 224, 212, 0.6);
  border-radius: 2px;
  box-shadow: 0 0 10px rgba(95, 220, 205, 0.35);
}

.hud__shrine-text {
  font-family: var(--font-display);
  font-size: 13px;
  letter-spacing: 0.12em;
  color: #e2efe9;
}

.hud__shrine-embers {
  font-family: var(--font-mono);
  font-size: 11px;
  color: #ffd994;
  letter-spacing: 0.03em;
}

.hud__banner {
  position: absolute;
  left: 50%;
  top: 15%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 14px 44px 13px;
  background: linear-gradient(
    90deg,
    rgba(12, 8, 6, 0) 0%,
    rgba(30, 16, 8, 0.72) 22%,
    rgba(30, 16, 8, 0.72) 78%,
    rgba(12, 8, 6, 0) 100%
  );
  border-top: 1px solid rgba(255, 178, 92, 0.5);
  border-bottom: 1px solid rgba(255, 178, 92, 0.5);
  text-align: center;
  text-shadow: 0 2px 12px rgba(0, 0, 0, 0.9);
  animation: hud-banner 4s ease forwards;
}

.hud__banner-sub {
  font-family: var(--font-ui);
  font-size: 9px;
  letter-spacing: 0.52em;
  color: rgba(255, 190, 110, 0.78);
}

.hud__banner-title {
  font-family: var(--font-display);
  font-size: 26px;
  letter-spacing: 0.3em;
  text-indent: 0.3em;
  color: #ffe2ad;
  text-shadow:
    0 3px 16px rgba(0, 0, 0, 0.9),
    0 0 30px rgba(255, 140, 60, 0.55);
}

@keyframes hud-banner {
  0% {
    opacity: 0;
    transform: translate(-50%, -8px) scale(0.97);
  }
  10% {
    opacity: 1;
    transform: translate(-50%, 0) scale(1);
  }
  78% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

.shrine-prompt-enter-active,
.shrine-prompt-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}

.shrine-prompt-enter-from,
.shrine-prompt-leave-to {
  opacity: 0;
  transform: translate(-50%, 6px);
}

@keyframes hud-hurt {
  0% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}
</style>
