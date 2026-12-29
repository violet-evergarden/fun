import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem } from '../core/GameTypes';
import { TAU } from '../core/MathUtils';
import { fbm2D, mulberry32 } from '../core/Noise';
import type { TerrainField } from './TerrainField';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import {
  BOSS_ARENA,
  GRASS_LOD_FAR,
  GRASS_LOD_NEAR,
  PLAYABLE_RADIUS,
  RUINS_CENTER,
  RUINS_CLEAR_RADIUS,
  TREE_LOD_FAR,
  TREE_LOD_NEAR,
} from './Layout';
import { applyWind, type WindUniforms } from './Wind';
import {
  buildBush,
  buildDeadTree,
  buildFern,
  buildGrassClump,
  buildOakTree,
  buildPineTree,
  buildRock,
} from './FloraGeometry';

type TreeVariant = 'pine' | 'oak' | 'dead';

interface VariantGeometry {
  high: THREE.BufferGeometry;
  low: THREE.BufferGeometry;
  trunkRadius: number;
}

interface TreePlacement {
  x: number;
  z: number;
  variant: TreeVariant;
  scale: number;
  stretchY: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  tintR: number;
  tintG: number;
  tintB: number;
}

interface TreeChunk {
  cx: number;
  cz: number;
  radius: number;
  high: THREE.InstancedMesh;
  low: THREE.InstancedMesh;
}

interface GrassChunk {
  cx: number;
  cz: number;
  radius: number;
  near: THREE.InstancedMesh;
  far: THREE.InstancedMesh;
}

interface OccluderTree {
  x: number;
  z: number;
  radius: number;
  matrix: THREE.Matrix4;
  hidden: boolean;
}

interface OccluderSet {
  high: THREE.InstancedMesh;
  low: THREE.InstancedMesh;
  items: OccluderTree[];
}

interface InstanceItem {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  tint: THREE.Color;
}

function inBossArena(x: number, z: number): boolean {
  return Math.hypot(x - BOSS_ARENA.x, z - BOSS_ARENA.z) < BOSS_ARENA.radius + 1.6;
}

const scratchPos = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();
const scratchEuler = new THREE.Euler();
const scratchMatrix = new THREE.Matrix4();

function composeMatrix(item: InstanceItem, out: THREE.Matrix4): THREE.Matrix4 {
  scratchPos.set(item.x, item.y, item.z);
  scratchEuler.set(item.tiltX, item.rotY, item.tiltZ, 'YXZ');
  scratchQuat.setFromEuler(scratchEuler);
  scratchScale.set(item.sx, item.sy, item.sz);
  return out.compose(scratchPos, scratchQuat, scratchScale);
}

