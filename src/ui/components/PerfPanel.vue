<script setup lang="ts">
import { computed } from 'vue';
import { useGameStore } from '@/ui/stores/gameStore';

const store = useGameStore();

const fpsClass = computed(() => {
  const avg = store.telemetry.fpsAvg;
  if (avg >= 55) return 'perf__value--good';
  if (avg >= 45) return 'perf__value--warn';
  return 'perf__value--bad';
});

const trianglesText = computed(() => {
  const t = store.telemetry.triangles;
  if (t >= 1_000_000) return `${(t / 1_000_000).toFixed(2)}M`;
  if (t >= 1000) return `${(t / 1000).toFixed(1)}k`;
  return `${t}`;
});

const stats = computed(() => store.world?.stats ?? null);
const coordText = computed(
  () => `${store.telemetry.x.toFixed(1)}, ${store.telemetry.z.toFixed(1)}`,
);
</script>

<template>
  <section class="perf" aria-label="性能监测">
    <header class="perf__header">
      <span class="perf__title">性能监测</span>
      <span class="perf__hint">F3 切换</span>
    </header>

    <div class="perf__hero">
      <span class="perf__fps" :class="fpsClass">{{ store.telemetry.fpsAvg.toFixed(0) }}</span>
      <div class="perf__hero-sub">
        <span>平均 FPS</span>
        <span
          >即时 {{ store.telemetry.fps.toFixed(0) }} · 最低
          {{ store.telemetry.fpsMin.toFixed(0) }}</span
        >
      </div>
    </div>

    <dl class="perf__grid">
      <dt>帧耗时</dt>
      <dd>{{ store.telemetry.frameMs.toFixed(2) }} ms</dd>
      <dt>Draw Calls</dt>
      <dd>{{ store.telemetry.drawCalls }}</dd>
      <dt>三角面 / 帧</dt>
      <dd>{{ trianglesText }}</dd>
      <dt>缩放距离</dt>
      <dd>{{ store.telemetry.camDistance.toFixed(1) }} m</dd>
      <dt>坐标</dt>
      <dd>{{ coordText }}</dd>
      <dt>击杀 / 存敌</dt>
      <dd>{{ store.telemetry.kills }} / {{ store.telemetry.enemies.length }}</dd>
      <dt>余烬 / 掉落</dt>
      <dd>{{ store.telemetry.embers }} / {{ store.telemetry.loot.length }}</dd>
      <dt>音效</dt>
      <dd>{{ store.telemetry.audioMuted ? '静音 (M)' : '开启 (M)' }}</dd>
      <template v-if="stats">
        <dt>树木（实例）</dt>
        <dd>{{ stats.trees }}</dd>
        <dt>草丛（实例）</dt>
        <dd>{{ stats.grass.toLocaleString('zh-CN') }}</dd>
        <dt>蕨类 / 灌木</dt>
        <dd>{{ stats.ferns }} / {{ stats.bushes }}</dd>
        <dt>岩石（实例）</dt>
        <dd>{{ stats.rocks }}</dd>
      </template>
    </dl>
  </section>
</template>

<style scoped>
.perf {
  width: 226px;
  padding: 12px 14px 13px;
  background: linear-gradient(160deg, rgba(12, 16, 14, 0.86) 0%, rgba(6, 9, 8, 0.82) 100%);
  border: 1px solid rgba(168, 138, 78, 0.38);
  border-radius: 3px;
  box-shadow:
    0 10px 30px rgba(0, 0, 0, 0.5),
    inset 0 0 0 1px rgba(0, 0, 0, 0.65);
  backdrop-filter: blur(3px);
  color: var(--parchment);
  font-family: var(--font-ui);
  pointer-events: none;
}

.perf__header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding-bottom: 7px;
  margin-bottom: 9px;
  border-bottom: 1px solid rgba(168, 138, 78, 0.28);
}

.perf__title {
  font-family: var(--font-display);
  font-size: 13px;
  letter-spacing: 0.22em;
  color: var(--gold);
}

.perf__hint {
  font-size: 9px;
  letter-spacing: 0.12em;
  color: rgba(214, 198, 165, 0.45);
}

.perf__hero {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}

.perf__fps {
  font-family: var(--font-mono);
  font-size: 34px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.02em;
}

.perf__value--good {
  color: #9fd070;
}

.perf__value--warn {
  color: #e2b95c;
}

.perf__value--bad {
  color: #e0664f;
}

.perf__hero-sub {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 10px;
  line-height: 1.3;
  color: rgba(220, 206, 176, 0.62);
  letter-spacing: 0.04em;
}

.perf__hero-sub span:first-child {
  color: var(--parchment);
  font-family: var(--font-display);
  font-size: 12px;
  letter-spacing: 0.12em;
}

.perf__grid {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 10px;
  margin: 0;
  font-size: 11px;
}

.perf__grid dt {
  color: rgba(218, 202, 170, 0.6);
  letter-spacing: 0.06em;
}

.perf__grid dd {
  margin: 0;
  text-align: right;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: #e6d7b6;
}
</style>
