<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Game } from '@/game/Game';
import { useGameStore } from '@/ui/stores/gameStore';
import HudOverlay from '@/ui/components/HudOverlay.vue';
import LoadingScreen from '@/ui/components/LoadingScreen.vue';

const store = useGameStore();
const canvasRef = ref<HTMLCanvasElement | null>(null);

let game: Game | null = null;
let keyAbort: AbortController | null = null;
let stopRespawnWatch: (() => void) | null = null;
let stopUpgradeWatch: (() => void) | null = null;
let stopShrineCloseWatch: (() => void) | null = null;
let stopEquipWatch: (() => void) | null = null;
let stopUnequipWatch: (() => void) | null = null;
let stopSalvageWatch: (() => void) | null = null;
let stopInventoryCloseWatch: (() => void) | null = null;

declare global {
  interface Window {
    __ASHEN_DEBUG__?: { getSnapshot: () => unknown };
  }
}

onMounted(async () => {
  const canvas = canvasRef.value;
  if (!canvas) return;
  game = new Game(canvas, {
    onReady: (summary) => store.applyWorld(summary),
    onTelemetry: (telemetry) => store.applyTelemetry(telemetry),
    onCombat: (event) => store.applyCombat(event),
    onError: (message) => store.setError(message),
  });
  window.__ASHEN_DEBUG__ = game.createDebugProbe();

  stopRespawnWatch = watch(
    () => store.respawnRequest,
    () => game?.respawnPlayer(),
  );
  stopUpgradeWatch = watch(
    () => store.upgradeRequest,
    (request) => {
      if (request) game?.purchaseUpgrade(request.id);
    },
  );
  stopShrineCloseWatch = watch(
    () => store.shrineCloseRequest,
    () => game?.closeShrine(),
  );
  stopEquipWatch = watch(
    () => store.equipRequest,
    (request) => {
      if (request) game?.equipItem(request.index);
    },
  );
  stopUnequipWatch = watch(
    () => store.unequipRequest,
    (request) => {
      if (request) game?.unequipItem(request.slot);
    },
  );
  stopSalvageWatch = watch(
    () => store.salvageRequest,
    (request) => {
      if (request) game?.salvageItem(request.index);
    },
  );
  stopInventoryCloseWatch = watch(
    () => store.inventoryCloseRequest,
    () => game?.closeInventory(),
  );

  keyAbort = new AbortController();
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.code === 'F3') {
        event.preventDefault();
        store.togglePerf();
      } else if (event.code === 'KeyH') {
        store.toggleHelp();
      } else if (event.code === 'KeyM') {
        game?.toggleAudioMute();
      }
    },
    { signal: keyAbort.signal },
  );

  await game.start();
});

onBeforeUnmount(() => {
  stopRespawnWatch?.();
  stopRespawnWatch = null;
  stopUpgradeWatch?.();
  stopUpgradeWatch = null;
  stopShrineCloseWatch?.();
  stopShrineCloseWatch = null;
  stopEquipWatch?.();
  stopEquipWatch = null;
  stopUnequipWatch?.();
  stopUnequipWatch = null;
  stopSalvageWatch?.();
  stopSalvageWatch = null;
  stopInventoryCloseWatch?.();
  stopInventoryCloseWatch = null;
  keyAbort?.abort();
  keyAbort = null;
  game?.dispose();
  game = null;
  delete window.__ASHEN_DEBUG__;
});
</script>

<template>
  <div class="game-root">
    <canvas ref="canvasRef" class="game-canvas" aria-label="灰烬之森游戏画面"></canvas>
    <div class="vignette" aria-hidden="true"></div>
    <HudOverlay v-if="store.status === 'ready'" />
    <Transition name="loading-fade">
      <LoadingScreen v-if="store.status !== 'ready'" />
    </Transition>
  </div>
</template>

<style scoped>
.game-root {
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: #050807;
}

.game-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  outline: none;
  cursor: crosshair;
}

.vignette {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  background:
    radial-gradient(ellipse at 50% 48%, rgba(0, 0, 0, 0) 48%, rgba(2, 5, 5, 0.52) 100%),
    linear-gradient(
      to bottom,
      rgba(3, 6, 6, 0.35) 0%,
      rgba(0, 0, 0, 0) 16%,
      rgba(0, 0, 0, 0) 78%,
      rgba(2, 4, 4, 0.5) 100%
    );
}

.loading-fade-leave-active {
  transition: opacity 0.6s ease;
}

.loading-fade-leave-to {
  opacity: 0;
}
</style>