function fillInstances(
  mesh: THREE.InstancedMesh,
  items: InstanceItem[],
  castShadow: boolean,
  receiveShadow: boolean,
): void {
  for (let i = 0; i < items.length; i += 1) {
    composeMatrix(items[i], scratchMatrix);
    mesh.setMatrixAt(i, scratchMatrix);
    mesh.setColorAt(i, items[i].tint);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.matrixAutoUpdate = false;
  mesh.computeBoundingSphere();
  mesh.frustumCulled = true;
}

/**
 * Instanced forest, undergrowth and rocks.
 *
 * - Trees are grouped per 26 m chunk; each chunk keeps a high-poly and a
 *   low-poly InstancedMesh which are swapped by camera distance (LOD).
 * - Grass is grouped per 20 m chunk with a dense near mesh and a sparse,
 *   larger-scale far mesh for the same LOD scheme.
 * - Placement is seeded and validated against terrain height, slope, river
 *   distance, spawn clearing and the ruins clearing, then sunk slightly into
 *   the ground so nothing floats or clips visibly on slopes.
 */
export class Vegetation implements GameSystem {
  readonly name = 'vegetation';
  readonly treeSummary: { x: number; z: number; radius: number }[] = [];
  readonly rockSummary: { x: number; z: number; radius: number }[] = [];
  readonly stats = { trees: 0, grass: 0, ferns: 0, rocks: 0, bushes: 0 };

  private readonly scene: THREE.Scene;
  private readonly field: TerrainField;
  private readonly wind: WindUniforms;
  private readonly camera: THREE.Camera;
  private readonly treeMaterial: THREE.MeshStandardMaterial;
  private readonly grassMaterial: THREE.MeshStandardMaterial;
  private readonly variants: Record<TreeVariant, VariantGeometry>;
  private readonly treeChunks: TreeChunk[] = [];
  private readonly grassChunks: GrassChunk[] = [];
  private readonly rockMeshes: THREE.InstancedMesh[] = [];
  private readonly staticMeshes: THREE.InstancedMesh[] = [];
  private readonly occluders: OccluderSet[] = [];
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  private focusX = 0;
  private focusZ = 0;
  private occluderCamX = Number.NaN;
  private occluderCamZ = Number.NaN;
  private lodTimer = 0;

  constructor(
    scene: THREE.Scene,
    assets: AssetManager,
    field: TerrainField,
    physics: PhysicsWorld,
    wind: WindUniforms,
    camera: THREE.Camera,
  ) {
    this.scene = scene;
    this.field = field;
    this.wind = wind;
    this.camera = camera;

    const pine = buildPineTree(11);
    const oak = buildOakTree(23);
    const dead = buildDeadTree(37);
    this.variants = {
      pine: { high: assets.track(pine.high), low: assets.track(pine.low), trunkRadius: 0.42 },
      oak: { high: assets.track(oak.high), low: assets.track(oak.low), trunkRadius: 0.6 },
      dead: { high: assets.track(dead.high), low: assets.track(dead.low), trunkRadius: 0.4 },
    };

    this.treeMaterial = assets.material(
      new THREE.MeshStandardMaterial({
        name: 'FloraMaterial',
        vertexColors: true,
        flatShading: true,
        roughness: 0.92,
        metalness: 0,
        envMapIntensity: 0.55,
      }),
    );
    applyWind(this.treeMaterial, wind, 'tree');

    this.grassMaterial = assets.material(
      new THREE.MeshStandardMaterial({
        name: 'GrassMaterial',
        vertexColors: true,
        roughness: 0.86,
        metalness: 0,
        side: THREE.DoubleSide,
        envMapIntensity: 0.25,
      }),
    );
    applyWind(this.grassMaterial, wind, 'grass');

    this.buildTrees(physics);
    this.buildRocks(physics, assets);
    this.buildGrass(assets);
    this.buildUndergrowth(assets);
    this.updateLod(camera.position.x, camera.position.z);
  }

  private buildTrees(physics: PhysicsWorld): void {
    const { field } = this;
    const rng = mulberry32(778899);
    const chunkSize = 26;
    const chunksPerAxis = 6;
    const occupied: { x: number; z: number }[] = [];
    const chunkMap = new Map<
      string,
      { cx: number; cz: number; byVariant: Map<TreeVariant, TreePlacement[]> }
    >();

    for (let czi = 0; czi < chunksPerAxis; czi += 1) {
      for (let cxi = 0; cxi < chunksPerAxis; cxi += 1) {
        const ccx = -78 + (cxi + 0.5) * chunkSize;
        const ccz = -78 + (czi + 0.5) * chunkSize;
        const biome = fbm2D(ccx * 0.018 + 50, ccz * 0.018 - 20, 3, 501);
        const primary: TreeVariant = biome > 0.55 ? 'pine' : biome < 0.43 ? 'dead' : 'oak';
        const secondary: TreeVariant = primary === 'pine' ? 'oak' : 'pine';
        const density = 0.3 + fbm2D(ccx * 0.05 + 80, ccz * 0.05 + 30, 2, 502) * 0.8;
        const attempts = 13;

        for (let a = 0; a < attempts; a += 1) {
          const x = ccx + (rng() - 0.5) * chunkSize;
          const z = ccz + (rng() - 0.5) * chunkSize;
          const roll = rng();
          const variantRoll = rng();
          const scaleRoll = rng();
          const rotRoll = rng();
          const stretchRoll = rng();
          const tiltRoll = rng();
          const tintRoll = rng();
          const tintB = rng();
          if (roll > density) continue;

          if (Math.hypot(x, z) > PLAYABLE_RADIUS - 1) continue;
          if (Math.hypot(x - field.spawnX, z - field.spawnZ) < 11) continue;
          if (inBossArena(x, z)) continue;
          if (Math.hypot(x - RUINS_CENTER.x, z - RUINS_CENTER.z) < RUINS_CLEAR_RADIUS) continue;
          const h = field.heightAt(x, z);
          if (h < 0.7 || h > 14.5) continue;
          if (field.slopeAt(x, z) < 0.84) continue;
          if (field.riverDistance(x, z) < 8.0) continue;

          let tooClose = false;
          for (const o of occupied) {
            const dx = o.x - x;
            const dz = o.z - z;
            if (dx * dx + dz * dz < 4.2 * 4.2) {
              tooClose = true;
              break;
            }
          }
          if (tooClose) continue;
          occupied.push({ x, z });

          const variant = variantRoll < 0.18 ? secondary : primary;
          let scale = 0.74 + scaleRoll * 0.5;
          if (tintRoll < 0.08) scale *= 1.2; // rare ancient giant
          const tint = 0.86 + tintRoll * 0.24;
          const placement: TreePlacement = {
            x,
            z,
            variant,
            scale,
            stretchY: 0.9 + stretchRoll * 0.25,
            rotY: rotRoll * TAU,
            tiltX: (tiltRoll - 0.5) * 0.09,
            tiltZ: (tintB - 0.5) * 0.09,
            tintR: tint * (0.96 + tintB * 0.08),
            tintG: tint,
            tintB: tint * (0.86 + tintB * 0.16),
          };

          const key = `${cxi},${czi}`;
          let chunk = chunkMap.get(key);
          if (!chunk) {
            chunk = { cx: ccx, cz: ccz, byVariant: new Map() };
            chunkMap.set(key, chunk);
          }
          const list = chunk.byVariant.get(variant) ?? [];
          list.push(placement);
          chunk.byVariant.set(variant, list);
          this.stats.trees += 1;
        }
      }
    }

    for (const chunk of chunkMap.values()) {
      for (const [variant, list] of chunk.byVariant) {
        const geom = this.variants[variant];
        const items: InstanceItem[] = [];
        const occluderItems: OccluderTree[] = [];
        const canopyRadius = variant === 'oak' ? 2.9 : variant === 'pine' ? 3.0 : 2.3;
        for (const p of list) {
          const h = field.heightAt(p.x, p.z);
          const radius = geom.trunkRadius * p.scale;
          const item: InstanceItem = {
            x: p.x,
            y: h - 0.25, // sink roots slightly into the slope
            z: p.z,
            sx: p.scale,
            sy: p.scale * p.stretchY,
            sz: p.scale,
            rotY: p.rotY,
            tiltX: p.tiltX,
            tiltZ: p.tiltZ,
            tint: new THREE.Color(p.tintR, p.tintG, p.tintB),
          };
          items.push(item);
          occluderItems.push({
            x: p.x,
            z: p.z,
            radius: canopyRadius * p.scale,
            matrix: composeMatrix(item, new THREE.Matrix4()),
            hidden: false,
          });
          physics.addStaticCylinder(p.x, h + 1.5, p.z, 1.5, radius);
          this.treeSummary.push({ x: p.x, z: p.z, radius });
        }
        const high = new THREE.InstancedMesh(geom.high, this.treeMaterial, items.length);
        const low = new THREE.InstancedMesh(geom.low, this.treeMaterial, items.length);
        fillInstances(high, items, true, true);
        fillInstances(low, items, true, true);
        high.name = `TreesHigh_${variant}`;
        low.name = `TreesLow_${variant}`;
        this.scene.add(high);
        this.scene.add(low);
        this.treeChunks.push({
          cx: chunk.cx,
          cz: chunk.cz,
          radius: chunkSize * 0.72,
          high,
          low,
        });
        this.occluders.push({ high, low, items: occluderItems });
      }
    }
  }

  private buildRocks(physics: PhysicsWorld, assets: AssetManager): void {
    const { field } = this;
    const rng = mulberry32(334455);
    const geometries = [
      assets.geometry(() => buildRock(101)),
      assets.geometry(() => buildRock(202)),
      assets.geometry(() => buildRock(303)),
    ];
    const lists: InstanceItem[][] = [[], [], []];
    const placed: { x: number; z: number }[] = [];
    let attempts = 0;

    while (placed.length < 52 && attempts < 900) {
      attempts += 1;
      const x = (rng() * 2 - 1) * PLAYABLE_RADIUS;
      const z = (rng() * 2 - 1) * PLAYABLE_RADIUS;
      const variant = Math.floor(rng() * 3) % 3;
      const scaleRoll = rng();
      const rotRoll = rng();
      const tiltXRoll = rng();
      const tiltZRoll = rng();
      const bigRoll = rng();
      const tintRoll = rng();

      if (Math.hypot(x, z) > PLAYABLE_RADIUS - 2) continue;
      if (Math.hypot(x - field.spawnX, z - field.spawnZ) < 4) continue;
      if (inBossArena(x, z)) continue;
      if (Math.hypot(x - RUINS_CENTER.x, z - RUINS_CENTER.z) < 4.5) continue;
      const h = field.heightAt(x, z);
      if (h < 0.12 || h > 13) continue;
      if (field.slopeAt(x, z) < 0.74) continue;
      if (field.riverDistance(x, z) < 6.2) continue;
      let tooClose = false;
      for (const p of placed) {
        if ((p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) < 3.2 * 3.2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      placed.push({ x, z });

      const s = (0.35 + scaleRoll * 1.25) * (bigRoll < 0.15 ? 1.55 : 1);
      const tint = 0.8 + tintRoll * 0.32;
      lists[variant].push({
        x,
        y: h - 0.2 * s, // embedded into the ground
        z,
        sx: s * (0.85 + tiltXRoll * 0.3),
        sy: s,
        sz: s * (0.85 + tiltZRoll * 0.3),
        rotY: rotRoll * TAU,
        tiltX: (tiltXRoll - 0.5) * 0.35,
        tiltZ: (tiltZRoll - 0.5) * 0.35,
        tint: new THREE.Color(tint, tint, tint * 0.96),
      });
      const radius = 0.56 * s;
      this.rockSummary.push({ x, z, radius });
      this.stats.rocks += 1;
      if (s > 0.5) physics.addStaticBall(x, h + 0.22 * s, z, radius);
    }

    for (let v = 0; v < 3; v += 1) {
      if (lists[v].length === 0) continue;
      const mesh = new THREE.InstancedMesh(geometries[v], this.treeMaterial, lists[v].length);
      fillInstances(mesh, lists[v], true, true);
      mesh.name = `Rocks_${v}`;
      this.scene.add(mesh);
      this.rockMeshes.push(mesh);
    }
  }

  private buildGrass(assets: AssetManager): void {
    const { field } = this;
    const rng = mulberry32(556677);
    const geometry = assets.geometry(() => buildGrassClump(4242));
    const chunkSize = 20;
    const cells = 8;
    const step = 0.58;
    const n = Math.floor(chunkSize / step);
    let total = 0;

    for (let czi = 0; czi < cells; czi += 1) {
      for (let cxi = 0; cxi < cells; cxi += 1) {
        const cx = -80 + (cxi + 0.5) * chunkSize;
        const cz = -80 + (czi + 0.5) * chunkSize;
        if (Math.hypot(cx, cz) > 78) continue;

        const nearItems: InstanceItem[] = [];
        const farItems: InstanceItem[] = [];

        for (let gz = 0; gz < n; gz += 1) {
          for (let gx = 0; gx < n; gx += 1) {
            const x = cx - chunkSize / 2 + (gx + 0.15 + rng() * 0.7) * step;
            const z = cz - chunkSize / 2 + (gz + 0.15 + rng() * 0.7) * step;
            const densityRoll = rng();
            const scaleRoll = rng();
            const yawRoll = rng();
            const tiltRoll = rng();
            const tiltZRoll = rng();
            const heightRoll = rng();
            const tintA = rng();
            const tintB = rng();

            if (Math.hypot(x, z) > PLAYABLE_RADIUS - 1) continue;
            const h = field.heightAt(x, z);
            if (h < field.waterLevel + 0.42 || h > 15) continue;
            if (field.slopeAt(x, z) < 0.85) continue;
            if (field.riverDistance(x, z) < 5.8) continue;
            if (Math.hypot(x - field.spawnX, z - field.spawnZ) < 1.6) continue;

            const patch = fbm2D(x * 0.09 + 12, z * 0.09 - 4, 2, 707);
            const probability = 0.4 + patch * 0.52;
            if (densityRoll > probability) continue;

            const s = 0.78 + scaleRoll * 0.62;
            const tint =
              tintA > 0.92
                ? new THREE.Color(1.2, 1.0, 0.66) // rare dry golden tuft
                : new THREE.Color(0.8 + tintA * 0.26, 0.84 + tintB * 0.22, 0.72 + tintA * 0.2);
            const item: InstanceItem = {
              x,
              y: h - 0.02,
              z,
              sx: s,
              sy: s * (0.85 + heightRoll * 0.5),
              sz: s,
              rotY: yawRoll * TAU,
              tiltX: (tiltRoll - 0.5) * 0.22,
              tiltZ: (tiltZRoll - 0.5) * 0.22,
              tint,
            };
            nearItems.push(item);
            if (nearItems.length === 1 || nearItems.length % 7 === 0) {
              farItems.push({
                ...item,
                y: h - 0.03,
                sx: s * 1.9,
                sy: s * (0.85 + heightRoll * 0.5) * 1.7,
                sz: s * 1.9,
                tiltX: 0,
                tiltZ: 0,
              });
            }
          }
        }

        if (nearItems.length === 0) continue;
        const near = new THREE.InstancedMesh(geometry, this.grassMaterial, nearItems.length);
        fillInstances(near, nearItems, false, true);
        near.name = 'GrassNear';
        const far = new THREE.InstancedMesh(geometry, this.grassMaterial, farItems.length);
        fillInstances(far, farItems, false, true);
        far.name = 'GrassFar';
        this.scene.add(near);
        this.scene.add(far);
        this.grassChunks.push({ cx, cz, radius: chunkSize * 0.72, near, far });
        total += nearItems.length;
      }
    }
    this.stats.grass = total;
  }

  private buildUndergrowth(assets: AssetManager): void {
    const { field } = this;
    const bushGeom = assets.geometry(() => buildBush(31));
    const fernGeom = assets.geometry(() => buildFern(777));
    const rng = mulberry32(887766);

    // Bushes: scattered along the forest floor.
    const bushItems: InstanceItem[] = [];
    let attempts = 0;
    while (bushItems.length < 72 && attempts < 400) {
      attempts += 1;
      const x = (rng() * 2 - 1) * PLAYABLE_RADIUS;
      const z = (rng() * 2 - 1) * PLAYABLE_RADIUS;
      const scaleRoll = rng();
      const rotRoll = rng();
      const tintRoll = rng();
      if (Math.hypot(x, z) > PLAYABLE_RADIUS - 3) continue;
      if (Math.hypot(x - field.spawnX, z - field.spawnZ) < 5) continue;
      if (inBossArena(x, z)) continue;
      if (Math.hypot(x - RUINS_CENTER.x, z - RUINS_CENTER.z) < 4.5) continue;
      const h = field.heightAt(x, z);
      if (h < 0.75 || h > 13.5) continue;
      if (field.slopeAt(x, z) < 0.84) continue;
      if (field.riverDistance(x, z) < 6.8) continue;
      const s = 0.8 + scaleRoll * 0.7;
      const tint = 0.84 + tintRoll * 0.3;
      bushItems.push({
        x,
        y: h - 0.1,
        z,
        sx: s,
        sy: s * (0.85 + rng() * 0.3),
        sz: s,
        rotY: rotRoll * TAU,
        tiltX: 0,
        tiltZ: 0,
        tint: new THREE.Color(tint * 0.96, tint, tint * 0.9),
      });
    }
    const bushMesh = new THREE.InstancedMesh(bushGeom, this.treeMaterial, bushItems.length);
    fillInstances(bushMesh, bushItems, true, true);
    bushMesh.name = 'Bushes';
    this.scene.add(bushMesh);
    this.staticMeshes.push(bushMesh);
    this.stats.bushes = bushItems.length;

    // Ferns: larger soft foliage near the ground.
    const fernItems: InstanceItem[] = [];
    attempts = 0;
    while (fernItems.length < 140 && attempts < 600) {
      attempts += 1;
      const x = (rng() * 2 - 1) * PLAYABLE_RADIUS;
      const z = (rng() * 2 - 1) * PLAYABLE_RADIUS;
      const scaleRoll = rng();
      const rotRoll = rng();
      const tintRoll = rng();
      if (Math.hypot(x, z) > PLAYABLE_RADIUS - 1) continue;
      if (Math.hypot(x - field.spawnX, z - field.spawnZ) < 2.2) continue;
      if (
        inBossArena(x, z) &&
        Math.hypot(x - BOSS_ARENA.x, z - BOSS_ARENA.z) < BOSS_ARENA.radius - 2
      )
        continue;
      const h = field.heightAt(x, z);
      if (h < 0.55 || h > 14.5) continue;
      if (field.slopeAt(x, z) < 0.83) continue;
      if (field.riverDistance(x, z) < 6.0) continue;
      const s = 0.85 + scaleRoll * 0.65;
      const tint = 0.82 + tintRoll * 0.3;
      fernItems.push({
        x,
        y: h - 0.02,
        z,
        sx: s,
        sy: s,
        sz: s,
        rotY: rotRoll * TAU,
        tiltX: 0,
        tiltZ: 0,
        tint: new THREE.Color(tint * 0.95, tint, tint * 0.9),
      });
    }
    const fernMesh = new THREE.InstancedMesh(fernGeom, this.grassMaterial, fernItems.length);
    fillInstances(fernMesh, fernItems, false, true);
    fernMesh.name = 'Ferns';
    this.scene.add(fernMesh);
    this.staticMeshes.push(fernMesh);
    this.stats.ferns = fernItems.length;
  }

  /** Player position used by the camera-occluder pass (trees on the sight line are hidden). */
  setFocus(x: number, z: number): void {
    this.focusX = x;
    this.focusZ = z;
  }

  private updateOccluders(): void {
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    if (Math.abs(camX - this.occluderCamX) < 0.08 && Math.abs(camZ - this.occluderCamZ) < 0.08) {
      return;
    }
    this.occluderCamX = camX;
    this.occluderCamZ = camZ;
    const dx = this.focusX - camX;
    const dz = this.focusZ - camZ;
    const len2 = dx * dx + dz * dz;
    if (len2 < 4) return;
    for (const set of this.occluders) {
      let changed = false;
      for (let i = 0; i < set.items.length; i += 1) {
        const it = set.items[i];
        const t = ((it.x - camX) * dx + (it.z - camZ) * dz) / len2;
        // 1) Trees right next to the camera would fill the screen.
        const camDistSq = (it.x - camX) * (it.x - camX) + (it.z - camZ) * (it.z - camZ);
        const nearRadius = 7.0 + it.radius * 0.9;
        let hide = camDistSq < nearRadius * nearRadius;
        // 2) Trees crossing the camera → player sight line.
        if (!hide && t > 0.03 && t < 0.9) {
          const cx = camX + dx * t;
          const cz = camZ + dz * t;
          const dist = Math.hypot(it.x - cx, it.z - cz);
          const corridor = it.radius * (1.3 - 0.55 * t);
          hide = dist < corridor;
        }
        if (hide !== it.hidden) {
          it.hidden = hide;
          const matrix = hide ? this.zeroMatrix : it.matrix;
          set.high.setMatrixAt(i, matrix);
          set.low.setMatrixAt(i, matrix);
          changed = true;
        }
      }
      if (changed) {
        set.high.instanceMatrix.needsUpdate = true;
        set.low.instanceMatrix.needsUpdate = true;
      }
    }
  }

  private updateLod(camX: number, camZ: number): void {
    this.updateOccluders();
    for (const c of this.treeChunks) {
      const dist = Math.max(0, Math.hypot(camX - c.cx, camZ - c.cz) - c.radius * 0.35);
      const showHigh = dist < TREE_LOD_NEAR;
      const showLow = !showHigh && dist < TREE_LOD_FAR;
      if (c.high.visible !== showHigh || c.low.visible !== showLow) {
        c.high.visible = showHigh;
        c.low.visible = showLow;
      }
    }
    for (const c of this.grassChunks) {
      const dist = Math.max(0, Math.hypot(camX - c.cx, camZ - c.cz) - c.radius * 0.3);
      const showNear = dist < GRASS_LOD_NEAR;
      const showFar = !showNear && dist < GRASS_LOD_FAR;
      if (c.near.visible !== showNear || c.far.visible !== showFar) {
        c.near.visible = showNear;
        c.far.visible = showFar;
      }
    }
  }

  update(dt: number, elapsed: number): void {
    this.wind.uTime.value = elapsed;
    this.wind.uWindStrength.value =
      0.82 + 0.3 * Math.sin(elapsed * 0.21) + 0.12 * Math.sin(elapsed * 0.57 + 1.0);
    this.lodTimer -= dt;
    if (this.lodTimer <= 0) {
      this.lodTimer = 0.12;
      this.updateLod(this.camera.position.x, this.camera.position.z);
    }
  }

  dispose(): void {
    for (const c of this.treeChunks) {
      c.high.removeFromParent();
      c.low.removeFromParent();
    }
    for (const c of this.grassChunks) {
      c.near.removeFromParent();
      c.far.removeFromParent();
    }
    for (const m of this.rockMeshes) m.removeFromParent();
    for (const m of this.staticMeshes) m.removeFromParent();
  }
}
