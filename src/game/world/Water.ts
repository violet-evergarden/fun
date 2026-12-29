import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem } from '../core/GameTypes';
import { lerp } from '../core/MathUtils';
import type { TerrainField } from './TerrainField';
import type { Environment } from './Environment';

const WATER_VERTEX = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldPos;

  void main() {
    vec3 p = position;
    // Gentle swell; shore damping happens in the fragment shader.
    p.y += sin(p.z * 0.55 + uTime * 1.25) * 0.03 + sin(p.x * 0.42 - uTime * 0.85) * 0.022;
    vec4 worldPos = modelMatrix * vec4(p, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const WATER_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uShallowColor;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;
  uniform vec3 uSkyColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uWaterLevel;
  uniform float uWorldHalf;
  uniform sampler2D uHeightMap;
  uniform sampler2D uNormalMap;
  uniform vec4 uRipple; // x, z, startTime, strength

  varying vec3 vWorldPos;

  float terrainHeight(vec2 xz) {
    vec2 uv = (xz + uWorldHalf) / (2.0 * uWorldHalf);
    return texture2D(uHeightMap, uv).r;
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    float depth = uWaterLevel - terrainHeight(xz);
    if (depth < -0.05) discard;

    // Two scrolling normal layers give a flowing river surface.
    vec2 flow = vec2(0.0, -1.0);
    vec3 n1 = texture2D(uNormalMap, xz * 0.075 + flow * uTime * 0.04).xyz * 2.0 - 1.0;
    vec3 n2 = texture2D(uNormalMap, xz * 0.19 + vec2(0.35, -0.94) * uTime * 0.085).xyz * 2.0 - 1.0;
    vec2 slope = n1.xy * 0.65 + n2.xy * 0.5;
    slope *= smoothstep(0.0, 0.35, depth) * 0.75 + 0.25;

    // Expanding ripple rings (footsteps in the river).
    float rt = uTime - uRipple.z;
    if (uRipple.w > 0.0 && rt >= 0.0 && rt < 2.6) {
      vec2 rd = xz - uRipple.xy;
      float rdist = length(rd);
      float wave = sin((rdist - rt * 1.5) * 6.5) * exp(-rdist * 0.75) * exp(-rt * 1.25) * smoothstep(0.0, 0.25, rt);
      slope += normalize(rd + vec2(0.0001)) * wave * 0.9 * uRipple.w;
    }

    vec3 N = normalize(vec3(slope.x, 1.0, slope.y));
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = max(dot(N, V), 0.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - ndv, 4.0);

    float depthMix = smoothstep(0.0, 1.5, depth);
    vec3 baseColor = mix(uShallowColor, uDeepColor, depthMix);

    vec3 R = reflect(-V, N);
    float ry = clamp(R.y, 0.0, 1.0);
    vec3 reflColor = mix(uHorizonColor, uSkyColor, smoothstep(0.0, 0.55, ry));

    vec3 H = normalize(normalize(uSunDir) + V);
    float ndh = max(dot(N, H), 0.0);
    float spec = pow(ndh, 260.0) * 2.4 + pow(ndh, 56.0) * 0.16 + pow(ndh, 12.0) * 0.022;

    // Shoreline foam driven by depth + scrolling noise.
    float foamNoise = texture2D(uNormalMap, xz * 0.3 + vec2(0.0, -uTime * 0.11)).a;
    float shore = 1.0 - smoothstep(0.02, 0.24, depth);
    float foam = smoothstep(0.5, 0.92, foamNoise * 0.62 + shore * 0.7) * shore;

    vec3 color = mix(baseColor, reflColor, clamp(fresnel, 0.0, 0.85));
    color += uSunColor * spec;
    color = mix(color, uFoamColor, foam * 0.55);

    float alpha = mix(0.5, 0.93, depthMix) + fresnel * 0.08 + foam * 0.15;

    float fogDist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * fogDist * fogDist);
    color = mix(color, uFogColor, fogFactor);
    alpha = mix(alpha, 0.0, fogFactor);

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** IEEE-754 float32 → float16 (used for the GPU height texture). */
export function floatToHalf(value: number): number {
  f32[0] = value;
  const x = u32[0];
  let bits = (x >> 16) & 0x8000;
  let m = (x >> 12) & 0x07ff;
  const e = (x >> 23) & 0xff;
  if (e < 103) return bits;
  if (e > 142) {
    bits |= 0x7c00;
    bits |= e === 255 ? 0 : 1;
    return bits;
  }
  if (e < 113) {
    m |= 0x0800;
    bits |= (m >> (114 - e)) + ((m >> (113 - e)) & 1);
    return bits;
  }
  bits |= ((e - 112) << 10) | (m >> 1);
  bits += m & 1;
  return bits;
}

interface Wave {
  fx: number;
  fy: number;
  amp: number;
  phase: number;
}

/** Tileable procedural water normal map (RGB = normal, A = foam noise). */
function buildWaterNormalTexture(assets: AssetManager, size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const waves: Wave[] = [
    { fx: 1, fy: 2, amp: 0.055, phase: 0.3 },
    { fx: -2, fy: 1, amp: 0.05, phase: 1.7 },
    { fx: 3, fy: 1, amp: 0.028, phase: 4.1 },
    { fx: 2, fy: -3, amp: 0.026, phase: 2.4 },
    { fx: -4, fy: 3, amp: 0.016, phase: 5.2 },
    { fx: 5, fy: 4, amp: 0.012, phase: 0.9 },
    { fx: -3, fy: -5, amp: 0.01, phase: 3.3 },
  ];
  const foamWaves: Wave[] = [
    { fx: 3, fy: 5, amp: 0.35, phase: 0.7 },
    { fx: -5, fy: 4, amp: 0.28, phase: 2.1 },
    { fx: 7, fy: -3, amp: 0.2, phase: 4.4 },
    { fx: 9, fy: 8, amp: 0.14, phase: 1.2 },
  ];
  const TAU = Math.PI * 2;
  for (let iy = 0; iy < size; iy += 1) {
    const v = iy / size;
    for (let ix = 0; ix < size; ix += 1) {
      const u = ix / size;
      let dhdu = 0;
      let dhdv = 0;
      for (const w of waves) {
        const arg = TAU * (w.fx * u + w.fy * v) + w.phase;
        const c = Math.cos(arg) * w.amp * TAU;
        dhdu += c * w.fx;
        dhdv += c * w.fy;
      }
      const k = 0.05;
      let nx = -dhdu * k;
      let ny = -dhdv * k;
      const nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;

      let foam = 0;
      for (const w of foamWaves) {
        foam += Math.sin(TAU * (w.fx * u + w.fy * v) + w.phase) * w.amp;
      }
      foam = Math.min(Math.max(foam * 0.5 + 0.5, 0), 1);

      const o = (iy * size + ix) * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      data[o + 3] = Math.round(foam * 255);
    }
  }
  return assets.dataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType, (tex) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
  });
}

