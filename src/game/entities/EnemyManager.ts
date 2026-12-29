import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { CombatEvent, EnemyDebugInfo } from '../core/GameTypes';
import { TAU } from '../core/MathUtils';
import { mulberry32 } from '../core/Noise';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { TerrainField } from '../world/TerrainField';
import type { CameraRig } from '../camera/CameraRig';
import type { Effects } from '../effects/Effects';
import { PLAYABLE_RADIUS, RUINS_CENTER } from '../world/Layout';
import { ENEMY_STATS, isInMeleeArc, rollDamage, type EnemyKind } from './EnemyConfig';
import { buildEnemyGeometries, type EnemyGeometrySet } from './EnemyGeometry';
import { Enemy, type CombatPlayer, type DamageResult, type EnemyDeps } from './Enemy';

export interface EnemyManagerOptions {
  scene: THREE.Scene;
  assets: AssetManager;
  field: TerrainField;
  physics: PhysicsWorld;
  cameraRig: CameraRig;
  effects: Effects;
  getPlayer: () => CombatPlayer;
  onCombat: (event: CombatEvent) => void;
  /** Fired when the player's sword connects (for SFX). */
  onPlayerHit?: (crit: boolean) => void;
  /** Fired on every enemy strike attempt (for SFX). */
  onEnemySwing?: () => void;
  /** Fired on enemy death with the drop location (for loot). */
  onEnemyDied?: (x: number, y: number, z: number, kind: EnemyKind) => void;
}

const SPAWN_COUNT = 8;
const PLAYER_ATTACK_RANGE = 3.05;
const PLAYER_ATTACK_HALF_ANGLE = (68 * Math.PI) / 180;
const PLAYER_DAMAGE = { base: 34, variance: 0.14, critChance: 0.2, critMultiplier: 1.7 };

/**
 * Spawns and updates every hostile creature, resolves the player's melee
 * strikes against them and owns the kill / combat counters.
 */
export class EnemyManager {
  readonly name = 'enemies';
  readonly enemies: Enemy[] = [];
  kills = 0;
  hitsDealt = 0;
  hitsTaken = 0;
  dodges = 0;

  private readonly effects: Effects;
  private readonly cameraRig: CameraRig;
  private readonly onCombat: (event: CombatEvent) => void;
  private readonly getPlayer: () => CombatPlayer;
  private readonly onPlayerHit?: (crit: boolean) => void;
  private readonly onEnemySwing?: () => void;
  private readonly onEnemyDied?: (x: number, y: number, z: number, kind: EnemyKind) => void;
  private readonly geometries: Record<EnemyKind, EnemyGeometrySet>;
  private readonly barGeometries: { bg: THREE.BufferGeometry; fill: THREE.BufferGeometry };
  private readonly barMaterials: { bg: THREE.Material; fill: THREE.Material };
  private readonly rng = mulberry32(2718281);
  private separation = new Float32Array(SPAWN_COUNT * 2);

