import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem } from '../core/GameTypes';
import { TAU } from '../core/MathUtils';
import { mulberry32 } from '../core/Noise';
import type { TerrainField } from '../world/TerrainField';
import type { EnemyKind } from './EnemyConfig';
import type { Item, ItemRarity } from '../items/ItemTypes';
import { generateItem } from '../items/ItemGenerator';

export type LootKind = 'ember' | 'potion' | 'item';

export interface LootPlayer {
  readonly position: { x: number; y: number; z: number };
  readonly isDead: boolean;
  addEmber(value: number): void;
  addPotion(): boolean;
  pickupItem(item: Item): boolean;
}

export interface LootManagerOptions {
  scene: THREE.Scene;
  assets: AssetManager;
  field: TerrainField;
  getPlayer: () => LootPlayer;
  onPickup: (kind: 'ember' | 'potion', text: string, x: number, y: number, z: number) => void;
  /** Called after an item drop has been added to the player's pack. */
  onItemPickup?: (item: Item, x: number, y: number, z: number) => void;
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
  poolIndex: number;
  mesh: THREE.Object3D | null;
  item: Item | null;
  rarity?: ItemRarity;
}

const EMBER_POOL = 26;
const POTION_POOL = 4;
const ITEM_POOL = 6;
const MAGNET_RADIUS = 3.4;
const COLLECT_RADIUS = 0.5;
const ITEM_PICKUP_RADIUS = 1.75;
const GRAVITY = 16;

const RARITY_BEAM_COLORS: Record<ItemRarity, [number, number, number]> = {
  common: [0.72, 0.68, 0.58],
  magic: [0.28, 0.58, 1.25],
  rare: [1.25, 0.72, 0.2],
};

const RARITY_CORE_COLORS: Record<ItemRarity, [number, number, number]> = {
  common: [1.7, 1.6, 1.35],
  magic: [0.75, 1.55, 3.0],
  rare: [3.0, 1.9, 0.55],
};

