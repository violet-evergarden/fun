import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem, Vec3Like } from '../core/GameTypes';
import { clamp, TAU } from '../core/MathUtils';
import { mulberry32 } from '../core/Noise';
import { TelegraphPool } from './TelegraphPool';

interface ParticlePoolOptions {
  capacity: number;
  additive: boolean;
  pointScale: { value: number };
}

const PARTICLE_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uPointScale;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uPointScale / max(-mv.z, 0.1), 0.0, 180.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const PARTICLE_FRAGMENT = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    float a = smoothstep(0.5, 0.08, d) * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Fixed-capacity CPU particle pool rendered as a single Points draw call. */
export class ParticlePool {
  readonly points: THREE.Points;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly capacity: number;

  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly velocities: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly gravity: Float32Array;
  private readonly drag: Float32Array;
  private readonly baseSize: Float32Array;
  private readonly grow: Float32Array;
  private count = 0;

  constructor(scene: THREE.Scene, assets: AssetManager, options: ParticlePoolOptions) {
    this.capacity = options.capacity;
    const cap = options.capacity;
    this.positions = new Float32Array(cap * 3);
    this.colors = new Float32Array(cap * 3);
    this.sizes = new Float32Array(cap);
    this.alphas = new Float32Array(cap);
    this.velocities = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap);
    this.gravity = new Float32Array(cap);
    this.drag = new Float32Array(cap);
    this.baseSize = new Float32Array(cap);
    this.grow = new Float32Array(cap);

    this.geometry = assets.geometry(() => {
      const g = new THREE.BufferGeometry();
      g.setAttribute(
        'position',
        new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage),
      );
      g.setAttribute(
        'aColor',
        new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage),
      );
      g.setAttribute(
        'aSize',
        new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage),
      );
      g.setAttribute(
        'aAlpha',
        new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage),
      );
      g.setDrawRange(0, 0);
      return g;
    });

    this.material = assets.material(
      new THREE.ShaderMaterial({
        name: options.additive ? 'EmberParticles' : 'DustParticles',
        vertexShader: PARTICLE_VERTEX,
        fragmentShader: PARTICLE_FRAGMENT,
        uniforms: { uPointScale: options.pointScale },
        transparent: true,
        depthWrite: false,
        blending: options.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        fog: false,
      }),
    );

    const points = new THREE.Points(this.geometry, this.material);
    points.name = options.additive ? 'EmberPool' : 'DustPool';
    points.frustumCulled = false;
    points.renderOrder = 6;
    points.matrixAutoUpdate = false;
    scene.add(points);
    this.points = points;
  }

  spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    r: number,
    g: number,
    b: number,
    gravity = 0,
    drag = 1,
    grow = 0.5,
  ): void {
    if (this.count >= this.capacity) return;
    const i = this.count;
    this.count += 1;
    this.positions[i * 3] = x;
    this.positions[i * 3 + 1] = y;
    this.positions[i * 3 + 2] = z;
    this.velocities[i * 3] = vx;
    this.velocities[i * 3 + 1] = vy;
    this.velocities[i * 3 + 2] = vz;
    this.colors[i * 3] = r;
    this.colors[i * 3 + 1] = g;
    this.colors[i * 3 + 2] = b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.baseSize[i] = size;
    this.sizes[i] = size;
    this.alphas[i] = 0;
    this.gravity[i] = gravity;
    this.drag[i] = drag;
    this.grow[i] = grow;
  }

  update(dt: number): void {
    let i = 0;
    while (i < this.count) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        // Swap-remove with the last live particle.
        const last = this.count - 1;
        if (i !== last) {
          for (let k = 0; k < 3; k += 1) {
            this.positions[i * 3 + k] = this.positions[last * 3 + k];
            this.velocities[i * 3 + k] = this.velocities[last * 3 + k];
            this.colors[i * 3 + k] = this.colors[last * 3 + k];
          }
          this.life[i] = this.life[last];
          this.maxLife[i] = this.maxLife[last];
          this.baseSize[i] = this.baseSize[last];
          this.sizes[i] = this.sizes[last];
          this.alphas[i] = this.alphas[last];
          this.gravity[i] = this.gravity[last];
          this.drag[i] = this.drag[last];
          this.grow[i] = this.grow[last];
        }
        this.count = last;
        continue;
      }
      const dragFactor = Math.exp(-this.drag[i] * dt);
      this.velocities[i * 3] *= dragFactor;
      this.velocities[i * 3 + 1] = this.velocities[i * 3 + 1] * dragFactor + this.gravity[i] * dt;
      this.velocities[i * 3 + 2] *= dragFactor;
      this.positions[i * 3] += this.velocities[i * 3] * dt;
      this.positions[i * 3 + 1] += this.velocities[i * 3 + 1] * dt;
      this.positions[i * 3 + 2] += this.velocities[i * 3 + 2] * dt;

      const k = this.life[i] / this.maxLife[i]; // 1 → 0
      const t = 1 - k;
      this.alphas[i] = clamp(k * 1.8, 0, 1) * clamp(t * 8, 0, 1);
      this.sizes[i] = this.baseSize[i] * (1 + this.grow[i] * t);
      i += 1;
    }
    this.geometry.setDrawRange(0, this.count);
    const attrs = this.geometry.attributes;
    (attrs.position as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aColor as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aSize as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.points.removeFromParent();
  }
}

