import * as THREE from 'three';
import { AssetManager } from './core/AssetManager';
import type {
  CombatEvent,
  DebugProbe,
  DebugSnapshot,
  GameCallbacks,
  GameSystem,
  Telemetry,
  WorldSummary,
} from './core/GameTypes';
import { Renderer } from './core/Renderer';
import { CameraRig } from './camera/CameraRig';
import { InputManager } from './input/InputManager';
import { PlayerInputAdapter } from './input/PlayerInputAdapter';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { TerrainField } from './world/TerrainField';
import { Environment } from './world/Environment';
import { Terrain } from './world/Terrain';
import { Water } from './world/Water';
import { Vegetation } from './world/Vegetation';
import { Ruins } from './world/Ruins';
import { Ambience } from './world/Ambience';
import { createWindUniforms, type WindUniforms } from './world/Wind';
import { Effects } from './effects/Effects';
import { Player } from './player/Player';
import { PLAYER, type PlayerEvents } from './player/PlayerController';
import { EnemyManager } from './entities/EnemyManager';
import { LootManager } from './entities/LootManager';
import { AudioManager } from './audio/AudioManager';
import { Pathfinder } from './navigation/Pathfinder';
import { PathMarkers } from './navigation/PathMarkers';
import { BOSS_ARENA, RUINS_CENTER } from './world/Layout';
import { Shrine } from './world/Shrine';
import type { UpgradeId } from './progression/Upgrades';
import type { ItemSlot } from './items/ItemTypes';
import { loadSave, writeSave, type SaveStorage } from './progression/SaveData';

const FIXED_DT = 1 / 60;
const MAX_FIXED_STEPS = 5;
const FRAME_SAMPLE_CAPACITY = 240;

/**
 * Top-level orchestrator. Owns every system, separates the render loop
 * (variable dt) from simulation (fixed 60 Hz physics/player steps) and pushes
 * throttled telemetry to the UI layer through GameCallbacks.
 */
export class Game {
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: GameCallbacks;
  private readonly scene = new THREE.Scene();
  private readonly assets = new AssetManager();
  private readonly field = new TerrainField();
  private readonly physics = new PhysicsWorld();
  private readonly pointScale = { value: 900 };
  private readonly wind: WindUniforms = createWindUniforms();

  private renderer!: Renderer;
  private cameraRig!: CameraRig;
  private input!: InputManager;
  private adapter!: PlayerInputAdapter;
  private environment!: Environment;
  private terrain!: Terrain;
  private water!: Water;
  private vegetation!: Vegetation;
  private ruins!: Ruins;
  private ambience!: Ambience;
  private effects!: Effects;
  private player!: Player;
  private enemies!: EnemyManager;
  private loot!: LootManager;
  private audio!: AudioManager;
  private pathfinder!: Pathfinder;
  private pathMarkers!: PathMarkers;
  private shrine!: Shrine;
  private shrineOpen = false;
  private shrineNear = false;
  private inventoryOpen = false;
  private lastPathVersion = -1;
  private saveDirty = false;
  private saveTimer = 0;
  private lastSaveOk = true;
  private totalKills = 0;
  private storage: SaveStorage | null = null;
  private systems: GameSystem[] = [];

  private readonly resizeAbort = new AbortController();
  private rafId = 0;
  private running = false;
  private ready = false;
  private lastTime = 0;
  private elapsed = 0;
  private accumulator = 0;
  private telemetryTimer = 0;

  private readonly frameMsSamples = new Float32Array(FRAME_SAMPLE_CAPACITY);
  private frameSamplesWritten = 0;
  private lastFrameMs = 16.7;
  private fps = 60;
  private fpsAvg = 60;
  private fpsMin = 60;
  private lastTelemetry: Telemetry | null = null;
  private summaryStats: WorldSummary['stats'] | null = null;
  /** Display refresh cadence measured at boot; adaptive thresholds scale with it. */
  private refreshIntervalMs = 16.7;
  /** When set via ?renderScale=0.8, dynamic resolution is disabled. */
  private forcedRenderScale: number | null = null;