const BEAM_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    float edge = smoothstep(0.0, 0.3, vUv.x) * smoothstep(1.0, 0.7, vUv.x);
    float vertical = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.25, 1.0, vUv.y));
    float pulse = 0.75 + 0.25 * sin(uTime * 3.0 + vUv.y * 6.0);
    float alpha = edge * vertical * pulse * 0.55;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(uColor * (1.2 + vertical), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Loot drops: ember shards (currency), potion refills and rarity-coloured
 * equipment drops (beam + floating core). Embers/potions fall, bounce and
 * magnet towards the player; equipment is picked up by walking over it.
 * All visuals are pooled (fixed capacity, no per-frame allocation).
 */
export class LootManager implements GameSystem {
  readonly name = 'loot';

  private readonly field: TerrainField;
  private readonly getPlayer: () => LootPlayer;
  private readonly onPickup: LootManagerOptions['onPickup'];
  private readonly onItemPickup?: LootManagerOptions['onItemPickup'];
  private readonly rng = mulberry32(606060);
  private readonly drops: Drop[] = [];

  private readonly emberMeshes: THREE.Mesh[] = [];
  private readonly potionMeshes: THREE.Mesh[] = [];
  private readonly itemGroups: THREE.Group[] = [];
  private readonly itemCores: THREE.Mesh[] = [];
  private readonly itemBeams: THREE.Mesh[] = [];
  private readonly itemBeamTime = { value: 0 };
  private readonly emberFree: number[] = [];
  private readonly potionFree: number[] = [];
  private readonly itemFree: number[] = [];

  private killsSinceItem = 0;
  private firstKillBonus = true;

  constructor(options: LootManagerOptions) {
    this.field = options.field;
    this.getPlayer = options.getPlayer;
    this.onPickup = options.onPickup;
    this.onItemPickup = options.onItemPickup;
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

    // Equipment drop visuals: floating core + two crossed light-beam planes.
    const itemCoreGeometry = assets.geometry(() => new THREE.OctahedronGeometry(0.2, 0));
    const beamGeometry = assets.geometry(() => {
      const a = new THREE.PlaneGeometry(0.95, 2.8);
      a.translate(0, 1.5, 0);
      const b = a.clone();
      b.rotateY(Math.PI / 2);
      const merged = mergeGeometries([a.toNonIndexed(), b.toNonIndexed()], false);
      a.dispose();
      b.dispose();
      if (!merged) throw new Error('Failed to build equipment beam geometry');
      return merged;
    });
    for (let i = 0; i < ITEM_POOL; i += 1) {
      const group = new THREE.Group();
      group.visible = false;
      const coreMaterial = assets.material(
        new THREE.MeshBasicMaterial({
          name: `LootItemCore_${i}`,
          color: new THREE.Color(1.7, 1.6, 1.35),
          fog: false,
        }),
      );
      const beamMaterial = assets.material(
        new THREE.ShaderMaterial({
          name: `LootItemBeam_${i}`,
          vertexShader: BEAM_VERTEX,
          fragmentShader: BEAM_FRAGMENT,
          uniforms: {
            uColor: { value: new THREE.Color(0.72, 0.68, 0.58) },
            uTime: this.itemBeamTime,
          },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          fog: false,
        }),
      );
      const core = new THREE.Mesh(itemCoreGeometry, coreMaterial);
      core.position.y = 0.62;
      const beam = new THREE.Mesh(beamGeometry, beamMaterial);
      beam.renderOrder = 4;
      group.add(beam, core);
      scene.add(group);
      this.itemGroups.push(group);
      this.itemCores.push(core);
      this.itemBeams.push(beam);
      this.itemFree.push(i);
    }

    const total = EMBER_POOL + POTION_POOL + ITEM_POOL;
    for (let i = 0; i < total; i += 1) {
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
        poolIndex: 0,
        mesh: null,
        item: null,
      });
    }
  }

  private allocateMesh(kind: LootKind): { mesh: THREE.Object3D; poolIndex: number } | null {
    if (kind === 'ember') {
      const index = this.emberFree.pop();
      if (index === undefined) return null;
      const mesh = this.emberMeshes[index];
      mesh.scale.setScalar(0.85 + this.rng() * 0.35);
      return { mesh, poolIndex: index };
    }
    if (kind === 'potion') {
      const index = this.potionFree.pop();
      if (index === undefined) return null;
      const mesh = this.potionMeshes[index];
      mesh.scale.setScalar(1.15);
      return { mesh, poolIndex: index };
    }
    const index = this.itemFree.pop();
    if (index === undefined) return null;
    return { mesh: this.itemGroups[index], poolIndex: index };
  }

  private applyItemRarity(poolIndex: number, rarity: ItemRarity): void {
    const coreMat = this.itemCores[poolIndex].material as THREE.MeshBasicMaterial;
    const beamMat = this.itemBeams[poolIndex].material as THREE.ShaderMaterial;
    const core = RARITY_CORE_COLORS[rarity];
    const beam = RARITY_BEAM_COLORS[rarity];
    coreMat.color.setRGB(core[0], core[1], core[2]);
    beamMat.uniforms.uColor.value.setRGB(beam[0], beam[1], beam[2]);
  }

  private spawn(
    kind: LootKind,
    value: number,
    x: number,
    z: number,
    spread = 1,
    item: Item | null = null,
  ): boolean {
    const slot = this.drops.find((d) => !d.active);
    if (!slot) return false;
    const allocated = this.allocateMesh(kind);
    if (!allocated) return false;
    const { mesh, poolIndex } = allocated;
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
    slot.poolIndex = poolIndex;
    slot.mesh = mesh;
    slot.item = item;
    delete slot.rarity;
    if (item && kind === 'item') {
      slot.rarity = item.rarity;
      this.applyItemRarity(poolIndex, item.rarity);
    }
    mesh.visible = true;
    mesh.position.set(slot.x, slot.y, slot.z);
    mesh.rotation.set(0, this.rng() * TAU, 0);
    return true;
  }

  private spawnItem(item: Item, x: number, z: number): boolean {
    return this.spawn('item', 0, x, z, 0.6, item);
  }

  /** Called when an enemy dies: wraiths drop shards, brutes also drop a potion. */
  spawnEnemyLoot(kind: EnemyKind, x: number, z: number): void {
    if (kind === 'warden') {
      this.spawnBossLoot(x, z);
      return;
    }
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
    // Equipment drop with a guaranteed first kill and a two-kill pity timer.
    const chance = kind === 'brute' ? 0.6 : kind === 'acolyte' ? 0.55 : 0.4;
    const forced = this.firstKillBonus || this.killsSinceItem >= 1;
    this.firstKillBonus = false;
    if (forced || this.rng() < chance) {
      const item = generateItem(this.rng, kind);
      this.spawnItem(item, x + (this.rng() - 0.5) * 0.6, z + (this.rng() - 0.5) * 0.6);
      this.killsSinceItem = 0;
    } else {
      this.killsSinceItem += 1;
    }
  }

  /** Boss loot: 3 equipment pieces (one guaranteed rare), shards and potions. */
  spawnBossLoot(x: number, z: number): void {
    this.killsSinceItem = 0;
    this.firstKillBonus = false;
    for (let i = 0; i < 3; i += 1) {
      const angle = (i / 3) * TAU + 0.4;
      const item = generateItem(this.rng, 'warden', {
        luck: 0.7,
        minRarity: i === 0 ? 'rare' : 'magic',
      });
      this.spawnItem(item, x + Math.cos(angle) * 1.25, z + Math.sin(angle) * 1.25);
    }
    const shards = 8 + Math.floor(this.rng() * 3);
    for (let i = 0; i < shards; i += 1) {
      const angle = this.rng() * TAU;
      const radius = 0.3 + this.rng() * 1.5;
      this.spawn('ember', 1, x + Math.cos(angle) * radius, z + Math.sin(angle) * radius, 1.0);
    }
    for (let i = 0; i < 2; i += 1) {
      this.spawn('potion', 1, x + (this.rng() - 0.5) * 1.4, z + (this.rng() - 0.5) * 1.4, 0.8);
    }
  }

  private release(drop: Drop): void {
    if (drop.mesh) drop.mesh.visible = false;
    if (drop.kind === 'ember') {
      if (!this.emberFree.includes(drop.poolIndex)) this.emberFree.push(drop.poolIndex);
    } else if (drop.kind === 'potion') {
      if (!this.potionFree.includes(drop.poolIndex)) this.potionFree.push(drop.poolIndex);
    } else if (!this.itemFree.includes(drop.poolIndex)) {
      this.itemFree.push(drop.poolIndex);
    }
    drop.mesh = null;
    drop.item = null;
    drop.active = false;
  }

  private collect(drop: Drop, player: LootPlayer): void {
    if (drop.kind === 'ember') {
      player.addEmber(drop.value);
      this.onPickup('ember', `+${drop.value}`, drop.x, drop.y + 0.35, drop.z);
    } else if (drop.kind === 'potion') {
      if (player.addPotion()) {
        this.onPickup('potion', '+1 药剂', drop.x, drop.y + 0.45, drop.z);
      } else {
        player.addEmber(2);
        this.onPickup('ember', '+2', drop.x, drop.y + 0.35, drop.z);
      }
    }
    this.release(drop);
  }

  update(dt: number, elapsed: number): void {
    this.itemBeamTime.value = elapsed;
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
        mesh.position.set(drop.x, drop.y, drop.z);
      } else if (drop.kind === 'item') {
        // Equipment rests in place until the player walks over it.
        const ground = this.field.heightAt(drop.x, drop.z) + 0.17;
        drop.y = ground;
        const bob = Math.sin(elapsed * 2.0 + drop.phase) * 0.05;
        mesh.position.set(drop.x, drop.y, drop.z);
        const core = this.itemCores[drop.poolIndex];
        core.position.y = 0.62 + bob;
        core.rotation.y += dt * 1.7;
        const dist = Math.hypot(px - drop.x, pz - drop.z);
        if (!player.isDead && dist < ITEM_PICKUP_RADIUS && drop.item) {
          if (player.pickupItem(drop.item)) {
            const picked = drop.item;
            this.onItemPickup?.(picked, drop.x, drop.y + 1.0, drop.z);
            this.release(drop);
          }
        }
      } else if (drop.state === 'resting') {
        const ground = this.field.heightAt(drop.x, drop.z) + 0.17;
        drop.y = ground + Math.sin(elapsed * 2.6 + drop.phase) * 0.045 + 0.04;
        mesh.rotation.y += dt * 2.2;
        mesh.position.set(drop.x, drop.y, drop.z);
        const d = Math.hypot(px - drop.x, pz - drop.z);
        if (!player.isDead && d < MAGNET_RADIUS) {
          drop.state = 'magnet';
          drop.magnetSpeed = 3.5;
        }
      } else {
        // Magnet: accelerate towards the player's chest.
        const dx = px - drop.x;
        const dy = py - drop.y;
        const dz = pz - drop.z;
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
        mesh.position.set(drop.x, drop.y, drop.z);
      }
    }
  }

  telemetryLoot(): { x: number; z: number; kind: LootKind; rarity?: ItemRarity }[] {
    const result: { x: number; z: number; kind: LootKind; rarity?: ItemRarity }[] = [];
    for (const drop of this.drops) {
      if (!drop.active) continue;
      const entry: { x: number; z: number; kind: LootKind; rarity?: ItemRarity } = {
        x: drop.x,
        z: drop.z,
        kind: drop.kind,
      };
      if (drop.rarity) entry.rarity = drop.rarity;
      result.push(entry);
    }
    return result;
  }

  debugLoot(): { x: number; z: number; kind: LootKind; state: string; rarity?: ItemRarity }[] {
    const result: { x: number; z: number; kind: LootKind; state: string; rarity?: ItemRarity }[] =
      [];
    for (const drop of this.drops) {
      if (!drop.active) continue;
      const entry: { x: number; z: number; kind: LootKind; state: string; rarity?: ItemRarity } = {
        x: drop.x,
        z: drop.z,
        kind: drop.kind,
        state: drop.state,
      };
      if (drop.rarity) entry.rarity = drop.rarity;
      result.push(entry);
    }
    return result;
  }

  dispose(): void {
    for (const mesh of this.emberMeshes) mesh.removeFromParent();
    for (const mesh of this.potionMeshes) mesh.removeFromParent();
    for (const group of this.itemGroups) group.removeFromParent();
  }
}
