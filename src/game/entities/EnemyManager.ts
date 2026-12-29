import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { BossTelemetry, CombatEvent, EnemyDebugInfo } from '../core/GameTypes';
import { TAU } from '../core/MathUtils';
import { mulberry32 } from '../core/Noise';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { TerrainField } from '../world/TerrainField';
import type { CameraRig } from '../camera/CameraRig';
import type { Effects } from '../effects/Effects';
import { BOSS_ARENA, PLAYABLE_RADIUS, RUINS_CENTER } from '../world/Layout';
import type { Pathfinder } from '../navigation/Pathfinder';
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
  pathfinder: Pathfinder;
  getPlayer: () => CombatPlayer;
  onCombat: (event: CombatEvent) => void;
  /** Fired when the player's sword connects (for SFX). */
  onPlayerHit?: (crit: boolean) => void;
  /** Fired on every enemy strike attempt (for SFX). */
  onEnemySwing?: () => void;
  /** Fired when a ranged caster releases a projectile (for SFX). */
  onCast?: () => void;
  /** Fired when a projectile bursts (for SFX). */
  onProjectileBurst?: () => void;
  /** Fired on enemy death with the drop location (for loot). */
  onEnemyDied?: (x: number, y: number, z: number, kind: EnemyKind) => void;
}

const SPAWN_COUNT = 10;
const KIND_ORDER: EnemyKind[] = [
  'wraith',
  'brute',
  'wraith',
  'wraith',
  'acolyte',
  'brute',
  'wraith',
  'acolyte',
  'wraith',
  'wraith',
];
const PROJECTILE_POOL = 12;
const PLAYER_ATTACK_RANGE = 3.05;
const PLAYER_ATTACK_HALF_ANGLE = (68 * Math.PI) / 180;
const PLAYER_DAMAGE = { base: 34, variance: 0.14, critChance: 0.2, critMultiplier: 1.7 };

