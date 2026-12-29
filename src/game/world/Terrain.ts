import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem } from '../core/GameTypes';
import { smoothstep } from '../core/MathUtils';
import { fbm2D, mulberry32 } from '../core/Noise';
import type { TerrainField } from './TerrainField';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

/**
 * Builds the terrain render mesh (vertex-coloured height grid + detail map),
 * registers its trimesh collider with Rapier and keeps both mathematically
 * identical (collider vertices are the render vertices).
 */
export class Terrain implements GameSystem {
  readonly name = 'terrain';
  readonly mesh: THREE.Mesh;
  readonly field: TerrainField;

  constructor(field: TerrainField, assets: AssetManager, physics: PhysicsWorld) {
    this.field = field;

    const { resolution, stride, cellSize, halfSize, waterLevel, seed } = field;
    const vertexCount = stride * stride;
    const positions = new Float32Array(vertexCount * 3);
    const colors = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);

    const grassA = new THREE.Color(0x486841);
    const grassB = new THREE.Color(0x56784a);
    const grassDark = new THREE.Color(0x364f36);
    const moss = new THREE.Color(0x627244);
    const dirt = new THREE.Color(0x5f4c37);
    const mud = new THREE.Color(0x423c32);
    const riverbed = new THREE.Color(0x2e3d36);
    const rock = new THREE.Color(0x7d7e74);
    const rockDark = new THREE.Color(0x585b55);
    const highRock = new THREE.Color(0x485554);
    const col = new THREE.Color();
    const tmp = new THREE.Color();

    for (let iz = 0; iz <= resolution; iz += 1) {
      const z = -halfSize + iz * cellSize;
      for (let ix = 0; ix <= resolution; ix += 1) {
        const x = -halfSize + ix * cellSize;
        const idx = iz * stride + ix;
        const h = field.heights[idx];
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = h;
        positions[idx * 3 + 2] = z;
        uvs[idx * 2] = (x + halfSize) / (halfSize * 2);
        uvs[idx * 2 + 1] = (z + halfSize) / (halfSize * 2);

        const slope = field.slopeAt(x, z);
        const n1 = fbm2D(x * 0.035 + 1.7, z * 0.035 - 3.1, 3, seed + 11);
        const n2 = fbm2D(x * 0.11 + 4.4, z * 0.11 - 6.2, 2, seed + 12);
        const n3 = fbm2D(x * 0.021 + 7.3, z * 0.021 + 3.9, 2, seed + 13);

        col.copy(grassA).lerp(grassB, n1);
        if (n3 > 0.56) col.lerp(grassDark, smoothstep(0.56, 0.82, n3) * 0.65);
        if (n2 > 0.62) col.lerp(moss, smoothstep(0.62, 0.86, n2) * 0.4);

        // Steep ground turns to bare stone.
        const rockMix = 1 - smoothstep(0.7, 0.86, slope);
        if (rockMix > 0) {
          tmp.copy(rock).lerp(rockDark, n2);
          col.lerp(tmp, rockMix);
        }

        // River banks are muddy, submerged ground is dark wet stone.
        const rd = field.riverDistance(x, z);
        const bankLow = 1 - smoothstep(waterLevel + 0.15, waterLevel + 0.95, h);
        const bankNear = 1 - smoothstep(13, 17, rd);
        const bankMix = bankLow * bankNear * 0.85;
        if (bankMix > 0) {
          tmp.copy(mud).lerp(dirt, n1 * 0.6);
          col.lerp(tmp, bankMix);
        }
        const submerge = smoothstep(waterLevel + 0.2, waterLevel - 0.7, h);
        if (submerge > 0) col.lerp(riverbed, submerge);

        // High mountains fade into cold rock.
        const high = smoothstep(14, 26, h);
        if (high > 0) col.lerp(highRock, high * 0.85);

        const brightness = 0.82 + n2 * 0.32;
        colors[idx * 3] = col.r * brightness;
        colors[idx * 3 + 1] = col.g * brightness;
        colors[idx * 3 + 2] = col.b * brightness;
      }
    }

    const indices = new Uint32Array(resolution * resolution * 6);
    let ptr = 0;
    for (let iz = 0; iz < resolution; iz += 1) {
      for (let ix = 0; ix < resolution; ix += 1) {
        const a = iz * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices[ptr++] = a;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = d;
      }
    }

    const geometry = assets.geometry(() => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      g.setIndex(new THREE.BufferAttribute(indices, 1));
      g.computeVertexNormals();
      g.computeBoundingSphere();
      return g;
    });

    const detailTexture = assets.canvasTexture(
      256,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = '#bcbcb4';
        ctx.fillRect(0, 0, w, h);
        const rng = mulberry32(9001);
        for (let i = 0; i < 110; i += 1) {
          const x = rng() * w;
          const y = rng() * h;
          const r = 8 + rng() * 34;
          const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
          const bright = rng() > 0.5;
          grad.addColorStop(0, bright ? 'rgba(255,255,240,0.10)' : 'rgba(8,12,6,0.13)');
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        for (let i = 0; i < 9000; i += 1) {
          const x = rng() * w;
          const y = rng() * h;
          const light = rng() > 0.5;
          ctx.fillStyle = light
            ? `rgba(232,236,210,${0.04 + rng() * 0.11})`
            : `rgba(14,18,10,${0.05 + rng() * 0.13})`;
          const s = 1 + rng() * 2.2;
          ctx.fillRect(x, y, s, s);
        }
        // Short blade-like strokes break up the pixel speckle.
        for (let i = 0; i < 2600; i += 1) {
          const x = rng() * w;
          const y = rng() * h;
          const len = 2 + rng() * 4;
          ctx.strokeStyle = rng() > 0.5 ? 'rgba(225,232,198,0.10)' : 'rgba(18,24,12,0.14)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + (rng() - 0.5) * 2, y - len);
          ctx.stroke();
        }
      },
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(46, 46);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
      },
    );

    const material = assets.material(
      new THREE.MeshStandardMaterial({
        name: 'TerrainMaterial',
        vertexColors: true,
        map: detailTexture,
        roughness: 0.95,
        metalness: 0,
        envMapIntensity: 0.35,
      }),
    );

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'Terrain';
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.mesh = mesh;

    // Exact same vertices/indices are handed to Rapier (static trimesh).
    physics.addTerrainTrimesh(positions, indices);
  }

  update(): void {
    // Static geometry; nothing to update per frame.
  }

  dispose(): void {
    this.mesh.removeFromParent();
  }
}