  // Adaptive internal resolution (see updateAdaptiveQuality).
  private currentRenderScale = 1;
  private qualityCeiling = 1;
  private qualityWarmup = 3.0;
  private qualityTimer = 0;
  private qualityFrames = 0;
  private qualityFastWindows = 0;

  constructor(canvas: HTMLCanvasElement, callbacks: GameCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
  }

  async start(): Promise<void> {
    if (this.running) return;
    try {
      this.cameraRig = new CameraRig({
        aspect: this.currentAspect(),
        groundHeight: (x, z) => Math.max(this.field.heightAt(x, z), this.field.waterLevel),
      });
      this.renderer = new Renderer(this.canvas, this.scene, this.cameraRig.camera);
      this.input = new InputManager(this.canvas);
      this.audio = new AudioManager();

      await this.physics.init();

      // --- World -----------------------------------------------------------
      this.environment = new Environment(this.scene, this.renderer.renderer, this.assets);
      this.terrain = new Terrain(this.field, this.assets, this.physics);
      this.scene.add(this.terrain.mesh);
      this.effects = new Effects(this.scene, this.assets, this.pointScale);
      this.water = new Water(this.scene, this.assets, this.field, this.environment);
      this.vegetation = new Vegetation(
        this.scene,
        this.assets,
        this.field,
        this.physics,
        this.wind,
        this.cameraRig.camera,
      );
      this.ruins = new Ruins(this.scene, this.assets, this.field, this.physics, this.effects);
      this.shrine = new Shrine(this.scene, this.assets, this.field, this.physics);
      this.ambience = new Ambience(
        this.scene,
        this.assets,
        this.field,
        this.environment,
        this.pointScale,
      );

      // --- Navigation grid (A* over terrain + obstacles) -------------------
      const obstacles = [
        ...this.vegetation.treeSummary,
        ...this.vegetation.rockSummary.filter((r) => r.radius >= 0.28),
        ...this.ruins.summary.map((r) => ({
          x: r.x,
          z: r.z,
          radius: r.kind === 'pillar' ? 0.7 : 0.85,
        })),
        { x: RUINS_CENTER.x + 2.9, z: RUINS_CENTER.z + 2.0, radius: 1.35 },
        this.shrine.obstacle,
      ];
      this.pathfinder = new Pathfinder({ field: this.field, obstacles });
      this.pathMarkers = new PathMarkers(this.scene, this.assets, this.field);

      // --- Player ----------------------------------------------------------
      this.adapter = new PlayerInputAdapter(
        this.input,
        this.cameraRig,
        this.field,
        this.terrain.mesh,
        this.pathfinder,
        () => this.player.controller.position,
      );
      const events = this.createPlayerEvents();
      this.player = new Player(
        this.scene,
        this.assets,
        this.field,
        this.physics,
        this.adapter,
        this.wind,
        events,
        Math.PI / 4,
      );

      // --- Restore persistent progress (localStorage) ----------------------
      const storage = this.getStorage();
      const save = storage ? loadSave(storage) : null;
      if (save) {
        this.player.controller.applyProgress({
          embers: save.embers,
          upgrades: save.upgrades,
          equipment: save.equipment,
          inventory: save.inventory,
        });
        this.totalKills = save.totalKills;
        if (save.muted && !this.audio.isMuted) this.audio.toggleMute();
      }

      // --- Loot & enemies --------------------------------------------------
      this.loot = new LootManager({
        scene: this.scene,
        assets: this.assets,
        field: this.field,
        getPlayer: () => this.player.controller,
        onPickup: (kind, text, x, y, z) => {
          this.effects.spawnDamageText(x, y, z, text, kind === 'potion' ? 'heal' : 'enemy');
          this.audio.playPickup(kind);
        },
        onItemPickup: (item, x, y, z) => {
          const kind =
            item.rarity === 'rare'
              ? 'item-rare'
              : item.rarity === 'magic'
                ? 'item-magic'
                : 'item-common';
          this.effects.spawnDamageText(x, y, z, item.name, kind);
          this.audio.playPickup('item');
          this.emitCombat({
            kind: 'item-picked',
            text: item.name,
            rarity: item.rarity,
            x,
            z,
          });
          this.markSaveDirty();
        },
      });
      this.enemies = new EnemyManager({
        scene: this.scene,
        assets: this.assets,
        field: this.field,
        physics: this.physics,
        cameraRig: this.cameraRig,
        effects: this.effects,
        pathfinder: this.pathfinder,
        getPlayer: () => this.player.controller,
        onCombat: (event) => this.emitCombat(event),
        onPlayerHit: (crit) => this.audio.playHit(crit),
        onEnemySwing: () => this.audio.playEnemySwing(),
        onCast: () => this.audio.playCast(),
        onProjectileBurst: () => this.audio.playFireHit(),
        onEnemyDied: (x, _y, z, kind) => {
          if (kind === 'warden') this.loot.spawnBossLoot(x, z);
          else this.loot.spawnEnemyLoot(kind, x, z);
        },
      });

      this.systems = [
        this.environment,
        this.terrain,
        this.water,
        this.vegetation,
        this.ruins,
        this.shrine,
        this.ambience,
        this.effects,
        this.player,
        this.loot,
        this.enemies,
      ];

      this.cameraRig.snapTo(this.player.controller.position);
      this.environment.setShadowFocus(this.player.renderPosition);

      window.addEventListener('resize', this.handleResize, { signal: this.resizeAbort.signal });
      this.handleResize();

      const params = new URLSearchParams(window.location.search);
      const forcedScale = params.get('renderScale');
      if (forcedScale !== null) {
        const parsed = Number.parseFloat(forcedScale);
        if (Number.isFinite(parsed)) {
          this.forcedRenderScale = Math.min(1, Math.max(0.5, parsed));
          this.currentRenderScale = this.forcedRenderScale;
          this.renderer.setRenderScale(this.forcedRenderScale);
          this.updatePointScale();
        }
      }

      // Measure the display cadence while the loading screen is still up.
      this.refreshIntervalMs = await this.measureRefreshInterval();

      const summary = this.buildSummary();
      this.summaryStats = summary.stats;
      this.ready = true;
      this.callbacks.onReady(summary);

      this.running = true;
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(this.frame);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[AshenWood] Failed to start game:', error);
      this.callbacks.onError(message);
      this.dispose();
    }
  }

