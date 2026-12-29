import type { Item, ItemRarity, ItemSlot } from '../items/ItemTypes';

export type PlayerState = 'idle' | 'run' | 'attack' | 'dodge' | 'dead';

export interface BossTelemetry {
  name: string;
  hp: number;
  maxHp: number;
  aggro: boolean;
  alive: boolean;
}

export interface PlayerModifierSummary {
  damageMultiplier: number;
  critChance: number;
  critMultiplier: number;
  maxHealth: number;
  damageReduction: number;
  potionHeal: number;
  dodgeCooldown: number;
  maxPotions: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface Vec2Like {
  x: number;
  z: number;
}

/** Common lifecycle contract for every module owned by the Game orchestrator. */
export interface GameSystem {
  readonly name: string;
  resize?(width: number, height: number, pixelRatio: number): void;
  update?(dt: number, elapsed: number): void;
  dispose(): void;
}

export type CombatEventKind =
  | 'player-hit'
  | 'player-dodged'
  | 'player-heal'
  | 'player-death'
  | 'player-respawn'
  | 'enemy-killed'
  | 'boss-killed'
  | 'item-picked';

/** Discrete combat notifications pushed to the UI layer (damage flash, death, etc.). */
export interface CombatEvent {
  kind: CombatEventKind;
  amount?: number;
  x: number;
  z: number;
  text?: string;
  rarity?: ItemRarity;
}

export interface Telemetry {
  health: number;
  maxHealth: number;
  stamina: number;
  maxStamina: number;
  /** 0..1, where 1 means ready. */
  attackReady: number;
  dodgeReady: number;
  potions: number;
  maxPotions: number;
  kills: number;
  enemies: { x: number; z: number; aggro: boolean; kind: string }[];
  fps: number;
  fpsAvg: number;
  fpsMin: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  camYaw: number;
  camDistance: number;
  wading: boolean;
  state: PlayerState;
  moveTarget: { x: number; z: number } | null;
  /** Remaining navigation waypoints (empty when not following a path). */
  path: { x: number; z: number }[];
  embers: number;
  loot: { x: number; z: number; kind: 'ember' | 'potion' | 'item'; rarity?: ItemRarity }[];
  audioMuted: boolean;
  shrineNear: boolean;
  shrineOpen: boolean;
  upgrades: { edge: number; vigor: number; swiftness: number; alchemy: number };
  equipment: Partial<Record<ItemSlot, Item | null>>;
  inventory: Item[];
  inventoryOpen: boolean;
  boss: BossTelemetry | null;
}

export interface WorldSummary {
  halfSize: number;
  resolution: number;
  heights: Float32Array;
  waterLevel: number;
  spawn: { x: number; z: number };
  trees: { x: number; z: number; radius: number }[];
  rocks: { x: number; z: number; radius: number }[];
  ruins: { x: number; z: number; kind: 'pillar' | 'brazier' }[];
  shrine: { x: number; z: number };
  bossArena: { x: number; z: number; radius: number };
  stats: {
    trees: number;
    grass: number;
    ferns: number;
    rocks: number;
    bushes: number;
  };
}

export interface GameCallbacks {
  onReady(summary: WorldSummary): void;
  onTelemetry(telemetry: Telemetry): void;
  onError(message: string): void;
  onCombat?(event: CombatEvent): void;
}

export interface EnemyDebugInfo {
  kind: string;
  x: number;
  y: number;
  z: number;
  hp: number;
  maxHp: number;
  state: string;
  alive: boolean;
  aggro: boolean;
}

export interface DebugSnapshot {
  ready: boolean;
  telemetry: Telemetry | null;
  stats: WorldSummary['stats'] | null;
  camera: { x: number; y: number; z: number; yaw: number; distance: number };
  renderer: {
    gpu: string;
    webglVersion: string;
    pixelRatio: number;
    renderScale: number;
    width: number;
    height: number;
  };
  vitals: {
    health: number;
    stamina: number;
    attackReady: number;
    dodgeReady: number;
    potions: number;
    embers: number;
  };
  enemies: EnemyDebugInfo[];
  kills: number;
  combat: { hitsDealt: number; hitsTaken: number; dodges: number };
  path: { x: number; z: number }[];
  telegraphs: number;
  loot: { x: number; z: number; kind: 'ember' | 'potion' | 'item'; rarity?: ItemRarity }[];
  audio: { state: string; muted: boolean };
  shrine: { x: number; z: number; near: boolean; open: boolean };
  upgrades: { edge: number; vigor: number; swiftness: number; alchemy: number };
  projectiles: number;
  equipment: Partial<Record<ItemSlot, Item | null>>;
  inventory: Item[];
  inventoryOpen: boolean;
  boss: BossTelemetry | null;
  modifiers: PlayerModifierSummary;
  saved: boolean;
  frameSamples: number[];
  pendingMoveTarget: { x: number; z: number } | null;
  objects: { sceneChildren: number; meshes: number; instancedMeshes: number };
  player: { x: number; y: number; z: number; state: PlayerState };
  assets: number;
}

/** Debug probe exposed on window.__ASHEN_DEBUG__ (consumed by scripts/verify.mjs). */
export interface DebugProbe {
  getSnapshot(): DebugSnapshot;
  /** Project a world position to viewport CSS pixels (null when behind the camera). */
  worldToScreen(x: number, y: number, z: number): { x: number; y: number } | null;
}