function buildHeightTexture(
  assets: AssetManager,
  field: TerrainField,
  size = 256,
): THREE.DataTexture {
  const data = new Uint16Array(size * size);
  for (let iz = 0; iz < size; iz += 1) {
    const z = -field.halfSize + ((iz + 0.5) / size) * field.halfSize * 2;
    for (let ix = 0; ix < size; ix += 1) {
      const x = -field.halfSize + ((ix + 0.5) / size) * field.halfSize * 2;
      data[iz * size + ix] = floatToHalf(field.heightAt(x, z));
    }
  }
  return assets.dataTexture(data, size, size, THREE.RedFormat, THREE.HalfFloatType, (tex) => {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.flipY = false;
    tex.generateMipmaps = false;
  });
}

/**
 * River surface: a strip mesh following the river curve, shaded with a custom
 * shader (flowing normals, fresnel sky reflection, sun glints, depth-based
 * transparency and shoreline foam).
 */
export class Water implements GameSystem {
  readonly name = 'water';
  readonly mesh: THREE.Mesh;

  private readonly material: THREE.ShaderMaterial;
  private readonly ripple = new THREE.Vector4(0, 0, -100, 0);

  constructor(scene: THREE.Scene, assets: AssetManager, field: TerrainField, env: Environment) {
    const rows = 96;
    const cols = 10;
    const halfWidth = 17;
    const zStart = -field.halfSize + 5;
    const zEnd = field.halfSize - 5;
    const positions = new Float32Array((rows + 1) * (cols + 1) * 3);
    let p = 0;
    for (let r = 0; r <= rows; r += 1) {
      const z = lerp(zStart, zEnd, r / rows);
      const cx = field.riverCenterX(z);
      for (let c = 0; c <= cols; c += 1) {
        const u = c / cols;
        positions[p++] = cx + (u * 2 - 1) * halfWidth;
        positions[p++] = field.waterLevel;
        positions[p++] = z;
      }
    }
    const indices = new Uint32Array(rows * cols * 6);
    let q = 0;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const a = r * (cols + 1) + c;
        const b = a + 1;
        const d = a + cols + 1;
        const e = d + 1;
        indices[q++] = a;
        indices[q++] = d;
        indices[q++] = b;
        indices[q++] = b;
        indices[q++] = d;
        indices[q++] = e;
      }
    }

    const geometry = assets.geometry(() => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      g.setIndex(new THREE.BufferAttribute(indices, 1));
      g.computeBoundingSphere();
      return g;
    });

    const normalTexture = buildWaterNormalTexture(assets);
    const heightTexture = buildHeightTexture(assets, field);

    this.material = assets.material(
      new THREE.ShaderMaterial({
        name: 'WaterMaterial',
        vertexShader: WATER_VERTEX,
        fragmentShader: WATER_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uSunDir: { value: env.sunDirection },
          uSunColor: { value: env.sunColor.clone().multiplyScalar(1.15) },
          uShallowColor: { value: new THREE.Color(0x386e62) },
          uDeepColor: { value: new THREE.Color(0x071b21) },
          uFoamColor: { value: new THREE.Color(0xd0dfd3) },
          uSkyColor: { value: new THREE.Color(0x36566a) },
          uHorizonColor: { value: new THREE.Color(0xc08552) },
          uFogColor: { value: env.fogColor },
          uFogDensity: { value: env.fogDensity },
          uWaterLevel: { value: field.waterLevel },
          uWorldHalf: { value: field.halfSize },
          uHeightMap: { value: heightTexture },
          uNormalMap: { value: normalTexture },
          uRipple: { value: this.ripple },
        },
        transparent: true,
        depthWrite: false,
        fog: false,
      }),
    );

    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.name = 'River';
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    scene.add(mesh);
    this.mesh = mesh;
  }

  /** Spawn an expanding ripple ring at a world position (footsteps in water). */
  triggerRipple(x: number, z: number, elapsed: number, strength = 1): void {
    this.ripple.set(x, z, elapsed, strength);
  }

  update(_dt: number, elapsed: number): void {
    this.material.uniforms.uTime.value = elapsed;
  }

  dispose(): void {
    this.mesh.removeFromParent();
  }
}
