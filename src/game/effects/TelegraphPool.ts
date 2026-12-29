import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import { clamp } from '../core/MathUtils';

export interface TelegraphSpec {
  x: number;
  y: number;
  z: number;
  yaw: number;
  range: number;
  halfAngle: number;
  inner?: number;
  duration: number;
}

const SLOTS = 8;

const TELEGRAPH_VERTEX = /* glsl */ `
  attribute vec2 aPolar; // x: angle fraction (-1..1), y: radial fraction (0..1)
  uniform float uHalfAngle;
  uniform float uInner;
  uniform float uRange;
  varying vec2 vPolar;

  void main() {
    vPolar = aPolar;
    float angle = aPolar.x * uHalfAngle;
    float r = mix(uInner, uRange, aPolar.y);
    vec3 p = vec3(sin(angle) * r, 0.0, cos(angle) * r);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const TELEGRAPH_FRAGMENT = /* glsl */ `
  uniform float uProgress;
  uniform float uFlash;
  uniform float uFade;
  uniform vec3 uColor;
  varying vec2 vPolar;

  void main() {
    float side = smoothstep(0.955, 1.0, abs(vPolar.x));
    float outer = smoothstep(0.95, 1.0, vPolar.y);
    float inner = 1.0 - smoothstep(0.0, 0.05, vPolar.y);
    float border = max(max(side, outer), inner);
    // Fill sweeps outward as the windup completes.
    float fill = 1.0 - smoothstep(uProgress - 0.025, uProgress + 0.025, vPolar.y);
    float alpha = (border * 0.95 + fill * 0.3 + uFlash * 1.0) * uFade;
    if (alpha < 0.008) discard;
    vec3 color = uColor * (1.15 + uFlash * 1.8 + border * 0.75);
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface TelegraphSlot {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  duration: number;
  flashing: boolean;
  flashAge: number;
  fade: number;
}

/**
 * Ground attack warnings: a sector decal matching the enemy's exact hit area.
 * A border appears at windup start, the inner fill sweeps outward over the
 * windup duration, and a bright flash plays on the strike frame.
 */
export class TelegraphPool {
  private readonly slots: TelegraphSlot[] = [];

  constructor(scene: THREE.Scene, assets: AssetManager) {
    const geometry = assets.geometry(() => {
      const angleSegments = 22;
      const radialSegments = 4;
      const positions: number[] = [];
      const polar: number[] = [];
      const indices: number[] = [];
      for (let r = 0; r <= radialSegments; r += 1) {
        const radialT = r / radialSegments;
        for (let a = 0; a <= angleSegments; a += 1) {
          const angleT = (a / angleSegments) * 2 - 1;
          positions.push(0, 0, 0);
          polar.push(angleT, radialT);
        }
      }
      const stride = angleSegments + 1;
      for (let r = 0; r < radialSegments; r += 1) {
        for (let a = 0; a < angleSegments; a += 1) {
          const i0 = r * stride + a;
          const i1 = i0 + 1;
          const i2 = i0 + stride;
          const i3 = i2 + 1;
          indices.push(i0, i2, i1, i1, i2, i3);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('aPolar', new THREE.Float32BufferAttribute(polar, 2));
      g.setIndex(indices);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 6);
      return g;
    });

    for (let i = 0; i < SLOTS; i += 1) {
      const material = assets.material(
        new THREE.ShaderMaterial({
          name: 'TelegraphMaterial',
          vertexShader: TELEGRAPH_VERTEX,
          fragmentShader: TELEGRAPH_FRAGMENT,
          uniforms: {
            uHalfAngle: { value: 1.0 },
            uInner: { value: 0.4 },
            uRange: { value: 2.5 },
            uProgress: { value: 0 },
            uFlash: { value: 0 },
            uFade: { value: 0 },
            uColor: { value: new THREE.Color(0xff3b22) },
          },
          transparent: true,
          depthWrite: false,
          depthTest: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          fog: false,
        }),
      );
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'Telegraph';
      mesh.visible = false;
      mesh.frustumCulled = false;
      // Depth test is off so dense grass never hides the warning decal.
      mesh.renderOrder = 7;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      this.slots.push({
        mesh,
        material,
        active: false,
        age: 0,
        duration: 0,
        flashing: false,
        flashAge: 0,
        fade: 0,
      });
    }
  }

  get activeCount(): number {
    let count = 0;
    for (const slot of this.slots) if (slot.active) count += 1;
    return count;
  }

  show(spec: TelegraphSpec): number {
    let index = this.slots.findIndex((s) => !s.active);
    if (index < 0) {
      // Recycle the oldest active telegraph.
      let oldest = 0;
      for (let i = 1; i < this.slots.length; i += 1) {
        if (this.slots[i].age > this.slots[oldest].age) oldest = i;
      }
      index = oldest;
    }
    const slot = this.slots[index];
    const u = slot.material.uniforms;
    u.uHalfAngle.value = spec.halfAngle;
    u.uInner.value = spec.inner ?? 0.4;
    u.uRange.value = spec.range;
    u.uProgress.value = 0;
    u.uFlash.value = 0;
    u.uFade.value = 0;
    slot.active = true;
    slot.age = 0;
    slot.duration = spec.duration;
    slot.flashing = false;
    slot.flashAge = 0;
    slot.fade = 0;
    this.place(index, spec.x, spec.y, spec.z, spec.yaw);
    slot.mesh.visible = true;
    return index;
  }

  /** Follow the enemy while it turns during the windup. */
  place(handle: number, x: number, y: number, z: number, yaw: number): void {
    const slot = this.slots[handle];
    if (!slot) return;
    slot.mesh.position.set(x, y + 0.08, z);
    slot.mesh.rotation.set(0, yaw, 0);
    slot.mesh.updateMatrix();
  }

  /** Bright flash + quick fade on the strike frame. */
  flash(handle: number): void {
    const slot = this.slots[handle];
    if (!slot || !slot.active) return;
    slot.flashing = true;
    slot.flashAge = 0;
    slot.material.uniforms.uFlash.value = 1;
  }

  cancel(handle: number): void {
    const slot = this.slots[handle];
    if (!slot) return;
    slot.active = false;
    slot.mesh.visible = false;
  }

  update(dt: number): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;
      slot.age += dt;
      const u = slot.material.uniforms;
      if (slot.flashing) {
        slot.flashAge += dt;
        const k = 1 - slot.flashAge / 0.2;
        u.uFlash.value = Math.max(0, k);
        u.uFade.value = clamp(1 - slot.flashAge / 0.2, 0, 1);
        if (slot.flashAge >= 0.2) {
          slot.active = false;
          slot.mesh.visible = false;
        }
        continue;
      }
      slot.fade = Math.min(1, slot.fade + dt * 22);
      u.uFade.value = slot.fade * 0.95;
      u.uProgress.value = clamp(slot.age / Math.max(0.05, slot.duration), 0, 1);
      if (slot.age >= slot.duration + 0.08) {
        slot.active = false;
        slot.mesh.visible = false;
      }
    }
  }

  dispose(): void {
    for (const slot of this.slots) slot.mesh.removeFromParent();
  }
}
