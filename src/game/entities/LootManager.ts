import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem } from '../core/GameTypes';
import { TAU } from '../core/MathUtils';
import { mulberry32 } from '../core/Noise';
import type { TerrainField } from '../world/TerrainField';
import type { EnemyKind } from './EnemyConfig';

export type LootKind = 'ember' | 'potion';

export interface LootPlayer {
  readonly position: { x: number; y: number; z: number };
  readonly isDead: boolean;
  addEmber(value: number): void;
  addPotion(): boolean;
}

export interface LootManagerOptions {
  scene: THREE.Scene;
  assets: AssetManager;
  field: TerrainField;
  getPlayer: () => LootPlayer;
  onPickup: (kind: LootKind, text: string, x: number, y: number, z: number) => void;
}

interface Drop {
  active: boolean;
  kind: LootKind;
  value: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  state: 'falling' | 'resting' | 'magnet';
  age: number;
  phase: number;
  magnetSpeed: number;
  mesh: THREE.Mesh | null;
}

const EMBER_POOL = 26;
const POTION_POOL = 4;
const MAGNET_RADIUS = 3.4;
const COLLECT_RADIUS = 0.5;
const GRAVITY = 16;

/**
 * Loot drops (ember shards as currency, potion refills from brutes).
 * Drops pop out with a small parabolic arc, settle on the terrain, then fly
 * towards the player when within magnet range. All meshes are pooled.
 */
export class LootManager implements GameSystem {
  readonly name = 'loot';

  private readonly field: TerrainField;
  private readonly getPlayer: () => LootPlayer;
  private readonly onPickup: LootManagerOptions['onPickup'];
  private readonly rng = mulberry32(606060);
  private readonly drops: Drop[] = [];
  private readonly emberMeshes: THREE.Mesh[] = [];
  private readonly potionMeshes: THREE.Mesh[] = [];
  private readonly emberFree: number[] = [];
  private readonly potionFree: number[] = [];

  constructor(options: LootManagerOptions) {
    this.field = options.field;
    this.getPlayer = options.getPlayer;
    this.onPickup = options.onPickup;
    const { scene, assets } = options;

    const emberGeometry = assets.geometry(() => new THREE.OctahedronGeometry(0.15, 0));
    const emberMaterial = assets.material(
      new THREE.MeshBasicMaterial({
        name: 'LootEmber',
        color: new THREE.Color(2.9, 1.2, 0.36),
        fog: false,
      }),
    );
    const potionGeometry = assets.geometry(() => {
      const body = new THREE.SphereGeometry(0.115, 7, 5);
      body.scale(1, 1.15, 1);
      body.translate(0, 0.02, 0);
      const neck = new THREE.CylinderGeometry(0.036, 0.048, 0.13, 6);
      neck.translate(0, 0.17, 0);
      const merged = mergeGeometries([body.toNonIndexed(), neck.toNonIndexed()], false);
      body.dispose();
      neck.dispose();
      if (!merged) throw new Error('Failed to build potion loot geometry');
      return merged;
    });
    const potionMaterial = assets.material(
      new THREE.MeshBasicMaterial({
        name: 'LootPotion',
        color: new THREE.Color(0.4, 2.6, 0.85),
        fog: false,
      }),
    );

    for (let i = 0; i < EMBER_POOL; i += 1) {
      const mesh = new THREE.Mesh(emberGeometry, emberMaterial);
      mesh.visible = false;
      mesh.matrixAutoUpdate = true;
      scene.add(mesh);
      this.emberMeshes.push(mesh);
      this.emberFree.push(i);
    }
    for (let i = 0; i < POTION_POOL; i += 1) {
      const mesh = new THREE.Mesh(potionGeometry, potionMaterial);
      mesh.visible = false;
      scene.add(mesh);
      this.potionMeshes.push(mesh);
      this.potionFree.push(i);
    }
    for (let i = 0; i < EMBER_POOL + POTION_POOL; i += 1) {
      this.drops.push({
        active: false,
        kind: 'ember',
        value: 1,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        state: 'resting',
        age: 0,
        phase: 0,
        magnetSpeed: 0,
        mesh: null,
      });
    }
  }

  private spawn(kind: LootKind, value: number, x: number, z: number, spread = 1): boolean {
    const slot = this.drops.find((d) => !d.active);
    if (!slot) return false;
    let mesh: THREE.Mesh | null = null;
    if (kind === 'ember') {
      const idx = this.emberFree.pop();
      if (idx === undefined) return false;
      mesh = this.emberMeshes[idx];
      mesh.scale.setScalar(0.85 + this.rng() * 0.35);
    } else {
      const idx = this.potionFree.pop();
      if (idx === undefined) return false;
      mesh = this.potionMeshes[idx];
      mesh.scale.setScalar(1.15);
    }
    const ground = this.field.heightAt(x, z);
    slot.active = true;
    slot.kind = kind;
    slot.value = value;
    slot.x = x;
    slot.z = z;
    slot.y = ground + 0.95;
    const angle = this.rng() * TAU;
    const speed = 1.2 + this.rng() * 1.6;
    slot.vx = Math.cos(angle) * speed * spread;
    slot.vz = Math.sin(angle) * speed * spread;
    slot.vy = 2.0 + this.rng() * 1.1;
    slot.state = 'falling';
    slot.age = 0;
    slot.phase = this.rng() * TAU;
    slot.magnetSpeed = 0;
    slot.mesh = mesh;
    mesh.visible = true;
    mesh.position.set(slot.x, slot.y, slot.z);
    mesh.rotation.set(0, this.rng() * TAU, 0);
    return true;
  }

