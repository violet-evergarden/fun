import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem } from '../core/GameTypes';
import { noise3D } from '../core/Noise';
import type { TerrainField } from './TerrainField';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { finalizePart } from './FloraGeometry';

/** Position of the ember shrine inside the spawn clearing. */
export const SHRINE_POS = { x: -16.9, z: 10.2 } as const;

const NO_SWAY = { base: 0, tip: 0, ref: 1 };
const MOSS = new THREE.Color(0x5d6c48);

function stoneColor(
  base: number,
  height: number,
): (y: number, ny: number, out: THREE.Color) => void {
  return (y, ny, out) => {
    out.set(base).multiplyScalar(0.74 + 0.34 * Math.min(1, Math.max(0, (y + 0.5) / height)));
    if (ny > 0.25) out.lerp(MOSS, Math.min(1, Math.max(0, (ny - 0.25) / 0.5)) * 0.45);
  };
}

/**
 * The Ember Shrine: a weathered obelisk with a levitating ember crystal, rune
 * strips and a cold teal ground ring. Interacting with it (E) opens the upgrade
 * panel where players spend embers (see Game.setShrineOpen / PlayerController).
 */
export class Shrine implements GameSystem {
  readonly name = 'shrine';
  readonly x = SHRINE_POS.x;
  readonly z = SHRINE_POS.z;
  readonly obstacle = { x: SHRINE_POS.x, z: SHRINE_POS.z, radius: 1.05 };

  private readonly group: THREE.Group;
  private readonly crystal: THREE.Mesh;
  private readonly ringMaterial: THREE.MeshBasicMaterial;
  private readonly runeMaterial: THREE.MeshBasicMaterial;
  private readonly light: THREE.PointLight;

  constructor(
    scene: THREE.Scene,
    assets: AssetManager,
    field: TerrainField,
    physics: PhysicsWorld,
  ) {
    const ground = field.heightAt(this.x, this.z);
    this.group = new THREE.Group();
    this.group.name = 'EmberShrine';
    this.group.position.set(this.x, ground - 0.08, this.z);

    const stoneMaterial = assets.material(
      new THREE.MeshStandardMaterial({
        name: 'ShrineStone',
        vertexColors: true,
        flatShading: true,
        roughness: 0.95,
        metalness: 0,
        envMapIntensity: 0.3,
      }),
    );

    // Stepped stone base.
    const base = assets.geometry(() => {
      const g = new THREE.CylinderGeometry(1.02, 1.28, 0.42, 10, 2);
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i += 1) {
        const px = pos.getX(i);
        const py = pos.getY(i);
        const pz = pos.getZ(i);
        const n = noise3D(px * 1.6 + 3.1, py * 1.6, pz * 1.6 - 2.2, 77);
        const k = 1 + (n - 0.5) * 0.12;
        pos.setXYZ(i, px * k, py, pz * k);
      }
      g.translate(0, 0.21, 0);
      return finalizePart(g, stoneColor(0x7e7c73, 0.6), NO_SWAY);
    });
    const baseMesh = new THREE.Mesh(base, stoneMaterial);
    baseMesh.receiveShadow = true;
    this.group.add(baseMesh);

