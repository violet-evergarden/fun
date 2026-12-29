import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { TerrainField } from '../world/TerrainField';

const MAX_MARKERS = 40;
const MARKER_SPACING = 1.65;

const MARKER_VERTEX = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec3 p = position;
    float phase = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.9;
    float breathe = 1.0 + 0.14 * sin(uTime * 3.0 + phase);
    p.xz *= breathe;
    vec4 worldPos = modelMatrix * instanceMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const MARKER_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    vec2 c = vUv - 0.5;
    float d = length(c);
    float ring = smoothstep(0.36, 0.31, d) * smoothstep(0.17, 0.27, d);
    float core = smoothstep(0.11, 0.0, d) * 0.6;
    float pulse = 0.72 + 0.28 * sin(uTime * 3.4);
    float alpha = (ring + core) * pulse;
    if (alpha < 0.012) discard;
    gl_FragColor = vec4(uColor * (1.1 + core * 0.9), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Ground path preview: a single InstancedMesh of additive ember rings sampled
 * evenly along the current navigation path (1 draw call, no per-frame alloc).
 */
export class PathMarkers {
  private readonly mesh: THREE.InstancedMesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly field: TerrainField;
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();

  constructor(scene: THREE.Scene, assets: AssetManager, field: TerrainField) {
    this.field = field;
    const geometry = assets.geometry(() => {
      const g = new THREE.PlaneGeometry(1, 1);
      g.rotateX(-Math.PI / 2);
      return g;
    });
    this.material = assets.material(
      new THREE.ShaderMaterial({
        name: 'PathMarkerMaterial',
        vertexShader: MARKER_VERTEX,
        fragmentShader: MARKER_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(0xffc27a) },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    const mesh = new THREE.InstancedMesh(geometry, this.material, MAX_MARKERS);
    mesh.name = 'PathMarkers';
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    this.mesh = mesh;
  }

  /** Rebuild markers along `points` starting at (startX, startZ). */
  setPath(points: { x: number; z: number }[], startX: number, startZ: number): void {
    if (points.length === 0) {
      this.clear();
      return;
    }
    // Polyline including the current player position.
    const xs: number[] = [startX];
    const zs: number[] = [startZ];
    for (const p of points) {
      xs.push(p.x);
      zs.push(p.z);
    }
    const segLengths: number[] = [];
    let total = 0;
    for (let i = 1; i < xs.length; i += 1) {
      const len = Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
      segLengths.push(len);
      total += len;
    }
    if (total < 0.2) {
      this.clear();
      return;
    }
    const step = Math.max(MARKER_SPACING, total / (MAX_MARKERS - 1));
    const firstAt = Math.min(1.0, total * 0.5);
    let count = 0;
    let seg = 0;
    let segStart = 0;
    for (let s = firstAt; s <= total + 1e-4 && count < MAX_MARKERS; s += step) {
      while (seg < segLengths.length - 1 && s > segStart + segLengths[seg]) {
        segStart += segLengths[seg];
        seg += 1;
      }
      const t = segLengths[seg] > 1e-5 ? (s - segStart) / segLengths[seg] : 0;
      const x = xs[seg] + (xs[seg + 1] - xs[seg]) * t;
      const z = zs[seg] + (zs[seg + 1] - zs[seg]) * t;
      const y = this.field.heightAt(x, z) + 0.16;
      const isLast = s + step > total;
      const size = isLast ? 0.85 : 0.58;
      this.position.set(x, y, z);
      this.scale.set(size, 1, size);
      this.matrix.compose(this.position, this.quaternion, this.scale);
      this.mesh.setMatrixAt(count, this.matrix);
      count += 1;
    }
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    if (this.mesh.count !== 0) this.mesh.count = 0;
  }

  update(elapsed: number): void {
    this.material.uniforms.uTime.value = elapsed;
  }

  dispose(): void {
    this.mesh.removeFromParent();
  }
}