const SLASH_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SLASH_FRAGMENT = /* glsl */ `
  uniform float uProgress;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    // The arc is revealed left → right following the sword sweep.
    float edge = uProgress * 1.5 - 0.25;
    float reveal = smoothstep(edge, edge - 0.4, vUv.x);
    float trailFade = smoothstep(edge - 0.9, edge - 0.05, vUv.x) * 0.72 + 0.28;
    // Thin crescent: bright rim near the outer edge, faint trail inside.
    float rim = smoothstep(0.35, 0.82, vUv.y) * (1.0 - smoothstep(0.86, 1.0, vUv.y));
    float inner = smoothstep(0.0, 0.8, vUv.y) * 0.22;
    float band = max(rim, inner);
    float fadeOut = 1.0 - smoothstep(0.55, 1.0, uProgress);
    float alpha = band * reveal * trailFade * fadeOut;
    if (alpha < 0.01) discard;
    float hot = smoothstep(0.55, 0.9, vUv.y);
    vec3 color = mix(uColor * 0.85, vec3(1.0, 0.92, 0.78), hot * 0.75);
    gl_FragColor = vec4(color * (0.9 + 0.5 * hot), alpha * 0.85);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SLASH_SLOTS = 5;
const SLASH_DURATION = 0.26;

/** Pooled horizontal slash arcs played in front of the player on attack. */
class SlashPool {
  private readonly meshes: THREE.Mesh[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly progress = new Float32Array(SLASH_SLOTS);
  private readonly active = new Uint8Array(SLASH_SLOTS);
  private next = 0;

  constructor(scene: THREE.Scene, assets: AssetManager) {
    const geometry = assets.geometry(() => {
      const arcSegments = 26;
      const radialSegments = 4;
      const halfAngle = Math.PI * 0.42;
      const inner = 0.55;
      const outer = 2.95;
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      for (let r = 0; r <= radialSegments; r += 1) {
        const radialT = r / radialSegments;
        const radius = inner + (outer - inner) * radialT;
        for (let a = 0; a <= arcSegments; a += 1) {
          const angleT = a / arcSegments;
          const angle = (angleT * 2 - 1) * halfAngle;
          positions.push(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
          uvs.push(angleT, radialT);
        }
      }
      const stride = arcSegments + 1;
      for (let r = 0; r < radialSegments; r += 1) {
        for (let a = 0; a < arcSegments; a += 1) {
          const i0 = r * stride + a;
          const i1 = i0 + 1;
          const i2 = i0 + stride;
          const i3 = i2 + 1;
          indices.push(i0, i2, i1, i1, i2, i3);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(indices);
      g.computeBoundingSphere();
      return g;
    });

    for (let i = 0; i < SLASH_SLOTS; i += 1) {
      const material = assets.material(
        new THREE.ShaderMaterial({
          name: 'SlashMaterial',
          vertexShader: SLASH_VERTEX,
          fragmentShader: SLASH_FRAGMENT,
          uniforms: {
            uProgress: { value: 0 },
            uColor: { value: new THREE.Color(0xff9c4a) },
          },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          fog: false,
        }),
      );
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'SlashArc';
      mesh.rotation.order = 'YXZ';
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      this.meshes.push(mesh);
      this.materials.push(material);
    }
  }

  spawn(origin: Vec3Like, yaw: number, colorHex = 0xff9c4a, scale = 1): void {
    let slot = this.next;
    for (let i = 0; i < SLASH_SLOTS; i += 1) {
      const candidate = (this.next + i) % SLASH_SLOTS;
      if (!this.active[candidate]) {
        slot = candidate;
        break;
      }
    }
    this.next = (slot + 1) % SLASH_SLOTS;
    const mesh = this.meshes[slot];
    const forwardX = Math.sin(yaw);
    const forwardZ = Math.cos(yaw);
    mesh.position.set(
      origin.x + forwardX * 0.35 * scale,
      origin.y + 1.02 * scale,
      origin.z + forwardZ * 0.35 * scale,
    );
    mesh.rotation.set(-0.24, yaw, 0);
    mesh.scale.setScalar(scale);
    mesh.updateMatrix();
    mesh.visible = true;
    this.progress[slot] = 0;
    this.active[slot] = 1;
    this.materials[slot].uniforms.uProgress.value = 0;
    this.materials[slot].uniforms.uColor.value.setHex(colorHex);
  }

  update(dt: number): void {
    for (let i = 0; i < SLASH_SLOTS; i += 1) {
      if (!this.active[i]) continue;
      this.progress[i] += dt / SLASH_DURATION;
      if (this.progress[i] >= 1) {
        this.active[i] = 0;
        this.meshes[i].visible = false;
        continue;
      }
      this.materials[i].uniforms.uProgress.value = this.progress[i];
    }
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.removeFromParent();
  }
}

export type FloatingTextKind =
  'enemy' | 'crit' | 'player' | 'heal' | 'dodge' | 'item-common' | 'item-magic' | 'item-rare';

interface FloatingSlot {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  life: number;
  maxLife: number;
  active: boolean;
  baseScale: number;
}

const FLOATING_SLOTS = 16;
const FLOATING_STYLE: Record<
  FloatingTextKind,
  { fill: string; stroke: string; fontSize: number; scale: number; life: number }
> = {
  enemy: { fill: '#ffe2a8', stroke: 'rgba(40,20,6,0.95)', fontSize: 64, scale: 1.15, life: 0.85 },
  crit: { fill: '#ffc24a', stroke: 'rgba(48,14,0,0.98)', fontSize: 84, scale: 1.6, life: 1.0 },
  player: { fill: '#ff6a55', stroke: 'rgba(40,4,4,0.98)', fontSize: 70, scale: 1.35, life: 0.85 },
  heal: { fill: '#a8e68f', stroke: 'rgba(8,30,8,0.95)', fontSize: 64, scale: 1.15, life: 0.85 },
  dodge: { fill: '#a9d6da', stroke: 'rgba(8,26,30,0.95)', fontSize: 58, scale: 1.1, life: 0.85 },
  'item-common': {
    fill: '#e2dccb',
    stroke: 'rgba(18,16,12,0.95)',
    fontSize: 44,
    scale: 1.35,
    life: 1.5,
  },
  'item-magic': {
    fill: '#9cc4ff',
    stroke: 'rgba(8,16,34,0.96)',
    fontSize: 44,
    scale: 1.4,
    life: 1.6,
  },
  'item-rare': {
    fill: '#ffd46a',
    stroke: 'rgba(36,20,2,0.97)',
    fontSize: 46,
    scale: 1.5,
    life: 1.8,
  },
};

/** Pooled world-space floating combat text (damage numbers, heals, dodges). */
class FloatingTextPool {
  private readonly slots: FloatingSlot[] = [];
  private readonly rng = mulberry32(515151);
  private cursor = 0;

  constructor(scene: THREE.Scene, assets: AssetManager) {
    for (let i = 0; i < FLOATING_SLOTS; i += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D context unavailable for floating text');
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      assets.track(texture);
      const material = assets.material(
        new THREE.SpriteMaterial({
          map: texture,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          fog: false,
          toneMapped: false,
        }),
      );
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 20;
      sprite.frustumCulled = false;
      scene.add(sprite);
      this.slots.push({
        sprite,
        material,
        canvas,
        ctx,
        texture,
        life: 0,
        maxLife: 1,
        active: false,
        baseScale: 1,
      });
    }
  }

  spawn(x: number, y: number, z: number, text: string, kind: FloatingTextKind): void {
    let slot = this.slots[this.cursor];
    let slotIndex = this.cursor;
    for (let i = 0; i < FLOATING_SLOTS; i += 1) {
      const index = (this.cursor + i) % FLOATING_SLOTS;
      if (!this.slots[index].active) {
        slot = this.slots[index];
        slotIndex = index;
        break;
      }
    }
    this.cursor = (slotIndex + 1) % FLOATING_SLOTS;

    const style = FLOATING_STYLE[kind];
    const { ctx, canvas } = slot;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Shrink long labels (e.g. item names) so they always fit the 256px canvas.
    const charCount = Math.max(1, [...text].length);
    const fontSize = Math.min(style.fontSize, Math.floor(232 / charCount));
    ctx.font = `700 ${fontSize}px "Iowan Old Style", Georgia, "Songti SC", "Noto Serif SC", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 14;
    ctx.strokeStyle = style.stroke;
    ctx.strokeText(text, canvas.width / 2, canvas.height / 2 + 4);
    ctx.fillStyle = style.fill;
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 4);
    slot.texture.needsUpdate = true;

    slot.material.opacity = 1;
    slot.baseScale = style.scale;
    slot.maxLife = style.life;
    slot.life = style.life;
    slot.active = true;
    slot.sprite.visible = true;
    slot.sprite.position.set(x + (this.rng() - 0.5) * 0.5, y, z + (this.rng() - 0.5) * 0.3);
    slot.sprite.scale.set(2.4 * style.scale, 1.2 * style.scale, 1);
  }

  update(dt: number): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;
      slot.life -= dt;
      if (slot.life <= 0) {
        slot.active = false;
        slot.sprite.visible = false;
        continue;
      }
      const t = 1 - slot.life / slot.maxLife;
      slot.sprite.position.y += dt * (1.5 - t * 0.9);
      const pop = t < 0.14 ? 1 + ((0.14 - t) / 0.14) * 0.35 : 1;
      slot.sprite.scale.set(2.4 * slot.baseScale * pop, 1.2 * slot.baseScale * pop, 1);
      slot.material.opacity = clamp(slot.life / (slot.maxLife * 0.4), 0, 1);
    }
  }

  dispose(): void {
    for (const slot of this.slots) slot.sprite.removeFromParent();
  }
}

