import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { WindUniforms } from '../world/Wind';

export interface PlayerJoints {
  body: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  capePivot: THREE.Group;
  armL: THREE.Group;
  foreL: THREE.Group;
  armR: THREE.Group;
  foreR: THREE.Group;
  weapon: THREE.Group;
  legL: THREE.Group;
  shinL: THREE.Group;
  legR: THREE.Group;
  shinR: THREE.Group;
}

/**
 * Procedural hooded wanderer: a small hierarchical rig of primitives sharing
 * a handful of geometries/materials. Model forward is +Z; root origin sits at
 * the feet. All animation is applied by PlayerAnimator through the joints.
 */
export class PlayerModel {
  readonly root: THREE.Group;
  readonly joints: PlayerJoints;
  readonly baseHipsY = 0.94;

  constructor(assets: AssetManager, wind: WindUniforms) {
    const box = assets.geometry(() => new THREE.BoxGeometry(1, 1, 1));
    const sphere = assets.geometry(() => new THREE.SphereGeometry(1, 12, 8));
    const cylinder = assets.geometry(() => new THREE.CylinderGeometry(1, 1, 1, 8));
    const cone = assets.geometry(() => new THREE.ConeGeometry(1, 1, 8));

    const material = (
      name: string,
      color: number,
      metalness: number,
      roughness: number,
      extra: Partial<THREE.MeshStandardMaterialParameters> = {},
    ): THREE.MeshStandardMaterial =>
      assets.material(
        new THREE.MeshStandardMaterial({
          name,
          color,
          metalness,
          roughness,
          flatShading: true,
          envMapIntensity: 0.65,
          ...extra,
        }),
      );

    const cloth = material('PlayerCloth', 0x414a58, 0, 0.92);
    const clothDark = material('PlayerClothDark', 0x2b313b, 0, 0.95);
    const leather = material('PlayerLeather', 0x5c4430, 0, 0.78);
    const crimson = material('PlayerCrimson', 0x81332b, 0, 0.86);
    const metal = material('PlayerMetal', 0xaab4bd, 0.85, 0.34);
    const metalDark = material('PlayerMetalDark', 0x666e77, 0.8, 0.42);
    const skin = material('PlayerSkin', 0xcaa98c, 0, 0.72);
    const blade = material('PlayerBlade', 0xd9e2e8, 0.95, 0.2, {
      emissive: 0x1a0803,
      emissiveIntensity: 0.4,
    });
    const rune = material('PlayerRune', 0x2a0f07, 0.2, 0.5, {
      emissive: 0xff7a2e,
      emissiveIntensity: 3.0,
      flatShading: false,
    });

    const capeMaterial = assets.material(
      new THREE.MeshStandardMaterial({
        name: 'PlayerCape',
        color: 0x4a3842,
        roughness: 0.95,
        metalness: 0,
        side: THREE.DoubleSide,
        envMapIntensity: 0.4,
      }),
    );
    capeMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = wind.uTime;
      shader.uniforms.uWindStrength = wind.uWindStrength;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uTime;
uniform float uWindStrength;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
{
  float amt = clamp(-position.y / 1.2, 0.0, 1.0);
  amt *= amt;
  transformed.z += sin(uTime * 2.6 + position.y * 5.0 + position.x * 3.0) * 0.085 * amt * uWindStrength;
  transformed.x += sin(uTime * 1.9 + position.y * 3.5) * 0.05 * amt * uWindStrength;
}`,
        );
    };
    capeMaterial.customProgramCacheKey = () => 'player-cape';

    const capeGeometry = assets.geometry(() => {
      const g = new THREE.PlaneGeometry(0.84, 1.2, 5, 8);
      g.translate(0, -0.6, 0);
      return g;
    });

    const add = (
      parent: THREE.Object3D,
      geometry: THREE.BufferGeometry,
      mat: THREE.Material,
      sx: number,
      sy: number,
      sz: number,
      px = 0,
      py = 0,
      pz = 0,
      rx = 0,
      ry = 0,
      rz = 0,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.scale.set(sx, sy, sz);
      mesh.position.set(px, py, pz);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    const group = (parent: THREE.Object3D, x: number, y: number, z: number): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };

    this.root = new THREE.Group();
    this.root.name = 'Player';

    const body = group(this.root, 0, 0, 0);
    const hips = group(body, 0, this.baseHipsY, 0);

    // Pelvis, belt and tabard.
    add(hips, box, clothDark, 0.34, 0.2, 0.23, 0, 0.02, 0);
    add(hips, box, leather, 0.37, 0.075, 0.26, 0, 0.12, 0);
    add(hips, box, metal, 0.075, 0.075, 0.04, 0, 0.12, 0.13);
    add(hips, box, crimson, 0.19, 0.5, 0.028, 0, -0.17, 0.13, 0.06, 0, 0);

    const torso = group(hips, 0, 0.15, 0);
    add(torso, box, cloth, 0.43, 0.5, 0.26, 0, 0.26, 0);
    add(torso, box, metalDark, 0.33, 0.3, 0.055, 0, 0.3, 0.135);
    add(torso, box, metal, 0.085, 0.085, 0.03, 0, 0.31, 0.17, 0, 0, Math.PI / 4);
    add(torso, box, rune, 0.035, 0.035, 0.03, 0, 0.31, 0.18);
    // Shoulder mantle (flared collar) and pauldrons.
    add(torso, cone, clothDark, 0.37, 0.3, 0.31, 0, 0.5, -0.01, 0, 0, 0);
    add(torso, sphere, metalDark, 0.15, 0.1, 0.17, 0.32, 0.48, 0);
    add(torso, sphere, metalDark, 0.15, 0.1, 0.17, -0.32, 0.48, 0);
    add(torso, box, crimson, 0.42, 0.045, 0.27, 0, 0.505, 0);

    // Head and hood.
    const head = group(torso, 0, 0.57, 0);
    add(head, sphere, skin, 0.14, 0.155, 0.145, 0, 0.13, 0.01);
    add(head, sphere, clothDark, 0.185, 0.185, 0.195, 0, 0.16, -0.045);
    add(head, cone, clothDark, 0.155, 0.3, 0.17, 0, 0.31, -0.1, -0.4, 0, 0);
    // Hooded brow shadow + faint ember eyes.
    add(head, box, rune, 0.028, 0.018, 0.02, 0.05, 0.145, 0.15);
    add(head, box, rune, 0.028, 0.018, 0.02, -0.05, 0.145, 0.15);

    // Left arm (+X side).
    const armL = group(torso, 0.3, 0.45, 0);
    add(armL, box, cloth, 0.125, 0.34, 0.14, 0, -0.17, 0);
    const foreL = group(armL, 0, -0.34, 0);
    add(foreL, box, leather, 0.115, 0.3, 0.13, 0, -0.15, 0);
    add(foreL, box, metalDark, 0.13, 0.15, 0.145, 0, -0.24, 0);
    add(foreL, sphere, leather, 0.062, 0.072, 0.066, 0, -0.34, 0);

    // Right arm (-X side) with sword.
    const armR = group(torso, -0.3, 0.45, 0);
    add(armR, box, cloth, 0.125, 0.34, 0.14, 0, -0.17, 0);
    const foreR = group(armR, 0, -0.34, 0);
    add(foreR, box, leather, 0.115, 0.3, 0.13, 0, -0.15, 0);
    add(foreR, box, metalDark, 0.13, 0.15, 0.145, 0, -0.24, 0);
    add(foreR, sphere, leather, 0.062, 0.072, 0.066, 0, -0.34, 0);

    const weapon = group(foreR, 0, -0.33, 0.035);
    add(weapon, cylinder, leather, 0.028, 0.22, 0.028, 0, 0, 0);
    add(weapon, box, metalDark, 0.26, 0.05, 0.065, 0, 0.12, 0);
    add(weapon, box, blade, 0.095, 1.02, 0.024, 0, 0.65, 0);
    add(weapon, cone, blade, 0.056, 0.15, 0.014, 0, 1.23, 0);
    add(weapon, box, rune, 0.016, 0.86, 0.031, 0, 0.62, 0);
    add(weapon, sphere, metal, 0.05, 0.05, 0.05, 0, -0.13, 0);

    // Cape.
    const capePivot = group(torso, 0, 0.43, -0.145);
    const cape = new THREE.Mesh(capeGeometry, capeMaterial);
    cape.position.set(0, 0, -0.02);
    cape.castShadow = true;
    capePivot.add(cape);

    // Legs.
    const legL = group(hips, 0.115, 0.02, 0);
    add(legL, box, cloth, 0.165, 0.44, 0.185, 0, -0.22, 0);
    const shinL = group(legL, 0, -0.44, 0);
    add(shinL, box, leather, 0.13, 0.4, 0.15, 0, -0.2, 0);
    add(shinL, box, metalDark, 0.14, 0.12, 0.16, 0, -0.12, 0.01);
    add(shinL, box, leather, 0.145, 0.13, 0.27, 0, -0.4, 0.05);

    const legR = group(hips, -0.115, 0.02, 0);
    add(legR, box, cloth, 0.165, 0.44, 0.185, 0, -0.22, 0);
    const shinR = group(legR, 0, -0.44, 0);
    add(shinR, box, leather, 0.13, 0.4, 0.15, 0, -0.2, 0);
    add(shinR, box, metalDark, 0.14, 0.12, 0.16, 0, -0.12, 0.01);
    add(shinR, box, leather, 0.145, 0.13, 0.27, 0, -0.4, 0.05);

    // A faint ember-light carried by the wanderer keeps the silhouette readable
    // when the character walks through deep tree shadow.
    const emberLight = new THREE.PointLight(0xffc78a, 1.25, 5.5, 2);
    emberLight.position.set(0, 1.55, 0.35);
    body.add(emberLight);

    this.joints = {
      body,
      hips,
      torso,
      head,
      capePivot,
      armL,
      foreL,
      armR,
      foreR,
      weapon,
      legL,
      shinL,
      legR,
      shinR,
    };
  }

  dispose(): void {
    this.root.removeFromParent();
  }
}
