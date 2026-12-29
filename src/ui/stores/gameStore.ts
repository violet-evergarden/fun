import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import type { CombatEvent, Telemetry, WorldSummary } from '@/game/core/GameTypes';

export type GameStatus = 'loading' | 'ready' | 'error';

const initialTelemetry = (): Telemetry => ({
  health: 100,
  maxHealth: 100,
  stamina: 100,
  maxStamina: 100,
  attackReady: 1,
  dodgeReady: 1,
  potions: 3,
  maxPotions: 3,
  kills: 0,
  enemies: [],
  fps: 0,
  fpsAvg: 0,
  fpsMin: 0,
  frameMs: 0,
  drawCalls: 0,
  triangles: 0,
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  camYaw: 0,
  camDistance: 40,
  wading: false,
  state: 'idle',
  moveTarget: null,
  path: [],
  embers: 0,
  loot: [],
  audioMuted: false,
});

/**
 * UI-facing game state. The game layer never imports Vue/Pinia; App.vue bridges
 * GameCallbacks into these actions. Telemetry is pushed at ~10 Hz.
 */
export const useGameStore = defineStore('game', () => {
  const status = ref<GameStatus>('loading');
  const errorMessage = ref<string | null>(null);
  const world = shallowRef<WorldSummary | null>(null);
  const telemetry = ref<Telemetry>(initialTelemetry());
  const showPerf = ref(true);
  const showHelp = ref(true);
  /** Increments whenever the player takes damage; drives the red hurt flash. */
  const damageFlash = ref(0);
  /** Increments on respawn requests from the death overlay; App.vue forwards it to Game. */
  const respawnRequest = ref(0);

  const healthRatio = computed(() =>
    Math.max(0, Math.min(1, telemetry.value.health / Math.max(1, telemetry.value.maxHealth))),
  );
  const staminaRatio = computed(() =>
    Math.max(0, Math.min(1, telemetry.value.stamina / Math.max(1, telemetry.value.maxStamina))),
  );

  function applyWorld(summary: WorldSummary): void {
    world.value = summary;
    status.value = 'ready';
  }

  function applyTelemetry(next: Telemetry): void {
    telemetry.value = next;
  }

  function applyCombat(event: CombatEvent): void {
    if (event.kind === 'player-hit' || event.kind === 'player-death') {
      damageFlash.value += 1;
    }
  }

  function requestRespawn(): void {
    respawnRequest.value += 1;
  }

  function setError(message: string): void {
    errorMessage.value = message;
    status.value = 'error';
  }

  function togglePerf(): void {
    showPerf.value = !showPerf.value;
  }

  function toggleHelp(): void {
    showHelp.value = !showHelp.value;
  }

  return {
    status,
    errorMessage,
    world,
    telemetry,
    showPerf,
    showHelp,
    damageFlash,
    respawnRequest,
    healthRatio,
    staminaRatio,
    applyWorld,
    applyTelemetry,
    applyCombat,
    requestRespawn,
    setError,
    togglePerf,
    toggleHelp,
  };
});