/**
 * Pooled visual effects: embers (additive), dust/splash particles, attack
 * slash arcs and floating combat text. All buffers are pre-allocated.
 */
export class Effects implements GameSystem {
  readonly name = 'effects';
  readonly embers: ParticlePool;
  readonly dust: ParticlePool;

  private readonly slashes: SlashPool;
  private readonly text: FloatingTextPool;
  private readonly telegraphs: TelegraphPool;
  private readonly rng = mulberry32(99173);

  constructor(scene: THREE.Scene, assets: AssetManager, pointScale: { value: number }) {
    this.embers = new ParticlePool(scene, assets, {
      capacity: 180,
      additive: true,
      pointScale,
    });
    this.dust = new ParticlePool(scene, assets, {
      capacity: 160,
      additive: false,
      pointScale,
    });
    this.slashes = new SlashPool(scene, assets);
    this.text = new FloatingTextPool(scene, assets);
    this.telegraphs = new TelegraphPool(scene, assets);
  }

  get telegraphCount(): number {
    return this.telegraphs.activeCount;
  }

  showTelegraph(spec: Parameters<TelegraphPool['show']>[0]): number {
    return this.telegraphs.show(spec);
  }

  placeTelegraph(handle: number, x: number, y: number, z: number, yaw: number): void {
    this.telegraphs.place(handle, x, y, z, yaw);
  }

