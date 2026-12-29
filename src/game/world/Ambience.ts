import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem } from '../core/GameTypes';
import { TAU } from '../core/MathUtils';
import { mulberry32 } from '../core/Noise';
import type { TerrainField } from './TerrainField';
import type { Environment } from './Environment';
import { PLAYABLE_RADIUS } from './Layout';

const FIREFLY_VERTEX = /* glsl */ `
  attribute float aSeed;
  attribute float aSize;
  uniform float uTime;
  uniform float uPointScale;
  varying float vGlow;

  void main() {
    vec3 p = position;
    float t = uTime * 0.33 + aSeed * 43.0;
    p.x += sin(t * 0.9 + aSeed * 19.0) * 1.7;
    p.y += sin(t * 1.4 + aSeed * 7.0) * 0.5;
    p.z += cos(t * 0.75 + aSeed * 13.0) * 1.7;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float dist = -mv.z;
    float pulse = 0.5 + 0.5 * sin(uTime * (1.2 + aSeed * 1.8) + aSeed * 31.0);
    vGlow = (0.3 + 0.7 * pulse * pulse) * smoothstep(95.0, 48.0, dist);
    gl_PointSize = clamp(aSize * uPointScale / max(dist, 0.1), 1.0, 46.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const FIREFLY_FRAGMENT = /* glsl */ `
  varying float vGlow;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    float core = smoothstep(0.5, 0.0, d);
    float a = core * core * vGlow;
    if (a < 0.01) discard;
    vec3 col = mix(vec3(0.7, 1.0, 0.42), vec3(1.0, 0.92, 0.55), vGlow);
    gl_FragColor = vec4(col * 1.6, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const MIST_VERTEX = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying float vFade;
  varying float vSeed;

  void main() {
    vUv = uv;
    vSeed = 0.0;
    vec4 world = modelMatrix * vec4(position, 1.0);
    #ifdef USE_INSTANCING
      vec4 instanced = instanceMatrix * vec4(position, 1.0);
      vSeed = fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.217);
      world = modelMatrix * instanced;
    #endif
    world.x += sin(uTime * 0.06 + vSeed * 21.0) * 2.6;
    world.z += cos(uTime * 0.05 + vSeed * 17.0) * 2.0;
    vec4 mv = viewMatrix * world;
    vFade = smoothstep(130.0, 52.0, -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

const MIST_FRAGMENT = /* glsl */ `
  uniform sampler2D uMistMap;
  uniform float uTime;
  uniform vec3 uColor;
  uniform vec3 uColorWarm;
  varying vec2 vUv;
  varying float vFade;
  varying float vSeed;

  void main() {
    vec2 uv = vUv + vec2(uTime * 0.011 + vSeed * 3.0, uTime * 0.004 + vSeed);
    float a = texture2D(uMistMap, uv).a;
    float edge = smoothstep(0.0, 0.24, vUv.x) * smoothstep(1.0, 0.76, vUv.x)
      * smoothstep(0.0, 0.26, vUv.y) * smoothstep(1.0, 0.74, vUv.y);
    float alpha = a * edge * 0.55 * vFade;
    if (alpha < 0.004) discard;
    vec3 col = mix(uColor, uColorWarm, a * 0.4);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Atmospheric ambience: drifting fireflies (GPU-animated points) and low
 * river mist sheets (instanced horizontal quads with scrolling noise).
 */
export class Ambience implements GameSystem {
  readonly name = 'ambience';

  private readonly fireflyMaterial: THREE.ShaderMaterial;
  private readonly mistMaterial: THREE.ShaderMaterial;
  private readonly points: THREE.Points;
  private readonly mist: THREE.InstancedMesh;

  constructor(
    scene: THREE.Scene,
    assets: AssetManager,
    field: TerrainField,
    env: Environment,
    pointScale: { value: number },
  ) {
    // ---- Fireflies ----
    const count = 150;
    const rng = mulberry32(600613);
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const angle = rng() * TAU;
      const radius = Math.sqrt(rng()) * (PLAYABLE_RADIUS - 4);
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      const ground = Math.max(field.heightAt(x, z), field.waterLevel);
      positions[i * 3] = x;
      positions[i * 3 + 1] = ground + 0.7 + rng() * 2.4;
      positions[i * 3 + 2] = z;
      seeds[i] = rng();
      sizes[i] = 0.06 + rng() * 0.08;
    }
    const fireflyGeometry = assets.geometry(() => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
      g.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      g.computeBoundingSphere();
      return g;
    });
    this.fireflyMaterial = assets.material(
      new THREE.ShaderMaterial({
        name: 'FireflyMaterial',
        vertexShader: FIREFLY_VERTEX,
        fragmentShader: FIREFLY_FRAGMENT,
        uniforms: { uTime: { value: 0 }, uPointScale: pointScale },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    this.points = new THREE.Points(fireflyGeometry, this.fireflyMaterial);
    this.points.name = 'Fireflies';
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);

    // ---- River mist ----
    const mistMap = assets.canvasTexture(
      128,
      128,
      (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        const mrng = mulberry32(31337);
        for (let i = 0; i < 26; i += 1) {
          const x = mrng() * w;
          const y = mrng() * h;
          const r = 12 + mrng() * 26;
          const alpha = 0.1 + mrng() * 0.18;
          for (const ox of [-w, 0, w]) {
            for (const oy of [-h, 0, h]) {
              const grad = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
              grad.addColorStop(0, `rgba(255,255,255,${alpha})`);
              grad.addColorStop(1, 'rgba(255,255,255,0)');
              ctx.fillStyle = grad;
              ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
            }
          }
        }
      },
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
      },
    );

    this.mistMaterial = assets.material(
      new THREE.ShaderMaterial({
        name: 'MistMaterial',
        vertexShader: MIST_VERTEX,
        fragmentShader: MIST_FRAGMENT,
        uniforms: {
          uMistMap: { value: mistMap },
          uTime: { value: 0 },
          uColor: { value: env.fogColor.clone().lerp(new THREE.Color(0x6d8a86), 0.35) },
          uColorWarm: { value: new THREE.Color(0x9a7c5c) },
        },
        transparent: true,
        depthWrite: false,
        fog: false,
      }),
    );

    const mistGeometry = assets.geometry(() => new THREE.PlaneGeometry(1, 1));
    const items: { x: number; y: number; z: number; sx: number; sz: number; yaw: number }[] = [];
    const mrng = mulberry32(90021);
    for (let z = -60; z <= 60; z += 9.5) {
      const cx = field.riverCenterX(z);
      const slope = field.riverSlopeX(z);
      items.push({
        x: cx + (mrng() - 0.5) * 7,
        y: field.waterLevel + 0.55 + mrng() * 0.55,
        z: z + (mrng() - 0.5) * 4,
        sx: 26 + mrng() * 12,
        sz: 11 + mrng() * 5,
        yaw: Math.atan2(-1, slope) + (mrng() - 0.5) * 0.4,
      });
    }
    // A few low sheets in forest clearings.
    for (let i = 0; i < 5; i += 1) {
      const x = field.spawnX + (mrng() - 0.5) * 42;
      const z = field.spawnZ + (mrng() - 0.5) * 42;
      items.push({
        x,
        y: Math.max(field.heightAt(x, z), field.waterLevel) + 0.7 + mrng() * 0.4,
        z,
        sx: 20 + mrng() * 8,
        sz: 9 + mrng() * 4,
        yaw: mrng() * Math.PI,
      });
    }

    const mist = new THREE.InstancedMesh(mistGeometry, this.mistMaterial, items.length);
    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();
    items.forEach((it, i) => {
      pos.set(it.x, it.y, it.z);
      euler.set(-Math.PI / 2, it.yaw, 0, 'YXZ');
      quat.setFromEuler(euler);
      scale.set(it.sx, it.sz, 1);
      matrix.compose(pos, quat, scale);
      mist.setMatrixAt(i, matrix);
    });
    mist.instanceMatrix.needsUpdate = true;
    mist.computeBoundingSphere();
    mist.frustumCulled = false;
    mist.renderOrder = 3;
    mist.matrixAutoUpdate = false;
    mist.name = 'RiverMist';
    scene.add(mist);
    this.mist = mist;
  }

  update(_dt: number, elapsed: number): void {
    this.fireflyMaterial.uniforms.uTime.value = elapsed;
    this.mistMaterial.uniforms.uTime.value = elapsed;
  }

  dispose(): void {
    this.points.removeFromParent();
    this.mist.removeFromParent();
  }
}