  constructor(options: EnemyManagerOptions) {
    const { scene, assets, field, physics, cameraRig, effects } = options;
    this.effects = effects;
    this.cameraRig = cameraRig;
    this.onCombat = options.onCombat;
    this.getPlayer = options.getPlayer;
    this.onPlayerHit = options.onPlayerHit;
    this.onEnemySwing = options.onEnemySwing;
    this.onEnemyDied = options.onEnemyDied;

    this.geometries = {
      wraith: this.trackSet(assets, buildEnemyGeometries('wraith')),
      brute: this.trackSet(assets, buildEnemyGeometries('brute')),
    };
    this.barGeometries = {
      bg: assets.geometry(() => new THREE.PlaneGeometry(1.08, 0.095)),
      fill: assets.geometry(() => {
        const g = new THREE.PlaneGeometry(1.0, 0.06);
        g.translate(0.5, 0, 0.001);
        return g;
      }),
    };
    this.barMaterials = {
      bg: assets.material(
        new THREE.MeshBasicMaterial({
          name: 'EnemyBarBg',
          color: 0x0b0a08,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
          fog: false,
        }),
      ),
      fill: assets.material(
        new THREE.MeshBasicMaterial({
          name: 'EnemyBarFill',
          color: 0xd24a32,
          depthWrite: false,
          fog: false,
        }),
      ),
    };

    const spawnPoints = this.generateSpawnPoints(field);
    this.separation = new Float32Array(Math.max(1, spawnPoints.length) * 2);
    const deps: EnemyDeps = {
      scene,
      cameraRig,
      getPlayer: options.getPlayer,
      effects,
      geometries: this.geometries.wraith,
      barGeometries: this.barGeometries,
      barMaterials: this.barMaterials,
      onDied: (enemy) => this.handleEnemyDied(enemy),
      onStrike: (enemy, result, amount) => this.handleEnemyStrike(enemy, result, amount),
    };

    spawnPoints.forEach((pt, i) => {
      // Nearest is a wraith (quick first kill); the second nearest is a brute
      // so players (and the acceptance test) meet a heavy hitter early.
      const kind: EnemyKind = i === 1 || i === 4 ? 'brute' : 'wraith';
      const stats = ENEMY_STATS[kind];
      const feetY = field.heightAt(pt.x, pt.z) + 0.12;
      const body = physics.createCharacter(pt.x, feetY, pt.z, stats.radius, stats.halfHeight);
      const enemy = new Enemy({
        index: i,
        kind,
        stats,
        body,
        spawnX: pt.x,
        spawnZ: pt.z,
        spawnY: feetY,
        homeYaw: Math.atan2(field.spawnX - pt.x, field.spawnZ - pt.z),
        deps: { ...deps, geometries: this.geometries[kind] },
      });
      this.enemies.push(enemy);
    });
  }

  private trackSet(assets: AssetManager, set: EnemyGeometrySet): EnemyGeometrySet {
    return {
      body: assets.track(set.body),
      arm: assets.track(set.arm),
      ember: assets.track(set.ember),
    };
  }