  flashTelegraph(handle: number): void {
    this.telegraphs.flash(handle);
  }

  cancelTelegraph(handle: number): void {
    this.telegraphs.cancel(handle);
  }

  spawnSlash(origin: Vec3Like, yaw: number, colorHex = 0xff9c4a, scale = 1): void {
    this.slashes.spawn(origin, yaw, colorHex, scale);
  }

  spawnDamageText(
    x: number,
    y: number,
    z: number,
    text: string,
    kind: FloatingTextKind = 'enemy',
  ): void {
    this.text.spawn(x, y, z, text, kind);
  }

  /** Bright sparks + dust when a blade connects. */
  spawnHitSpark(x: number, y: number, z: number): void {
    for (let i = 0; i < 12; i += 1) {
      const angle = this.rng() * TAU;
      const elevation = 0.3 + this.rng() * 1.2;
      const speed = 1.5 + this.rng() * 3.5;
      const flat = Math.cos(elevation) * speed;
      this.embers.spawn(
        x,
        y,
        z,
        Math.cos(angle) * flat,
        Math.sin(elevation) * speed,
        Math.sin(angle) * flat,
        0.28 + this.rng() * 0.3,
        0.07 + this.rng() * 0.06,
        2.6,
        1.25,
        0.45,
        -2.5,
        2.2,
        -0.5,
      );
    }
    this.spawnDust(x, y - 0.25, z, 3, 0.5);
  }

