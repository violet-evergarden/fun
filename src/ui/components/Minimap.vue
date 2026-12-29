<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type { WorldSummary } from '@/game/core/GameTypes';
import { clamp, smoothstep } from '@/game/core/MathUtils';
import { useGameStore } from '@/ui/stores/gameStore';

const CANVAS_SIZE = 220;
const store = useGameStore();
const canvasRef = ref<HTMLCanvasElement | null>(null);

let baseCanvas: HTMLCanvasElement | null = null;
let baseSummary: WorldSummary | null = null;

function sampleHeight(summary: WorldSummary, x: number, z: number): number {
  const { halfSize, resolution, heights } = summary;
  const stride = resolution + 1;
  const cell = (halfSize * 2) / resolution;
  const gx = clamp((x + halfSize) / cell, 0, resolution);
  const gz = clamp((z + halfSize) / cell, 0, resolution);
  const ix = Math.min(Math.floor(gx), resolution - 1);
  const iz = Math.min(Math.floor(gz), resolution - 1);
  const fx = gx - ix;
  const fz = gz - iz;
  const row0 = iz * stride;
  const row1 = row0 + stride;
  const h00 = heights[row0 + ix];
  const h10 = heights[row0 + ix + 1];
  const h01 = heights[row1 + ix];
  const h11 = heights[row1 + ix + 1];
  const a = h00 + (h10 - h00) * fx;
  const b = h01 + (h11 - h01) * fx;
  return a + (b - a) * fz;
}

