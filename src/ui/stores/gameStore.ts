import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import type { CombatEvent, Telemetry, WorldSummary } from '@/game/core/GameTypes';
import type { UpgradeId } from '@/game/progression/Upgrades';
import type { ItemSlot } from '@/game/items/ItemTypes';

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
  shrineNear: false,
  shrineOpen: false,
  upgrades: { edge: 0, vigor: 0, swiftness: 0, alchemy: 0 },
  equipment: {},
  inventory: [],
  inventoryOpen: false,
  boss: null,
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
  /** Forwarded to Game.purchaseUpgrade by App.vue. */
  const upgradeRequest = ref<{ id: UpgradeId; nonce: number } | null>(null);
  /** Increments when the player asks to close the shrine panel. */
  const shrineCloseRequest = ref(0);
  /** Item/inventory UI requests forwarded to Game by App.vue. */
  const equipRequest = ref<{ index: number; nonce: number } | null>(null);
  const unequipRequest = ref<{ slot: ItemSlot; nonce: number } | null>(null);
  const salvageRequest = ref<{ index: number; nonce: number } | null>(null);
  const inventoryCloseRequest = ref(0);
  /** Increments when the boss dies; drives the victory banner. */
  const bossBannerKey = ref(0);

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
    } else if (event.kind === 'boss-killed') {
      bossBannerKey.value += 1;
    }
  }

  function requestRespawn(): void {
    respawnRequest.value += 1;
  }

  function requestUpgrade(id: UpgradeId): void {
    upgradeRequest.value = { id, nonce: (upgradeRequest.value?.nonce ?? 0) + 1 };
  }

  function requestCloseShrine(): void {
    shrineCloseRequest.value += 1;
  }

  function requestEquip(index: number): void {
    equipRequest.value = { index, nonce: (equipRequest.value?.nonce ?? 0) + 1 };
  }

  function requestUnequip(slot: ItemSlot): void {
    unequipRequest.value = { slot, nonce: (unequipRequest.value?.nonce ?? 0) + 1 };
  }

  function requestSalvage(index: number): void {
    salvageRequest.value = { index, nonce: (salvageRequest.value?.nonce ?? 0) + 1 };
  }

  function requestCloseInventory(): void {
    inventoryCloseRequest.value += 1;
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
    upgradeRequest,
    shrineCloseRequest,
    equipRequest,
    unequipRequest,
    salvageRequest,
    inventoryCloseRequest,
    bossBannerKey,
    healthRatio,
    staminaRatio,
    applyWorld,
    applyTelemetry,
    applyCombat,
    requestRespawn,
    requestUpgrade,
    requestCloseShrine,
    requestEquip,
    requestUnequip,
    requestSalvage,
    requestCloseInventory,
    setError,
    togglePerf,
    toggleHelp,
  };
});