  private createPlayerEvents(): PlayerEvents {
    return {
      onAttackStrike: (origin, yaw) => {
        this.effects.spawnSlash(origin, yaw);
        this.cameraRig.addShake(0.16);
        this.audio.playSwing();
        this.enemies.resolvePlayerStrike(origin, yaw);
      },
      onDodgeStart: (origin) => {
        this.effects.spawnDust(origin.x, origin.y, origin.z, 9, 0.9);
        this.cameraRig.addShake(0.05);
        this.audio.playDodge();
      },
      onFootstep: (origin, inWater) => {
        this.audio.playStep(inWater);
        if (inWater) {
          this.effects.spawnSplash(origin.x, this.field.waterLevel + 0.03, origin.z, 7);
          this.water.triggerRipple(origin.x, origin.z, this.elapsed, 1);
        } else {
          this.effects.spawnDust(origin.x, origin.y, origin.z, 3, 0.4);
        }
      },
      onHeal: (amount) => {
        const p = this.player.controller.position;
        this.audio.playPotion();
        this.effects.spawnDamageText(p.x, p.y + 2.05, p.z, `+${amount}`, 'heal');
        this.emitCombat({ kind: 'player-heal', amount, x: p.x, z: p.z });
      },
      onPlayerDeath: () => {
        const p = this.player.controller.position;
        this.audio.playDeath();
        this.cameraRig.addShake(0.32);
        this.emitCombat({ kind: 'player-death', x: p.x, z: p.z });
      },
    };
  }

  /** Combat event fan-out: local audio reactions + UI notification. */
  private emitCombat(event: CombatEvent): void {
    if (event.kind === 'player-hit') {
      this.audio.playPlayerHit();
    } else if (event.kind === 'enemy-killed') {
      this.audio.playEnemyDeath();
      this.totalKills += 1;
      this.markSaveDirty();
    } else if (event.kind === 'boss-killed') {
      this.audio.playBossDeath();
      this.totalKills += 1;
      this.markSaveDirty();
    } else if (event.kind === 'player-respawn') {
      this.audio.playRespawn();
    }
    this.callbacks.onCombat?.(event);
  }