  /**
   * Deterministic spawn ring around the ruins, validated against the terrain.
   * Keeps the western spawn woods (where the player starts) safe for 13.5 m+.
   */
  private generateSpawnPoints(field: TerrainField): { x: number; z: number }[] {
    const rng = mulberry32(424242);
    const pts: { x: number; z: number }[] = [];
    let attempts = 0;
    while (pts.length < SPAWN_COUNT && attempts < 8000) {
      attempts += 1;
      const angle = rng() * TAU;
      const radius = 13 + rng() * 19;
      const x = RUINS_CENTER.x + Math.cos(angle) * radius;
      const z = RUINS_CENTER.z + Math.sin(angle) * radius;
      const dSpawn = Math.hypot(x - field.spawnX, z - field.spawnZ);
      if (dSpawn < 13.5 || dSpawn > 33) continue;
      if (x < -4) continue;
      if (Math.hypot(x - RUINS_CENTER.x, z - RUINS_CENTER.z) < 8.5) continue;
      const h = field.heightAt(x, z);
      if (h < 0.7 || h > 11) continue;
      if (field.slopeAt(x, z) < 0.84) continue;
      if (field.riverDistance(x, z) < 9.5) continue;
      if (Math.hypot(x, z) > PLAYABLE_RADIUS - 5) continue;
      if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < 5.5)) continue;
      pts.push({ x, z });
    }
    pts.sort(
      (a, b) =>
        Math.hypot(a.x - field.spawnX, a.z - field.spawnZ) -
        Math.hypot(b.x - field.spawnX, b.z - field.spawnZ),
    );
    return pts;
  }

  /** Resolve the player's sword swing against every live enemy in the arc. */
  resolvePlayerStrike(origin: { x: number; z: number }, yaw: number): number {
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    let hits = 0;
    for (const enemy of this.enemies) {
      if (!enemy.alive || enemy.aiState === 'dying' || enemy.aiState === 'dead') continue;
      if (
        !isInMeleeArc(
          origin.x,
          origin.z,
          dirX,
          dirZ,
          enemy.position.x,
          enemy.position.z,
          PLAYER_ATTACK_RANGE,
          PLAYER_ATTACK_HALF_ANGLE,
          enemy.radius,
        )
      ) {
        continue;
      }
      const roll = rollDamage(
        this.rng,
        PLAYER_DAMAGE.base,
        PLAYER_DAMAGE.variance,
        PLAYER_DAMAGE.critChance,
        PLAYER_DAMAGE.critMultiplier,
      );
      enemy.takeDamage(roll.amount, origin.x, origin.z);
      this.hitsDealt += 1;
      hits += 1;
      this.onPlayerHit?.(roll.crit);
      const hx = enemy.position.x;
      const hy = enemy.position.y + 1.65 * enemy.stats.scale;
      const hz = enemy.position.z;
      this.effects.spawnHitSpark(hx, hy - 0.35, hz);
      this.effects.spawnDamageText(hx, hy, hz, String(roll.amount), roll.crit ? 'crit' : 'enemy');
    }
    return hits;
  }

  private handleEnemyDied(enemy: Enemy): void {
    this.kills += 1;
    this.onEnemyDied?.(
      enemy.position.x,
      enemy.position.y,
      enemy.position.z,
      enemy.kind,
    );
    this.effects.spawnDeathBurst(
      enemy.position.x,
      enemy.position.y + 1.2 * enemy.stats.scale,
      enemy.position.z,
    );
    this.cameraRig.addShake(0.12);
    this.onCombat({
      kind: 'enemy-killed',
      x: enemy.position.x,
      z: enemy.position.z,
    });
  }

  private handleEnemyStrike(enemy: Enemy, result: DamageResult, amount: number): void {
    void enemy;
    this.onEnemySwing?.();
    const p = this.getPlayer().position;
    if (result === 'hit') {
      this.hitsTaken += 1;
      this.effects.spawnHitSpark(p.x, p.y + 1.1, p.z);
      this.effects.spawnDamageText(p.x, p.y + 2.05, p.z, String(amount), 'player');
      this.cameraRig.addShake(0.22);
      this.onCombat({ kind: 'player-hit', amount, x: p.x, z: p.z });
    } else if (result === 'dodged') {
      this.dodges += 1;
      this.effects.spawnDamageText(p.x, p.y + 2.05, p.z, '闪避', 'dodge');
      this.onCombat({ kind: 'player-dodged', x: p.x, z: p.z });
    }
  }

  fixedUpdate(dt: number): void {
    const n = this.enemies.length;
    for (let i = 0; i < n; i += 1) {
      const a = this.enemies[i];
      let sx = 0;
      let sz = 0;
      if (a.alive && a.aiState !== 'dying' && a.aiState !== 'dead') {
        for (let j = 0; j < n; j += 1) {
          if (i === j) continue;
          const b = this.enemies[j];
          if (!b.alive || b.aiState === 'dying' || b.aiState === 'dead') continue;
          const dx = a.position.x - b.position.x;
          const dz = a.position.z - b.position.z;
          const minDist = (a.radius + b.radius) * 1.9;
          const dist = Math.hypot(dx, dz);
          if (dist < minDist && dist > 1e-4) {
            const push = ((minDist - dist) / minDist) * 2.4;
            sx += (dx / dist) * push;
            sz += (dz / dist) * push;
          }
        }
      }
      this.separation[i * 2] = sx;
      this.separation[i * 2 + 1] = sz;
    }
    for (let i = 0; i < n; i += 1) {
      this.enemies[i].fixedUpdate(dt, this.separation[i * 2], this.separation[i * 2 + 1]);
    }
  }

  updateVisual(dt: number, elapsed: number, alpha: number): void {
    for (const enemy of this.enemies) enemy.updateVisual(dt, elapsed, alpha);
  }

  /** Enemies lose aggro and walk home when the player respawns. */
  onPlayerRespawn(): void {
    for (const enemy of this.enemies) enemy.clearAggro();
  }

  telemetryEnemies(): { x: number; z: number; aggro: boolean }[] {
    const result: { x: number; z: number; aggro: boolean }[] = [];
    for (const enemy of this.enemies) {
      if (enemy.alive)
        result.push({ x: enemy.position.x, z: enemy.position.z, aggro: enemy.aggro });
    }
    return result;
  }

  aliveCount(): number {
    let count = 0;
    for (const enemy of this.enemies) if (enemy.alive) count += 1;
    return count;
  }

  debugInfo(): EnemyDebugInfo[] {
    return this.enemies.map((e) => ({
      kind: e.kind,
      x: e.position.x,
      y: e.position.y,
      z: e.position.z,
      hp: e.hp,
      maxHp: e.maxHp,
      state: e.aiState,
      alive: e.alive,
      aggro: e.aggro,
    }));
  }

  dispose(): void {
    for (const enemy of this.enemies) enemy.dispose();
    this.enemies.length = 0;
  }
}