/** Rasterise the real height field, water line, trees, rocks and ruins once. */
function buildBase(summary: WorldSummary, size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const image = ctx.createImageData(size, size);
  const data = image.data;
  const { halfSize, waterLevel } = summary;
  const half = halfSize;
  const sampleStep = 1.0;

  for (let py = 0; py < size; py += 1) {
    const wz = ((py + 0.5) / size) * 2 * half - half;
    for (let px = 0; px < size; px += 1) {
      const wx = ((px + 0.5) / size) * 2 * half - half;
      const h = sampleHeight(summary, wx, wz);
      const hx =
        sampleHeight(summary, wx + sampleStep, wz) - sampleHeight(summary, wx - sampleStep, wz);
      const hz =
        sampleHeight(summary, wx, wz + sampleStep) - sampleHeight(summary, wx, wz - sampleStep);
      const shade = clamp(0.78 - (hx + hz) * 0.28, 0.34, 1.22);
      let r: number;
      let g: number;
      let b: number;
      if (h < waterLevel - 0.03) {
        const depth = clamp((waterLevel - h) / 2.0, 0, 1);
        r = 22 - depth * 8;
        g = 74 - depth * 22;
        b = 82 - depth * 16;
      } else if (h > 13.5) {
        const t = smoothstep(13.5, 30, h);
        r = (96 - t * 28) * shade;
        g = (94 - t * 24) * shade;
        b = (86 - t * 12) * shade;
      } else {
        const t = clamp(h / 14, 0, 1);
        const ridge = smoothstep(9, 14, h);
        r = (46 + t * 42 - ridge * 8) * shade;
        g = (70 + t * 40 - ridge * 10) * shade;
        b = (36 + t * 22) * shade;
      }
      const o = (py * size + px) * 4;
      data[o] = clamp(r, 0, 255);
      data[o + 1] = clamp(g, 0, 255);
      data[o + 2] = clamp(b, 0, 255);
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  const toMap = (wx: number, wz: number): [number, number] => [
    ((wx + half) / (2 * half)) * size,
    ((wz + half) / (2 * half)) * size,
  ];

  // Canopy dots.
  for (const tree of summary.trees) {
    const [mx, my] = toMap(tree.x, tree.z);
    const radius = Math.max(1.6, tree.radius * 4.2);
    ctx.fillStyle = 'rgba(10, 24, 13, 0.82)';
    ctx.beginPath();
    ctx.arc(mx, my, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(74, 108, 56, 0.5)';
    ctx.beginPath();
    ctx.arc(mx - radius * 0.22, my - radius * 0.22, radius * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const rock of summary.rocks) {
    const [mx, my] = toMap(rock.x, rock.z);
    ctx.fillStyle = 'rgba(168, 162, 142, 0.8)';
    ctx.beginPath();
    ctx.arc(mx, my, Math.max(0.9, rock.radius * 2.6), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const ruin of summary.ruins) {
    const [mx, my] = toMap(ruin.x, ruin.z);
    if (ruin.kind === 'pillar') {
      ctx.fillStyle = '#c9c2ac';
      ctx.fillRect(mx - 1.6, my - 1.6, 3.2, 3.2);
    } else {
      ctx.fillStyle = '#ff9a4a';
      ctx.beginPath();
      ctx.arc(mx, my, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Ember shrine marker (cold teal diamond).
  const [shx, shy] = toMap(summary.shrine.x, summary.shrine.z);
  ctx.save();
  ctx.translate(shx, shy);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = '#7fe6dc';
  ctx.fillRect(-2.8, -2.8, 5.6, 5.6);
  ctx.strokeStyle = 'rgba(6, 22, 22, 0.85)';
  ctx.lineWidth = 1;
  ctx.strokeRect(-2.8, -2.8, 5.6, 5.6);
  ctx.restore();

  // Boss arena marker (crimson ring + diamond).
  if (summary.bossArena) {
    const [bx, by] = toMap(summary.bossArena.x, summary.bossArena.z);
    ctx.strokeStyle = 'rgba(214, 76, 56, 0.7)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(bx, by, 6.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#c0392b';
    ctx.fillRect(-2.4, -2.4, 4.8, 4.8);
    ctx.restore();
  }

  // Darken outside the playable area.
  const gradient = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.36,
    size / 2,
    size / 2,
    size * 0.52,
  );
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, 'rgba(2,4,4,0.85)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

function draw(): void {
  const canvas = canvasRef.value;
  const summary = store.world;
  if (!canvas || !summary) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const size = canvas.width;
  if (!baseCanvas || baseSummary !== summary) {
    baseCanvas = buildBase(summary, size);
    baseSummary = summary;
  }
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(baseCanvas, 0, 0);

  const half = summary.halfSize;
  const toMap = (wx: number, wz: number): [number, number] => [
    ((wx + half) / (2 * half)) * size,
    ((wz + half) / (2 * half)) * size,
  ];
  const t = store.telemetry;
  const [px, py] = toMap(t.x, t.z);

  // Camera view cone.
  const camAngle = Math.atan2(-Math.cos(t.camYaw), -Math.sin(t.camYaw));
  const coneGrad = ctx.createRadialGradient(px, py, 2, px, py, size * 0.2);
  coneGrad.addColorStop(0, 'rgba(240, 214, 160, 0.3)');
  coneGrad.addColorStop(1, 'rgba(240, 214, 160, 0)');
  ctx.fillStyle = coneGrad;
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.arc(px, py, size * 0.2, camAngle - 0.46, camAngle + 0.46);
  ctx.closePath();
  ctx.fill();

  // Remaining A* path (dashed ember line) from the player to the destination.
  if (t.path.length > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 198, 122, 0.85)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (const wp of t.path) {
      const [wx, wy] = toMap(wp.x, wp.z);
      ctx.lineTo(wx, wy);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    const dest = t.path[t.path.length - 1];
    const [dx, dy] = toMap(dest.x, dest.z);
    ctx.strokeStyle = '#ffd694';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(dx, dy, 3.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Loot drops: ember shards gold, potion refills green, gear by rarity colour.
  for (const drop of t.loot) {
    const [lx, ly] = toMap(drop.x, drop.z);
    if (drop.kind === 'item') {
      ctx.fillStyle =
        drop.rarity === 'rare' ? '#ffcf5a' : drop.rarity === 'magic' ? '#86b4ff' : '#e2dccb';
      ctx.beginPath();
      ctx.arc(lx, ly, 2.9, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = drop.kind === 'potion' ? '#9fe08a' : '#ffcf70';
      ctx.beginPath();
      ctx.arc(lx, ly, drop.kind === 'potion' ? 2.3 : 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Hostile creatures: red dots, brighter when aggroed.
  for (const enemy of t.enemies) {
    const [ex, ey] = toMap(enemy.x, enemy.z);
    const caster = enemy.kind === 'acolyte';
    const boss = enemy.kind === 'warden';
    if (boss) {
      if (enemy.aggro) {
        ctx.fillStyle = 'rgba(255, 70, 40, 0.34)';
        ctx.beginPath();
        ctx.arc(ex, ey, 9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#ff5238';
      ctx.beginPath();
      ctx.arc(ex, ey, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(40, 8, 4, 0.9)';
      ctx.lineWidth = 1;
      ctx.stroke();
      continue;
    }
    if (enemy.aggro) {
      ctx.fillStyle = caster ? 'rgba(200, 130, 255, 0.3)' : 'rgba(255, 110, 70, 0.28)';
      ctx.beginPath();
      ctx.arc(ex, ey, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = caster ? '#d9a0ff' : '#ff7a52';
      ctx.beginPath();
      ctx.arc(ex, ey, 3.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = caster ? '#a868d8' : '#c9483a';
      ctx.beginPath();
      ctx.arc(ex, ey, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Move target marker.
  if (t.moveTarget) {
    const [mx, my] = toMap(t.moveTarget.x, t.moveTarget.z);
    ctx.strokeStyle = '#e6c47a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(mx, my, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(mx - 8, my);
    ctx.lineTo(mx + 8, my);
    ctx.moveTo(mx, my - 8);
    ctx.lineTo(mx, my + 8);
    ctx.stroke();
  }

  // Player facing arrow (world +yaw → map +x / +z).
  const facingAngle = Math.atan2(Math.cos(t.yaw), Math.sin(t.yaw));
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(facingAngle);
  ctx.fillStyle = '#f4dc9c';
  ctx.strokeStyle = '#241708';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(8, 0);
  ctx.lineTo(-5, 5);
  ctx.lineTo(-2.2, 0);
  ctx.lineTo(-5, -5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Tracker ring when wading.
  if (t.wading) {
    ctx.strokeStyle = 'rgba(150, 220, 228, 0.8)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(px, py, 11, 0, Math.PI * 2);
    ctx.stroke();
  }
}

watch(
  () => store.telemetry,
  () => draw(),
);
watch(
  () => store.world,
  () => {
    baseCanvas = null;
    baseSummary = null;
    draw();
  },
);
onMounted(() => draw());
</script>

<template>
  <div class="minimap" aria-label="区域地图">
    <canvas
      ref="canvasRef"
      :width="CANVAS_SIZE"
      :height="CANVAS_SIZE"
      class="minimap__canvas"
    ></canvas>
    <div class="minimap__frame" aria-hidden="true"></div>
    <div class="minimap__label">
      <span class="minimap__name">灰烬之森</span>
      <span class="minimap__sub">ASHEN WOOD</span>
    </div>
  </div>
</template>

<style scoped>
.minimap {
  position: relative;
  width: 188px;
  height: 188px;
  pointer-events: none;
  filter: drop-shadow(0 10px 24px rgba(0, 0, 0, 0.65));
}

.minimap__canvas {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  display: block;
  background: #0b1210;
}

.minimap__frame {
  position: absolute;
  inset: -3px;
  border-radius: 50%;
  border: 2px solid rgba(168, 138, 78, 0.85);
  box-shadow:
    inset 0 0 0 3px rgba(8, 10, 9, 0.92),
    inset 0 0 0 4px rgba(168, 138, 78, 0.35),
    inset 0 0 26px rgba(0, 0, 0, 0.65),
    0 0 0 1px rgba(0, 0, 0, 0.85);
}

.minimap__label {
  position: absolute;
  left: 50%;
  bottom: -22px;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  white-space: nowrap;
  text-shadow: 0 1px 4px #000;
}

.minimap__name {
  font-family: var(--font-display);
  font-size: 12px;
  letter-spacing: 0.32em;
  color: var(--gold);
}

.minimap__sub {
  font-family: var(--font-ui);
  font-size: 8px;
  letter-spacing: 0.34em;
  color: rgba(214, 198, 165, 0.5);
}
</style>