  /** Toggle procedural audio (M key or UI). */
  toggleAudioMute(): boolean {
    const muted = this.audio ? this.audio.toggleMute() : false;
    this.markSaveDirty();
    return muted;
  }

  // --- Inventory & save ------------------------------------------------------

  private getStorage(): SaveStorage | null {
    if (this.storage) return this.storage;
    try {
      this.storage = window.localStorage as SaveStorage;
      return this.storage;
    } catch {
      return null;
    }
  }

  private markSaveDirty(): void {
    this.saveDirty = true;
    this.saveTimer = 0;
  }

  private flushSave(): void {
    if (!this.player) {
      this.saveDirty = false;
      return;
    }
    const storage = this.getStorage();
    if (!storage) {
      this.saveDirty = false;
      this.lastSaveOk = false;
      return;
    }
    const c = this.player.controller;
    const ok = writeSave(storage, {
      version: 1,
      embers: c.embers,
      upgrades: { ...c.upgradeLevels },
      equipment: { weapon: c.equipment.weapon, armor: c.equipment.armor, charm: c.equipment.charm },
      inventory: c.inventory.map((item) => ({
        ...item,
        affixes: item.affixes.map((affix) => ({ ...affix })),
      })),
      muted: this.audio.isMuted,
      totalKills: this.totalKills,
    });
    this.lastSaveOk = ok;
    this.saveDirty = false;
  }

  private setInventoryOpen(open: boolean): void {
    if (this.inventoryOpen === open) return;
    this.inventoryOpen = open;
    if (open) {
      this.player.controller.cancelPath();
      this.accumulator = 0;
    }
  }

  /** Close the inventory panel (I / Escape / UI button). */
  closeInventory(): void {
    this.setInventoryOpen(false);
  }

  /** Equip an item from the pack (UI button). */
  equipItem(index: number): boolean {
    if (!this.player || this.shrineOpen) return false;
    const ok = this.player.controller.equipItem(index);
    if (ok) {
      this.audio.playPickup('item');
      this.markSaveDirty();
    } else {
      this.audio.playDenied();
    }
    return ok;
  }

  /** Move an equipped item back into the pack. */
  unequipItem(slot: ItemSlot): boolean {
    if (!this.player || this.shrineOpen) return false;
    const ok = this.player.controller.unequipItem(slot);
    if (ok) {
      this.audio.playPickup('item');
      this.markSaveDirty();
    } else {
      this.audio.playDenied();
    }
    return ok;
  }

  /** Salvage a pack item into embers; returns the embers gained. */
  salvageItem(index: number): number | null {
    if (!this.player || this.shrineOpen) return null;
    const value = this.player.controller.salvageItem(index);
    if (value !== null) {
      this.audio.playPickup('ember');
      this.markSaveDirty();
    } else {
      this.audio.playDenied();
    }
    return value;
  }

  private setShrineOpen(open: boolean): void {
    if (this.shrineOpen === open) return;
    this.shrineOpen = open;
    if (open) {
      this.player.controller.cancelPath();
      this.accumulator = 0;
    }
  }

  /** Close the shrine upgrade panel (E / Escape / UI button). */
  closeShrine(): void {
    this.setShrineOpen(false);
  }

  /** Purchase an upgrade at the shrine (UI button); returns whether it succeeded. */
  purchaseUpgrade(id: UpgradeId): boolean {
    if (!this.player) return false;
    const result = this.player.controller.purchaseUpgrade(id);
    if (result.ok) {
      this.audio.playUpgrade();
      this.markSaveDirty();
      this.effects.spawnDamageText(
        this.shrine.x,
        this.field.heightAt(this.shrine.x, this.shrine.z) + 3.5,
        this.shrine.z,
        '祝祷生效',
        'heal',
      );
    } else {
      this.audio.playDenied();
    }
    return result.ok;
  }