    // Tapered, chipped obelisk.
    const obelisk = assets.geometry(() => {
      const g = new THREE.BoxGeometry(0.66, 2.05, 0.56, 2, 5, 2);
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i += 1) {
        let px = pos.getX(i);
        let py = pos.getY(i);
        let pz = pos.getZ(i);
        const t = (py + 1.025) / 2.05;
        const taper = 1 - 0.32 * t;
        const n = noise3D(px * 2.2 + 9.1, py * 1.8, pz * 2.2 - 4.4, 91);
        px = px * taper + (n - 0.5) * 0.09;
        pz = pz * taper + (n - 0.5) * 0.08;
        if (t > 0.82) py -= (t - 0.82) * 0.6 * Math.abs(n - 0.45);
        pos.setXYZ(i, px, py, pz);
      }
      g.translate(0, 0.42 + 1.025, 0);
      return finalizePart(g, stoneColor(0x77756d, 2.3), NO_SWAY);
    });
    const obeliskMesh = new THREE.Mesh(obelisk, stoneMaterial);
    obeliskMesh.castShadow = true;
    obeliskMesh.receiveShadow = true;
    this.group.add(obeliskMesh);

    // Glowing rune strips carved into the obelisk.
    this.runeMaterial = assets.material(
      new THREE.MeshBasicMaterial({
        name: 'ShrineRunes',
        color: new THREE.Color(0.3, 2.1, 2.2),
        fog: false,
      }),
    );
    const runeGeometry = assets.geometry(() => new THREE.BoxGeometry(1, 1, 1));
    const runeSpecs: [number, number, number, number, number, number, number][] = [
      [0.16, 0.05, 0.02, 0, 1.35, 0.31, 0.5],
      [0.1, 0.05, 0.02, 0.05, 1.68, 0.28, -0.6],
      [0.05, 0.24, 0.02, -0.06, 1.98, 0.26, 0.08],
      [0.12, 0.05, 0.02, 0, 1.55, -0.3, 0.3],
      [0.05, 0.05, 0.2, 0.3, 1.8, 0, 0],
    ];
    for (const [sx, sy, sz, px, py, pz, rz] of runeSpecs) {
      const rune = new THREE.Mesh(runeGeometry, this.runeMaterial);
      rune.scale.set(sx, sy, sz);
      rune.position.set(px, py, pz);
      rune.rotation.z = rz;
      this.group.add(rune);
    }

    // Levitating ember crystal above the obelisk.
    const crystalMaterial = assets.material(
      new THREE.MeshBasicMaterial({
        name: 'ShrineCrystal',
        color: new THREE.Color(0.45, 2.6, 2.5),
        fog: false,
      }),
    );
    const crystalGeometry = assets.geometry(() => {
      const g = new THREE.OctahedronGeometry(0.24, 0);
      g.scale(0.8, 1.35, 0.8);
      return g;
    });
    this.crystal = new THREE.Mesh(crystalGeometry, crystalMaterial);
    this.crystal.position.set(0, 3.0, 0);
    this.group.add(this.crystal);

    // Cold ground ring.
    this.ringMaterial = assets.material(
      new THREE.MeshBasicMaterial({
        name: 'ShrineRing',
        color: 0x5fd8cc,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    const ringGeometry = assets.geometry(() => {
      const g = new THREE.RingGeometry(1.55, 1.78, 44);
      g.rotateX(-Math.PI / 2);
      return g;
    });
    const ring = new THREE.Mesh(ringGeometry, this.ringMaterial);
    ring.position.y = 0.47;
    ring.renderOrder = 3;
    this.group.add(ring);

    this.light = new THREE.PointLight(0x6fe0d6, 9, 10, 2);
    this.light.position.set(0, 2.5, 0);
    this.group.add(this.light);

    scene.add(this.group);
    physics.addStaticCylinder(this.x, ground + 1.0, this.z, 1.3, 0.95);
  }

  update(_dt: number, elapsed: number): void {
    this.crystal.rotation.y = elapsed * 0.7;
    this.crystal.position.y = 3.0 + Math.sin(elapsed * 1.4) * 0.12;
    this.ringMaterial.opacity = 0.22 + 0.08 * Math.sin(elapsed * 1.6);
    const pulse = 0.86 + 0.1 * Math.sin(elapsed * 2.1) + 0.04 * Math.sin(elapsed * 5.3);
    this.light.intensity = 9 * pulse;
    const glow = 0.9 + 0.12 * Math.sin(elapsed * 1.4);
    this.runeMaterial.color.setRGB(0.3 * glow, 2.1 * glow, 2.2 * glow);
  }

  dispose(): void {
    this.group.removeFromParent();
  }
}
