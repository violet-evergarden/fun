<script setup lang="ts">
import { useGameStore } from '@/ui/stores/gameStore';
import ZonePlate from './ZonePlate.vue';
import PerfPanel from './PerfPanel.vue';
import HealthGlobe from './HealthGlobe.vue';
import SkillBar from './SkillBar.vue';
import Minimap from './Minimap.vue';
import DeathOverlay from './DeathOverlay.vue';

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
    <DeathOverlay v-if="store.telemetry.state === 'dead'" />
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

@keyframes hud-hurt {
  0% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}
</style>