  /** Bring the player back at the camp spawn (R key or death overlay button). */
  respawnPlayer(): void {
    if (!this.player || !this.enemies) return;
    const c = this.player.controller;
    if (c.state !== 'dead') return;
    this.setShrineOpen(false);
    c.respawn(this.field.spawnX, this.field.spawnHeight, this.field.spawnZ, Math.PI / 4);
    this.cameraRig.snapTo(c.position);
    this.enemies.onPlayerRespawn();
    this.emitCombat({ kind: 'player-respawn', x: c.position.x, z: c.position.z });
  }

  /** Median rAF interval over ~24 frames; reflects monitor refresh + vsync. */
  private measureRefreshInterval(): Promise<number> {
    return new Promise((resolve) => {
      const samples: number[] = [];
      let last = performance.now();
      const tick = (now: number): void => {
        const delta = now - last;
        last = now;
        if (delta > 0 && delta < 200) samples.push(delta);
        if (samples.length >= 24) {
          samples.sort((a, b) => a - b);
          resolve(Math.min(40, Math.max(6, samples[Math.floor(samples.length * 0.5)])));
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    });
  }

  private currentAspect(): number {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    return h > 0 ? w / h : 16 / 9;
  }

  private readonly handleResize = (): void => {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height);
    this.cameraRig.setAspect(width / height);
    this.updatePointScale();
  };

  private updatePointScale(): void {
    const fovRad = (this.cameraRig.camera.fov * Math.PI) / 180;
    this.pointScale.value = this.renderer.domElement.height / (2 * Math.tan(fovRad / 2));
  }

  /**
   * Dynamic resolution controller: drops the internal render scale when the
   * average frame budget is exceeded (keeps the scene interactive on weak
   * GPUs) and cautiously recovers when there is headroom. A ceiling prevents
   * oscillating between two scales that already proved too slow.
   */
  private updateAdaptiveQuality(dt: number): void {
    if (this.forcedRenderScale !== null) return;
    if (this.qualityWarmup > 0) {
      this.qualityWarmup -= dt;
      return;
    }
    this.qualityTimer += dt;
    this.qualityFrames += 1;
    if (this.qualityTimer < 1.25) return;
    const avgMs = (this.qualityTimer / this.qualityFrames) * 1000;
    this.qualityTimer = 0;
    this.qualityFrames = 0;
    // Thresholds are relative to the display cadence so a 30 Hz panel does not
    // trigger endless downscaling, while a 60 Hz+ panel still targets ~60 fps.
    const slowLimit = Math.max(21.5, this.refreshIntervalMs * 1.3);
    const fastLimit = Math.max(17.0, this.refreshIntervalMs * 1.1);
    let next = this.currentRenderScale;
    if (avgMs > slowLimit) {
      this.qualityFastWindows = 0;
      this.qualityCeiling = Math.max(0.55, this.currentRenderScale - 0.05);
      next = Math.max(0.55, this.currentRenderScale - 0.12);
    } else if (avgMs < fastLimit) {
      this.qualityFastWindows += 1;
      if (this.qualityFastWindows >= 3 && this.currentRenderScale < this.qualityCeiling) {
        next = Math.min(this.qualityCeiling, this.currentRenderScale + 0.06);
        this.qualityFastWindows = 0;
      }
    } else {
      this.qualityFastWindows = 0;
    }
    if (Math.abs(next - this.currentRenderScale) > 1e-4) {
      this.currentRenderScale = Math.round(next * 100) / 100;
      this.renderer.setRenderScale(this.currentRenderScale);
      this.updatePointScale();
    }
  }

  private readonly frame = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.frame);

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0), 0.1);
    this.elapsed += dt;

    const controller = this.player.controller;

    // --- Modal interactions (E shrine, I inventory, Escape closes) ---------
    if (this.input.consumeCancel()) {
      if (this.inventoryOpen) this.setInventoryOpen(false);
      else if (this.shrineOpen) this.setShrineOpen(false);
    }
    if (this.input.consumeInventory()) {
      if (this.inventoryOpen) this.setInventoryOpen(false);
      else if (!this.shrineOpen && controller.state !== 'dead') this.setInventoryOpen(true);
    }
    if (this.input.consumeInteract()) {
      if (this.shrineOpen) this.setShrineOpen(false);
      else if (!this.inventoryOpen && this.shrineNear && controller.state !== 'dead') {
        this.setShrineOpen(true);
      }
    }
    const paused = this.shrineOpen || this.inventoryOpen;

    // --- Frame-level camera & pointer input --------------------------------
    if (!paused) {
      const wheel = this.input.consumeWheelDelta();
      if (wheel !== 0) this.cameraRig.zoomBy(wheel);
      const rotateAxis = this.input.getRotateAxis();
      const dragDelta = this.input.consumeMiddleDrag();
      const rotate = rotateAxis * 1.6 * dt + dragDelta * -0.006;
      if (rotate !== 0) this.cameraRig.rotateBy(rotate);
      this.adapter.beginFrame();
      if (controller.state === 'dead' && this.input.isDown('KeyR')) {
        this.respawnPlayer();
      }
    } else {
      this.input.consumeWheelDelta();
      this.input.consumeMiddleDrag();
    }

    // --- Fixed-step simulation (paused while the shrine panel is open) -----
    let steps = 0;
    if (!paused) {
      this.accumulator += dt;
      while (this.accumulator >= FIXED_DT && steps < MAX_FIXED_STEPS) {
        this.player.fixedUpdate(FIXED_DT);
        this.enemies.fixedUpdate(FIXED_DT);
        this.physics.step(FIXED_DT);
        this.accumulator -= FIXED_DT;
        steps += 1;
      }
      if (steps === MAX_FIXED_STEPS) this.accumulator = 0;
    }
    const alpha = paused ? 1 : this.accumulator / FIXED_DT;

    // --- Variable-step presentation ----------------------------------------
    this.player.updateVisual(paused ? 0 : dt, this.elapsed, alpha);
    const rp = this.player.renderPosition;
    this.cameraRig.update(dt, rp);
    this.enemies.updateVisual(paused ? 0 : dt, this.elapsed, alpha);
    if (!paused) {
      this.loot.update(dt, this.elapsed);
    }
    this.shrine.update(dt, this.elapsed);
    this.shrineNear =
      controller.state !== 'dead' &&
      Math.hypot(controller.position.x - this.shrine.x, controller.position.z - this.shrine.z) <
        2.9;
    this.audio.update(dt, this.field.riverDistance(rp.x, rp.z));
    if (controller.pathVersion !== this.lastPathVersion) {
      this.lastPathVersion = controller.pathVersion;
      const remaining = controller.getRemainingPath();
      if (remaining.length > 0 && controller.state !== 'dead') {
        this.pathMarkers.setPath(remaining, rp.x, rp.z);
      } else {
        this.pathMarkers.clear();
      }
    }
    this.pathMarkers.update(this.elapsed);
    this.environment.setShadowFocus(rp);
    this.environment.update(dt, this.elapsed);
    this.water.update(dt, this.elapsed);
    this.vegetation.setFocus(rp.x, rp.z);
    this.vegetation.update(dt, this.elapsed);
    this.ruins.update(paused ? 0 : dt, this.elapsed);
    this.ambience.update(dt, this.elapsed);
    if (!paused) this.effects.update(dt, this.elapsed);

    this.renderer.render();

    // --- Telemetry & adaptive quality --------------------------------------
    this.recordFrame(rawDt);
    this.updateAdaptiveQuality(dt);
    if (this.saveDirty) {
      this.saveTimer += dt;
      if (this.saveTimer >= 0.3) this.flushSave();
    }
    this.telemetryTimer -= dt;
    if (this.telemetryTimer <= 0) {
      this.telemetryTimer = 0.1;
      this.emitTelemetry();
    }
  };

  private recordFrame(rawDt: number): void {
    const ms = rawDt * 1000;
    if (!(ms > 0 && ms < 2000)) return;
    this.lastFrameMs = ms;
    this.frameMsSamples[this.frameSamplesWritten % FRAME_SAMPLE_CAPACITY] = ms;
    this.frameSamplesWritten += 1;
    this.fps = 1000 / ms;
    const count = Math.min(this.frameSamplesWritten, FRAME_SAMPLE_CAPACITY);
    let sum = 0;
    let worst = 0;
    for (let i = 0; i < count; i += 1) {
      const sample =
        this.frameMsSamples[
          (this.frameSamplesWritten - 1 - i + FRAME_SAMPLE_CAPACITY) % FRAME_SAMPLE_CAPACITY
        ];
      sum += sample;
      if (sample > worst) worst = sample;
    }
    this.fpsAvg = 1000 / (sum / count);
    this.fpsMin = 1000 / worst;
  }

  private emitTelemetry(): void {
    const c = this.player.controller;
    const telemetry: Telemetry = {
      health: c.health,
      maxHealth: c.maxHealth,
      stamina: c.stamina,
      maxStamina: PLAYER.maxStamina,
      attackReady: c.attackReady,
      dodgeReady: c.dodgeReady,
      potions: c.potions,
      maxPotions: c.maxPotions,
      kills: this.enemies.kills,
      enemies: this.enemies.telemetryEnemies(),
      fps: this.fps,
      fpsAvg: this.fpsAvg,
      fpsMin: this.fpsMin,
      frameMs: this.lastFrameMs,
      drawCalls: this.renderer.drawCalls,
      triangles: this.renderer.triangles,
      x: c.position.x,
      y: c.position.y,
      z: c.position.z,
      yaw: c.yaw,
      camYaw: this.cameraRig.currentYaw,
      camDistance: this.cameraRig.currentDistance,
      wading: c.wading,
      state: c.state,
      moveTarget: c.moveTarget ? { x: c.moveTarget.x, z: c.moveTarget.z } : null,
      path: c.getRemainingPath(),
      embers: c.embers,
      loot: this.loot.telemetryLoot(),
      audioMuted: this.audio.isMuted,
      shrineNear: this.shrineNear,
      shrineOpen: this.shrineOpen,
      upgrades: { ...c.upgradeLevels },
      equipment: { weapon: c.equipment.weapon, armor: c.equipment.armor, charm: c.equipment.charm },
      inventory: c.inventory.slice(),
      inventoryOpen: this.inventoryOpen,
      boss: this.enemies.bossTelemetry(),
    };
    this.lastTelemetry = telemetry;
    this.callbacks.onTelemetry(telemetry);
  }

  private buildSummary(): WorldSummary {
    const field = this.field;
    return {
      halfSize: field.halfSize,
      resolution: field.resolution,
      heights: field.heights,
      waterLevel: field.waterLevel,
      spawn: { x: field.spawnX, z: field.spawnZ },
      trees: this.vegetation.treeSummary,
      rocks: this.vegetation.rockSummary,
      ruins: this.ruins.summary,
      shrine: { x: this.shrine.x, z: this.shrine.z },
      bossArena: { x: BOSS_ARENA.x, z: BOSS_ARENA.z, radius: BOSS_ARENA.radius },
      stats: { ...this.vegetation.stats },
    };
  }

  /** Read-only diagnostics hook for automated browser verification. */
  createDebugProbe(): DebugProbe {
    return {
      getSnapshot: () => this.getDebugSnapshot(),
      worldToScreen: (x, y, z) => this.worldToScreen(x, y, z),
    };
  }

  private worldToScreen(x: number, y: number, z: number): { x: number; y: number } | null {
    if (!this.cameraRig) return null;
    const v = new THREE.Vector3(x, y, z).project(this.cameraRig.camera);
    if (v.z > 1 || v.z < -1) return null;
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height,
    };
  }

  private getDebugSnapshot(): DebugSnapshot {
    let meshes = 0;
    let instancedMeshes = 0;
    this.scene.traverse((object) => {
      if ((object as THREE.InstancedMesh).isInstancedMesh) instancedMeshes += 1;
      else if ((object as THREE.Mesh).isMesh) meshes += 1;
    });
    const gl = this.renderer.renderer.getContext();
    const samples: number[] = [];
    const count = Math.min(this.frameSamplesWritten, FRAME_SAMPLE_CAPACITY);
    for (let i = 0; i < count; i += 1) {
      const idx =
        (this.frameSamplesWritten - count + i + FRAME_SAMPLE_CAPACITY * 2) % FRAME_SAMPLE_CAPACITY;
      samples.push(Number(this.frameMsSamples[idx].toFixed(2)));
    }
    const c = this.player?.controller;
    return {
      ready: this.ready,
      telemetry: this.lastTelemetry,
      stats: this.summaryStats,
      camera: this.cameraRig
        ? {
            x: this.cameraRig.camera.position.x,
            y: this.cameraRig.camera.position.y,
            z: this.cameraRig.camera.position.z,
            yaw: this.cameraRig.currentYaw,
            distance: this.cameraRig.currentDistance,
          }
        : { x: 0, y: 0, z: 0, yaw: 0, distance: 0 },
      renderer: {
        gpu: this.renderer ? this.renderer.gpuDescription : '',
        webglVersion: gl.getParameter(gl.VERSION) as string,
        pixelRatio: this.renderer ? this.renderer.currentPixelRatio : 1,
        renderScale: this.renderer ? this.renderer.currentRenderScale : 1,
        width: this.canvas.width,
        height: this.canvas.height,
      },
      vitals: c
        ? {
            health: c.health,
            stamina: c.stamina,
            attackReady: c.attackReady,
            dodgeReady: c.dodgeReady,
            potions: c.potions,
            embers: c.embers,
          }
        : { health: 0, stamina: 0, attackReady: 0, dodgeReady: 0, potions: 0, embers: 0 },
      enemies: this.enemies ? this.enemies.debugInfo() : [],
      kills: this.enemies ? this.enemies.kills : 0,
      combat: this.enemies
        ? {
            hitsDealt: this.enemies.hitsDealt,
            hitsTaken: this.enemies.hitsTaken,
            dodges: this.enemies.dodges,
          }
        : { hitsDealt: 0, hitsTaken: 0, dodges: 0 },
      path: c ? c.getRemainingPath() : [],
      telegraphs: this.effects ? this.effects.telegraphCount : 0,
      loot: this.loot ? this.loot.debugLoot() : [],
      audio: {
        state: this.audio ? this.audio.state : 'none',
        muted: this.audio ? this.audio.isMuted : false,
      },
      shrine: {
        x: this.shrine ? this.shrine.x : 0,
        z: this.shrine ? this.shrine.z : 0,
        near: this.shrineNear,
        open: this.shrineOpen,
      },
      upgrades: c ? { ...c.upgradeLevels } : { edge: 0, vigor: 0, swiftness: 0, alchemy: 0 },
      projectiles: this.enemies ? this.enemies.activeProjectileCount() : 0,
      equipment: c
        ? { weapon: c.equipment.weapon, armor: c.equipment.armor, charm: c.equipment.charm }
        : {},
      inventory: c ? c.inventory.slice() : [],
      inventoryOpen: this.inventoryOpen,
      boss: this.enemies ? this.enemies.bossTelemetry() : null,
      modifiers: c
        ? c.getModifierSummary()
        : {
            damageMultiplier: 1,
            critChance: 0.2,
            critMultiplier: 1.7,
            maxHealth: 100,
            damageReduction: 0,
            potionHeal: 45,
            dodgeCooldown: 0.85,
            maxPotions: 3,
          },
      saved: this.lastSaveOk && !this.saveDirty,
      frameSamples: samples,
      pendingMoveTarget: c?.moveTarget ? { x: c.moveTarget.x, z: c.moveTarget.z } : null,
      objects: {
        sceneChildren: this.scene.children.length,
        meshes,
        instancedMeshes,
      },
      player: c
        ? { x: c.position.x, y: c.position.y, z: c.position.z, state: c.state }
        : { x: 0, y: 0, z: 0, state: 'idle' },
      assets: this.assets.size,
    };
  }

  dispose(): void {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.resizeAbort.abort();
    if (this.saveDirty) this.flushSave();
    this.input?.dispose();
    for (let i = this.systems.length - 1; i >= 0; i -= 1) {
      this.systems[i].dispose();
    }
    this.systems = [];
    this.pathMarkers?.dispose();
    this.audio?.dispose();
    this.physics.dispose();
    this.assets.disposeAll();
    this.renderer?.dispose();
    this.ready = false;
  }
}