interface Projectile {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  damage: number;
  originX: number;
  originZ: number;
  trailTimer: number;
  mesh: THREE.Mesh | null;
}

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
  private readonly onCast?: () => void;
  private readonly onProjectileBurst?: () => void;
  private readonly onEnemyDied?: (x: number, y: number, z: number, kind: EnemyKind) => void;
  private readonly field: TerrainField;
  private readonly pathfinder: Pathfinder;
  private readonly geometries: Record<EnemyKind, EnemyGeometrySet>;
  private readonly projectileMeshes: THREE.Mesh[] = [];
  private readonly projectiles: Projectile[] = [];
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
    this.onCast = options.onCast;
    this.onProjectileBurst = options.onProjectileBurst;
    this.onEnemyDied = options.onEnemyDied;
    this.field = field;
    this.pathfinder = options.pathfinder;

    this.geometries = {
      wraith: this.trackSet(assets, buildEnemyGeometries('wraith')),
      brute: this.trackSet(assets, buildEnemyGeometries('brute')),
      acolyte: this.trackSet(assets, buildEnemyGeometries('acolyte')),
      warden: this.trackSet(assets, buildEnemyGeometries('warden')),
    };

    // Pooled glowing orbs for ranged casts.
    const projectileGeometry = assets.geometry(() => new THREE.SphereGeometry(0.15, 8, 6));
    const projectileMaterial = assets.material(
      new THREE.MeshBasicMaterial({
        name: 'EnemyProjectile',
        color: new THREE.Color(3.2, 1.0, 0.3),
        fog: false,
      }),
    );
    for (let i = 0; i < PROJECTILE_POOL; i += 1) {
      const mesh = new THREE.Mesh(projectileGeometry, projectileMaterial);
      mesh.visible = false;
      scene.add(mesh);
      this.projectileMeshes.push(mesh);
      this.projectiles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        damage: 0,
        originX: 0,
        originZ: 0,
        trailTimer: 0,
        mesh: null,
      });
    }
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
    this.separation = new Float32Array(Math.max(1, spawnPoints.length + 1) * 2);
    const deps: EnemyDeps = {
      scene,
      cameraRig,
      pathfinder: options.pathfinder,
      getPlayer: options.getPlayer,
      effects,
      geometries: this.geometries.wraith,
      barGeometries: this.barGeometries,
      barMaterials: this.barMaterials,
      onDied: (enemy) => this.handleEnemyDied(enemy),
      onStrike: (enemy, result, amount) => this.handleEnemyStrike(enemy, result, amount),
      onCast: (enemy) => {
        this.onCast?.();
        if (enemy.stats.volley) {
          const count = Math.max(1, enemy.stats.volleyCount);
          for (let i = 0; i < count; i += 1) {
            const t = count > 1 ? i / (count - 1) : 0.5;
            const offset = (t * 2 - 1) * enemy.stats.volleySpreadRad;
            this.launchProjectileAt(
              enemy,
              offset,
              enemy.stats.volleyDamage,
              enemy.stats.volleySpeed,
              enemy.stats.volleyRange + 2,
            );
          }
        } else {
          this.launchProjectileAt(
            enemy,
            0,
            enemy.stats.damage,
            enemy.stats.projectileSpeed,
            enemy.stats.attackHitRange + 1.5,
          );
        }
      },
    };

    spawnPoints.forEach((pt, i) => {
      // Nearest is a wraith (quick first kill); the second nearest is a brute
      // so players (and the acceptance test) meet a heavy hitter early.
      // Acolytes are placed further out so they do not aggro the camp.
      const kind: EnemyKind = KIND_ORDER[i] ?? 'wraith';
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

    // The Ember Warden boss waits in the north-west clearing.
    const wardenStats = ENEMY_STATS.warden;
    const bx = BOSS_ARENA.x;
    const bz = BOSS_ARENA.z;
    const by = field.heightAt(bx, bz) + 0.15;
    const bossBody = physics.createCharacter(
      bx,
      by,
      bz,
      wardenStats.radius,
      wardenStats.halfHeight,
    );
    const boss = new Enemy({
      index: spawnPoints.length,
      kind: 'warden',
      stats: wardenStats,
      body: bossBody,
      spawnX: bx,
      spawnZ: bz,
      spawnY: by,
      homeYaw: Math.atan2(field.spawnX - bx, field.spawnZ - bz),
      deps: { ...deps, geometries: this.geometries.warden },
    });
    this.enemies.push(boss);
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
    while (pts.length < SPAWN_COUNT && attempts < 20000) {
      attempts += 1;
      const angle = rng() * TAU;
      const radius = 12 + rng() * 24;
      const x = RUINS_CENTER.x + Math.cos(angle) * radius;
      const z = RUINS_CENTER.z + Math.sin(angle) * radius;
      const dSpawn = Math.hypot(x - field.spawnX, z - field.spawnZ);
      if (dSpawn < 13.5 || dSpawn > 36) continue;
      if (x < -4) continue;
      if (Math.hypot(x - RUINS_CENTER.x, z - RUINS_CENTER.z) < 8.5) continue;
      const h = field.heightAt(x, z);
      if (h < 0.7 || h > 12) continue;
      if (field.slopeAt(x, z) < 0.8) continue;
      if (field.riverDistance(x, z) < 9.0) continue;
      if (Math.hypot(x, z) > PLAYABLE_RADIUS - 5) continue;
      if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < 4.2)) continue;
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
      const player = this.getPlayer();
      const roll = rollDamage(
        this.rng,
        PLAYER_DAMAGE.base * player.damageMultiplier,
        PLAYER_DAMAGE.variance,
        player.critChance,
        player.critMultiplier,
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
    this.onEnemyDied?.(enemy.position.x, enemy.position.y, enemy.position.z, enemy.kind);
    this.effects.spawnDeathBurst(
      enemy.position.x,
      enemy.position.y + 1.2 * enemy.stats.scale,
      enemy.position.z,
    );
    this.cameraRig.addShake(0.12);
    this.onCombat({
      kind: enemy.kind === 'warden' ? 'boss-killed' : 'enemy-killed',
      x: enemy.position.x,
      z: enemy.position.z,
    });
  }

  private handleEnemyStrike(enemy: Enemy, result: DamageResult, amount: number): void {
    void enemy;
    this.onEnemySwing?.();
    this.resolvePlayerHit(result, amount);
  }

  /** Shared feedback for melee swings and projectile hits on the player. */
  private resolvePlayerHit(result: DamageResult, amount: number): void {
    const player = this.getPlayer();
    const p = player.position;
    if (result === 'hit') {
      this.hitsTaken += 1;
      // Show the damage actually applied after armor reduction.
      const reduction = Math.max(0, Math.min(0.6, player.damageReduction ?? 0));
      const applied = Math.max(1, Math.round(amount * (1 - reduction)));
      this.effects.spawnHitSpark(p.x, p.y + 1.1, p.z);
      this.effects.spawnDamageText(p.x, p.y + 2.05, p.z, String(applied), 'player');
      this.cameraRig.addShake(0.22);
      this.onCombat({ kind: 'player-hit', amount: applied, x: p.x, z: p.z });
    } else if (result === 'dodged') {
      this.dodges += 1;
      this.effects.spawnDamageText(p.x, p.y + 2.05, p.z, '闪避', 'dodge');
      this.onCombat({ kind: 'player-dodged', x: p.x, z: p.z });
    }
  }

  private launchProjectileAt(
    enemy: Enemy,
    yawOffset: number,
    damage: number,
    speed: number,
    maxRange: number,
  ): void {
    const slot = this.projectiles.find((p) => !p.active);
    if (!slot) return;
    const meshIndex = this.projectiles.indexOf(slot);
    const mesh = this.projectileMeshes[meshIndex];
    if (!mesh) return;
    const yaw = enemy.yaw + yawOffset;
    slot.active = true;
    slot.x = enemy.position.x + Math.sin(yaw) * 0.5;
    // Volley orbs fly at the player's torso height so they stay dodgeable across
    // the gentle arena rim; casters keep the existing eye-level launch height.
    slot.y = enemy.position.y + (enemy.stats.volley ? 1.5 : 1.25 * enemy.stats.scale);
    slot.z = enemy.position.z + Math.cos(yaw) * 0.5;
    slot.vx = Math.sin(yaw) * speed;
    slot.vy = 0;
    slot.vz = Math.cos(yaw) * speed;
    slot.life = maxRange / speed;
    slot.damage = damage;
    slot.originX = enemy.position.x;
    slot.originZ = enemy.position.z;
    slot.trailTimer = 0;
    slot.mesh = mesh;
    mesh.visible = true;
    mesh.position.set(slot.x, slot.y, slot.z);
  }

  private deactivateProjectile(proj: Projectile): void {
    proj.active = false;
    if (proj.mesh) proj.mesh.visible = false;
    this.effects.spawnFireBurst(proj.x, proj.y, proj.z);
    this.onProjectileBurst?.();
  }

  private updateProjectiles(dt: number): void {
    const player = this.getPlayer();
    for (const proj of this.projectiles) {
      if (!proj.active) continue;
      proj.life -= dt;
      proj.x += proj.vx * dt;
      proj.y += proj.vy * dt;
      proj.z += proj.vz * dt;
      if (proj.mesh) {
        proj.mesh.position.set(proj.x, proj.y, proj.z);
        proj.mesh.rotation.y += dt * 9;
        proj.mesh.rotation.x += dt * 5;
      }
      proj.trailTimer -= dt;
      if (proj.trailTimer <= 0) {
        proj.trailTimer += 0.045;
        this.effects.embers.spawn(
          proj.x,
          proj.y,
          proj.z,
          (this.rng() - 0.5) * 0.6,
          (this.rng() - 0.5) * 0.5 + 0.25,
          (this.rng() - 0.5) * 0.6,
          0.3 + this.rng() * 0.2,
          0.07 + this.rng() * 0.05,
          2.6,
          0.9,
          0.24,
          0.4,
          1.4,
          -0.5,
        );
      }
      let explode = false;
      const ground = this.field.heightAt(proj.x, proj.z);
      if (proj.life <= 0 || proj.y < ground + 0.25) {
        explode = true;
      } else {
        const dx = player.position.x - proj.x;
        const dz = player.position.z - proj.z;
        const dy = player.position.y + 1.0 - proj.y;
        if (dx * dx + dz * dz < 0.8 * 0.8 && Math.abs(dy) < 1.35) {
          const result = player.takeDamage(proj.damage, proj.originX, proj.originZ);
          if (result !== 'ignored') this.resolvePlayerHit(result, proj.damage);
          explode = true;
        } else if (!this.pathfinder.isWalkable(proj.x, proj.z)) {
          // Obstacles (trees, rocks, ruins) and unwalkable terrain stop the orb.
          explode = true;
        }
      }
      if (explode) this.deactivateProjectile(proj);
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
    this.updateProjectiles(dt);
  }

  updateVisual(dt: number, elapsed: number, alpha: number): void {
    for (const enemy of this.enemies) enemy.updateVisual(dt, elapsed, alpha);
  }

  /** Enemies lose aggro and walk home when the player respawns. */
  onPlayerRespawn(): void {
    for (const enemy of this.enemies) enemy.clearAggro();
  }

  telemetryEnemies(): { x: number; z: number; aggro: boolean; kind: EnemyKind }[] {
    const result: { x: number; z: number; aggro: boolean; kind: EnemyKind }[] = [];
    for (const enemy of this.enemies) {
      if (enemy.alive) {
        result.push({
          x: enemy.position.x,
          z: enemy.position.z,
          aggro: enemy.aggro,
          kind: enemy.kind,
        });
      }
    }
    return result;
  }

  /** Snapshot for the boss health bar, or null when no boss exists. */
  bossTelemetry(): BossTelemetry | null {
    for (const enemy of this.enemies) {
      if (enemy.kind === 'warden') {
        return {
          name: enemy.stats.name,
          hp: enemy.hp,
          maxHp: enemy.maxHp,
          aggro: enemy.aggro,
          alive: enemy.alive,
        };
      }
    }
    return null;
  }

  activeProjectileCount(): number {
    let count = 0;
    for (const proj of this.projectiles) if (proj.active) count += 1;
    return count;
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
    for (const mesh of this.projectileMeshes) mesh.removeFromParent();
  }
}
