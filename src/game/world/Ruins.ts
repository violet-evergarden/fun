import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem } from '../core/GameTypes';
import { clamp, smoothstep } from '../core/MathUtils';
import { mulberry32, noise3D } from '../core/Noise';
import type { TerrainField } from './TerrainField';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Effects } from '../effects/Effects';
import { RUINS_CENTER } from './Layout';
import { finalizePart, makeTrunk } from './FloraGeometry';

const MOSS = new THREE.Color(0x647446);
const DEG = Math.PI / 180;

const FLAME_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FLAME_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uPhase;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.02 + vec2(13.7, 7.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 uv = vUv;
    float t = uTime * 1.9 + uPhase;
    float n = fbm(vec2(uv.x * 2.4 + uPhase, uv.y * 2.6 - t * 0.9));
    float n2 = fbm(vec2(uv.x * 5.0 - uPhase, uv.y * 6.0 - t * 1.7));

    float width = mix(0.44, 0.05, smoothstep(0.0, 1.0, uv.y));
    float sway = (n - 0.5) * 0.55 * uv.y;
    float dist = abs(uv.x - 0.5 + sway);
    float body = 1.0 - smoothstep(0.0, width, dist);
    float flicker = smoothstep(0.22, 0.78, n2 + 0.28);
    float vertical = smoothstep(0.0, 0.1, uv.y)
      * (1.0 - smoothstep(0.5, 1.0, uv.y + (n - 0.5) * 0.35));
    float a = body * vertical * flicker;
    if (a < 0.012) discard;

    vec3 hot = vec3(1.0, 0.74, 0.32);
    vec3 warm = vec3(0.95, 0.34, 0.07);
    vec3 cool = vec3(0.36, 0.06, 0.015);
    vec3 col = mix(warm, hot, smoothstep(0.15, 0.75, body * vertical));
    col = mix(cool, col, smoothstep(0.0, 0.35, body));
    gl_FragColor = vec4(col * (0.95 + 0.55 * a), clamp(a * 0.92, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface Brazier {
  light: THREE.PointLight;
  flameMaterial: THREE.ShaderMaterial;
  ringMaterial: THREE.MeshBasicMaterial;
  x: number;
  y: number;
  z: number;
  phase: number;
  emberTimer: number;
}

function stoneShader(
  base: number,
  height: number,
): (y: number, ny: number, out: THREE.Color) => void {
  return (y, ny, out) => {
    out.set(base).multiplyScalar(0.7 + 0.4 * clamp((y + 1) / (height + 1), 0, 1));
    if (ny > 0.22) out.lerp(MOSS, smoothstep(0.22, 0.82, ny) * 0.55);
  };
}

function buildMonolith(
  width: number,
  height: number,
  depth: number,
  seed: number,
  broken: boolean,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(width, height, depth, 3, 7, 2);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const t = (y + height / 2) / height;
    const taper = 1 - 0.17 * t;
    const n = noise3D(x * 1.5 + seed * 3.1, y * 1.4 + seed, z * 1.5 - seed * 2.3, seed);
    const n2 = noise3D(z * 1.7 + seed, y * 1.3, x * 1.4, seed + 7);
    const edge = Math.abs(x) > width * 0.22 ? 0.7 : 0.3;
    x = x * taper + (n - 0.5) * 0.18 * edge;
    z = z * taper + (n2 - 0.5) * 0.14;
    if (broken && t > 0.5) y -= (t - 0.5) * height * 0.62 * (0.35 + 0.65 * n);
    pos.setXYZ(i, x, y, z);
  }
  g.translate(0, height / 2, 0);
  const part = finalizePart(g, stoneShader(0x929086, height), { base: 0, tip: 0, ref: 1 });
  return part;
}

/**
 * Ancient stone circle near the spawn: weathered monoliths, a fallen slab and
 * two flickering braziers. The braziers are the scene's dynamic point lights;
 * they also spawn rising embers through the shared particle pool.
 */
export class Ruins implements GameSystem {
  readonly name = 'ruins';
  readonly summary: { x: number; z: number; kind: 'pillar' | 'brazier' }[] = [];

  private readonly braziers: Brazier[] = [];
  private readonly meshes: THREE.Object3D[] = [];
  private readonly effects: Effects;
  private readonly rng = mulberry32(202601);
  private readonly stoneMaterial: THREE.MeshStandardMaterial;
  private readonly flameGeometry: THREE.BufferGeometry;

  constructor(
    scene: THREE.Scene,
    assets: AssetManager,
    field: TerrainField,
    physics: PhysicsWorld,
    effects: Effects,
  ) {
    this.effects = effects;
    this.stoneMaterial = assets.material(
      new THREE.MeshStandardMaterial({
        name: 'RuinStoneMaterial',
        vertexColors: true,
        flatShading: true,
        roughness: 0.96,
        metalness: 0,
        side: THREE.DoubleSide,
        envMapIntensity: 0.25,
      }),
    );

    // Two crossed quads for the brazier flame.
    const flameA = new THREE.PlaneGeometry(1.15, 1.85, 1, 1);
    flameA.translate(0, 0.925, 0);
    const flameB = flameA.clone();
    flameB.rotateY(Math.PI / 2);
    const flameMerged = mergeGeometries([flameA.toNonIndexed(), flameB.toNonIndexed()], false);
    flameA.dispose();
    flameB.dispose();
    if (!flameMerged) throw new Error('Failed to build brazier flame geometry');
    this.flameGeometry = assets.track(flameMerged);

    this.buildStoneCircle(scene, assets, field, physics);
    this.buildBrazier(
      scene,
      assets,
      field,
      physics,
      RUINS_CENTER.x + 0.15,
      RUINS_CENTER.z - 0.1,
      0.0,
    );
    this.buildBrazier(scene, assets, field, physics, -11.0, 2.7, 2.3);
  }

  private buildStoneCircle(
    scene: THREE.Scene,
    assets: AssetManager,
    field: TerrainField,
    physics: PhysicsWorld,
  ): void {
    const cx = RUINS_CENTER.x;
    const cz = RUINS_CENTER.z;
    const rng = mulberry32(4711);
    const defs = [
      { angle: 12, radius: 4.15, w: 1.0, h: 3.7, d: 0.72, broken: false },
      { angle: 68, radius: 4.05, w: 1.15, h: 2.7, d: 0.78, broken: false },
      { angle: 205, radius: 4.1, w: 1.05, h: 4.2, d: 0.74, broken: false },
      { angle: 256, radius: 4.0, w: 0.95, h: 3.05, d: 0.7, broken: false },
      { angle: 310, radius: 4.1, w: 1.1, h: 2.35, d: 0.76, broken: true },
      { angle: 340, radius: 4.2, w: 0.9, h: 3.3, d: 0.66, broken: false },
    ];
    for (let i = 0; i < defs.length; i += 1) {
      const def = defs[i];
      const a = def.angle * DEG;
      const x = cx + Math.cos(a) * def.radius;
      const z = cz + Math.sin(a) * def.radius;
      const h = field.heightAt(x, z);
      const geometry = assets.track(buildMonolith(def.w, def.h, def.d, 11 + i * 7, def.broken));
      const mesh = new THREE.Mesh(geometry, this.stoneMaterial);
      mesh.position.set(x, h - 0.28, z);
      mesh.rotation.y = Math.atan2(cx - x, cz - z) + (rng() - 0.5) * 0.35;
      mesh.rotation.z = (rng() - 0.5) * 0.07;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
      mesh.name = 'Monolith';
      scene.add(mesh);
      this.meshes.push(mesh);

      physics.addStaticCylinder(x, h + def.h * 0.42, z, def.h * 0.5, Math.max(def.w, def.d) * 0.56);
      this.summary.push({ x, z, kind: 'pillar' });
    }

    // Fallen slab resting on the plaza.
    const slabGeo = assets.track(buildMonolith(2.4, 0.52, 1.05, 91, false));
    slabGeo.rotateZ(Math.PI / 2 - 0.08);
    slabGeo.rotateY(0.7);
    const slab = new THREE.Mesh(slabGeo, this.stoneMaterial);
    const sx = cx + 2.9;
    const sz = cz + 2.0;
    const sh = field.heightAt(sx, sz);
    slab.position.set(sx, sh - 0.12, sz);
    slab.castShadow = true;
    slab.receiveShadow = true;
    slab.updateMatrix();
    slab.matrixAutoUpdate = false;
    slab.name = 'FallenSlab';
    scene.add(slab);
    this.meshes.push(slab);
    physics.addStaticCuboid(sx, sh + 0.12, sz, 1.15, 0.26, 0.4, 0.7);
  }

  private buildBrazier(
    scene: THREE.Scene,
    assets: AssetManager,
    field: TerrainField,
    physics: PhysicsWorld,
    x: number,
    z: number,
    phase: number,
  ): void {
    const ground = field.heightAt(x, z);
    const group = new THREE.Group();
    group.position.set(x, ground - 0.1, z);
    group.name = 'Brazier';

    const pedestal = assets.geometry(() => {
      const part = finalizePart(makeTrunk(0.66, 0.88, 0.96, 8, 2), stoneShader(0x87857c, 1.2), {
        base: 0,
        tip: 0,
        ref: 1,
      });
      return part;
    });
    const pedestalMesh = new THREE.Mesh(pedestal, this.stoneMaterial);
    pedestalMesh.castShadow = true;
    pedestalMesh.receiveShadow = true;
    group.add(pedestalMesh);

    const bowlProfile = [
      new THREE.Vector2(0.06, 0.86),
      new THREE.Vector2(0.42, 0.88),
      new THREE.Vector2(0.72, 1.04),
      new THREE.Vector2(0.87, 1.28),
      new THREE.Vector2(0.8, 1.37),
      new THREE.Vector2(0.67, 1.31),
      new THREE.Vector2(0.5, 1.12),
      new THREE.Vector2(0.22, 1.02),
      new THREE.Vector2(0.06, 1.02),
    ];
    const bowl = assets.geometry(() => {
      const g = new THREE.LatheGeometry(bowlProfile, 14);
      return finalizePart(g, stoneShader(0x7e7c74, 1.6), { base: 0, tip: 0, ref: 1 });
    });
    const bowlMesh = new THREE.Mesh(bowl, this.stoneMaterial);
    bowlMesh.castShadow = true;
    bowlMesh.receiveShadow = true;
    group.add(bowlMesh);

    const coalMaterial = assets.material(
      new THREE.MeshStandardMaterial({
        name: 'BrazierCoals',
        color: 0x1a0c07,
        emissive: 0xff5a1e,
        emissiveIntensity: 1.6,
        roughness: 1,
        metalness: 0,
      }),
    );
    const coalGeometry = assets.geometry(() => {
      const g = new THREE.CircleGeometry(0.6, 12);
      g.rotateX(-Math.PI / 2);
      return g;
    });
    const coals = new THREE.Mesh(coalGeometry, coalMaterial);
    coals.position.y = 1.2;
    group.add(coals);

    const flameMaterial = assets.material(
      new THREE.ShaderMaterial({
        name: 'FlameMaterial',
        vertexShader: FLAME_VERTEX,
        fragmentShader: FLAME_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: phase },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    const flame = new THREE.Mesh(this.flameGeometry, flameMaterial);
    flame.position.y = 1.2;
    flame.frustumCulled = false;
    flame.renderOrder = 4;
    group.add(flame);

    const ringMaterial = assets.material(
      new THREE.MeshBasicMaterial({
        name: 'BrazierRing',
        color: 0xff7a30,
        transparent: true,
        opacity: 0.13,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    const ringGeometry = assets.geometry(() => {
      const g = new THREE.RingGeometry(1.62, 1.8, 40);
      g.rotateX(-Math.PI / 2);
      return g;
    });
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.position.y = 0.16;
    ring.renderOrder = 3;
    group.add(ring);

    const light = new THREE.PointLight(0xffa35a, 22, 20, 2);
    light.position.set(0, 1.95, 0);
    group.add(light);

    scene.add(group);
    this.meshes.push(group);

    physics.addStaticCylinder(x, ground + 0.7, z, 0.8, 0.72);
    this.braziers.push({
      light,
      flameMaterial,
      ringMaterial,
      x,
      y: ground + 1.5,
      z,
      phase,
      emberTimer: 0,
    });
    this.summary.push({ x, z, kind: 'brazier' });
  }

  update(dt: number, elapsed: number): void {
    for (const b of this.braziers) {
      b.flameMaterial.uniforms.uTime.value = elapsed;
      const flicker =
        0.86 +
        0.1 * Math.sin(elapsed * 11.0 + b.phase) +
        0.06 * Math.sin(elapsed * 23.7 + b.phase * 2.1) +
        0.05 * Math.sin(elapsed * 5.3 + b.phase * 0.7);
      b.light.intensity = 22 * flicker;
      b.light.position.x = Math.sin(elapsed * 7.3 + b.phase) * 0.05;
      b.light.position.z = Math.cos(elapsed * 6.1 + b.phase) * 0.05;
      b.ringMaterial.opacity = 0.11 + 0.035 * Math.sin(elapsed * 1.7 + b.phase);

      b.emberTimer -= dt;
      let guard = 0;
      while (b.emberTimer <= 0 && guard < 4) {
        guard += 1;
        b.emberTimer += 0.1 + this.rng() * 0.09;
        this.effects.embers.spawn(
          b.x + (this.rng() - 0.5) * 0.55,
          b.y + 0.25 + this.rng() * 0.3,
          b.z + (this.rng() - 0.5) * 0.55,
          (this.rng() - 0.5) * 0.6,
          0.7 + this.rng() * 1.1,
          (this.rng() - 0.5) * 0.6,
          1.0 + this.rng() * 1.1,
          0.06 + this.rng() * 0.06,
          1.9,
          0.72,
          0.2,
          0.22,
          0.7,
          -0.4,
        );
      }
    }
  }

  dispose(): void {
    for (const m of this.meshes) m.removeFromParent();
  }
}