  /** Called when an enemy dies: wraiths drop shards, brutes also drop a potion. */
  spawnEnemyLoot(kind: EnemyKind, x: number, z: number): void {
    if (kind === 'brute') {
      const shards = 4 + Math.floor(this.rng() * 2);
      for (let i = 0; i < shards; i += 1) {
        this.spawn('ember', 1, x + (this.rng() - 0.5) * 0.8, z + (this.rng() - 0.5) * 0.8, 0.9);
      }
      this.spawn('potion', 1, x + (this.rng() - 0.5) * 0.5, z + (this.rng() - 0.5) * 0.5, 0.6);
    } else {
      const shards = 2 + Math.floor(this.rng() * 2);
      for (let i = 0; i < shards; i += 1) {
        this.spawn('ember', 1, x + (this.rng() - 0.5) * 0.7, z + (this.rng() - 0.5) * 0.7, 0.85);
      }
    }
  }

  private release(drop: Drop): void {
    if (drop.mesh) drop.mesh.visible = false;
    if (drop.kind === 'ember') {
      const idx = this.emberMeshes.indexOf(drop.mesh as THREE.Mesh);
      if (idx >= 0 && !this.emberFree.includes(idx)) this.emberFree.push(idx);
    } else {
      const idx = this.potionMeshes.indexOf(drop.mesh as THREE.Mesh);
      if (idx >= 0 && !this.potionFree.includes(idx)) this.potionFree.push(idx);
    }
    drop.mesh = null;
    drop.active = false;
  }

  private collect(drop: Drop, player: LootPlayer): void {
    if (drop.kind === 'ember') {
      player.addEmber(drop.value);
      this.onPickup('ember', `+${drop.value}`, drop.x, drop.y + 0.35, drop.z);
    } else if (player.addPotion()) {
      this.onPickup('potion', '+1 药剂', drop.x, drop.y + 0.45, drop.z);
    } else {
      player.addEmber(2);
      this.onPickup('ember', '+2', drop.x, drop.y + 0.35, drop.z);
    }
    this.release(drop);
  }

  update(dt: number, elapsed: number): void {
    const player = this.getPlayer();
    const px = player.position.x;
    const pz = player.position.z;
    const py = player.position.y + 0.95;
    for (const drop of this.drops) {
      if (!drop.active) continue;
      const mesh = drop.mesh;
      if (!mesh) continue;
      drop.age += dt;

      if (drop.state === 'falling') {
        drop.vy -= GRAVITY * dt;
        const drag = Math.exp(-1.1 * dt);
        drop.vx *= drag;
        drop.vz *= drag;
        drop.x += drop.vx * dt;
        drop.y += drop.vy * dt;
        drop.z += drop.vz * dt;
        const ground = this.field.heightAt(drop.x, drop.z) + 0.17;
        if (drop.y <= ground) {
          if (drop.vy < -1.6) {
            drop.y = ground;
            drop.vy = -drop.vy * 0.32;
            drop.vx *= 0.5;
            drop.vz *= 0.5;
          } else {
            drop.y = ground;
            drop.state = 'resting';
            drop.vx = 0;
            drop.vy = 0;
            drop.vz = 0;
          }
        }
      } else if (drop.state === 'resting') {
        const ground = this.field.heightAt(drop.x, drop.z) + 0.17;
        drop.y = ground + Math.sin(elapsed * 2.6 + drop.phase) * 0.045 + 0.04;
        mesh.rotation.y += dt * 2.2;
        const d = Math.hypot(px - drop.x, pz - drop.z);
        if (!player.isDead && d < MAGNET_RADIUS) {
          drop.state = 'magnet';
          drop.magnetSpeed = 3.5;
        }
      } else {
        // Magnet: accelerate towards the player's chest.
        const tx = px;
        const ty = py;
        const tz = pz;
        const dx = tx - drop.x;
        const dy = ty - drop.y;
        const dz = tz - drop.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < COLLECT_RADIUS || player.isDead) {
          if (player.isDead) {
            drop.state = 'resting';
          } else {
            this.collect(drop, player);
            continue;
          }
        } else {
          drop.magnetSpeed = Math.min(22, drop.magnetSpeed + 28 * dt);
          const step = Math.min(dist, drop.magnetSpeed * dt);
          drop.x += (dx / dist) * step;
          drop.y += (dy / dist) * step;
          drop.z += (dz / dist) * step;
          mesh.rotation.y += dt * 9;
          mesh.rotation.x += dt * 5;
        }
      }
      mesh.position.set(drop.x, drop.y, drop.z);
    }
  }

  telemetryLoot(): { x: number; z: number; kind: LootKind }[] {
    const result: { x: number; z: number; kind: LootKind }[] = [];
    for (const drop of this.drops) {
      if (drop.active) result.push({ x: drop.x, z: drop.z, kind: drop.kind });
    }
    return result;
  }

  debugLoot(): { x: number; z: number; kind: LootKind; state: string }[] {
    const result: { x: number; z: number; kind: LootKind; state: string }[] = [];
    for (const drop of this.drops) {
      if (drop.active) result.push({ x: drop.x, z: drop.z, kind: drop.kind, state: drop.state });
    }
    return result;
  }

  dispose(): void {
    for (const mesh of this.emberMeshes) mesh.removeFromParent();
    for (const mesh of this.potionMeshes) mesh.removeFromParent();
  }
}