  /** Expanding ember ring used by boss ground slams. */
  spawnShockwave(x: number, y: number, z: number): void {
    for (let i = 0; i < 30; i += 1) {
      const angle = (i / 30) * TAU + this.rng() * 0.15;
      const speed = 4.5 + this.rng() * 2.5;
      this.embers.spawn(
        x + Math.cos(angle) * 0.6,
        y + 0.15 + this.rng() * 0.2,
        z + Math.sin(angle) * 0.6,
        Math.cos(angle) * speed,
        0.5 + this.rng() * 0.9,
        Math.sin(angle) * speed,
        0.4 + this.rng() * 0.35,
        0.1 + this.rng() * 0.1,
        2.8,
        1.0,
        0.3,
        -1.2,
        1.6,
        -0.4,
      );
    }
    this.spawnDust(x, y, z, 10, 1.6);
  }

  /** Small ember burst when a fire projectile bursts on impact/expiry. */
  spawnFireBurst(x: number, y: number, z: number): void {
    for (let i = 0; i < 16; i += 1) {
      const angle = this.rng() * TAU;
      const speed = 0.8 + this.rng() * 2.4;
      const up = 0.3 + this.rng() * 1.6;
      this.embers.spawn(
        x + (this.rng() - 0.5) * 0.25,
        y + (this.rng() - 0.5) * 0.25,
        z + (this.rng() - 0.5) * 0.25,
        Math.cos(angle) * speed,
        up,
        Math.sin(angle) * speed,
        0.35 + this.rng() * 0.45,
        0.08 + this.rng() * 0.08,
        2.8,
        0.95,
        0.24,
        -1.5,
        1.8,
        -0.4,
      );
    }
    this.spawnDust(x, y - 0.2, z, 3, 0.6);
  }

  /** Ember explosion + smoke when an enemy dies. */
  spawnDeathBurst(x: number, y: number, z: number): void {
    for (let i = 0; i < 34; i += 1) {
      const angle = this.rng() * TAU;
      const speed = 0.6 + this.rng() * 3.2;
      const up = 0.4 + this.rng() * 2.4;
      const warm = this.rng();
      this.embers.spawn(
        x + (this.rng() - 0.5) * 0.5,
        y + (this.rng() - 0.5) * 0.9,
        z + (this.rng() - 0.5) * 0.5,
        Math.cos(angle) * speed,
        up,
        Math.sin(angle) * speed,
        0.7 + this.rng() * 1.1,
        0.08 + this.rng() * 0.09,
        2.4,
        0.8 + warm * 0.5,
        0.22 + warm * 0.25,
        0.35,
        1.3,
        -0.45,
      );
    }
    this.spawnDust(x, y - 0.8, z, 8, 1.0);
  }

  spawnDust(x: number, y: number, z: number, amount = 5, spread = 0.5): void {
    for (let i = 0; i < amount; i += 1) {
      const angle = this.rng() * TAU;
      const speed = 0.4 + this.rng() * 0.9;
      const shade = 0.04 + this.rng() * 0.025;
      this.dust.spawn(
        x + (this.rng() - 0.5) * 0.35,
        y + 0.06 + this.rng() * 0.08,
        z + (this.rng() - 0.5) * 0.35,
        Math.cos(angle) * speed * spread,
        0.3 + this.rng() * 0.4,
        Math.sin(angle) * speed * spread,
        0.45 + this.rng() * 0.35,
        0.2 + this.rng() * 0.14,
        shade + 0.02,
        shade,
        shade * 0.85,
        -0.15,
        1.8,
        0.9,
      );
    }
  }

  spawnSplash(x: number, y: number, z: number, amount = 7): void {
    for (let i = 0; i < amount; i += 1) {
      const angle = this.rng() * TAU;
      const speed = 0.6 + this.rng() * 1.2;
      this.dust.spawn(
        x + (this.rng() - 0.5) * 0.3,
        y + 0.05,
        z + (this.rng() - 0.5) * 0.3,
        Math.cos(angle) * speed * 0.55,
        1.3 + this.rng() * 1.3,
        Math.sin(angle) * speed * 0.55,
        0.4 + this.rng() * 0.3,
        0.11 + this.rng() * 0.07,
        0.62,
        0.78,
        0.74,
        -5.5,
        1.2,
        0.5,
      );
    }
  }

  update(dt: number, _elapsed: number): void {
    this.embers.update(dt);
    this.dust.update(dt);
    this.slashes.update(dt);
    this.text.update(dt);
    this.telegraphs.update(dt);
  }

  dispose(): void {
    this.embers.dispose();
    this.dust.dispose();
    this.slashes.dispose();
    this.text.dispose();
    this.telegraphs.dispose();
  }
}
