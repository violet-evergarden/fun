<script setup lang="ts">
import { useGameStore } from '@/ui/stores/gameStore';

const store = useGameStore();
</script>

<template>
  <div class="loading" role="status" aria-live="polite">
    <div class="loading__embers" aria-hidden="true">
      <span v-for="i in 9" :key="i" :style="{ '--i': i }"></span>
    </div>

    <template v-if="store.status === 'error'">
      <div class="loading__panel">
        <p class="loading__eyebrow">ASHEN WOOD</p>
        <h1 class="loading__title loading__title--error">世界未能点亮</h1>
        <p class="loading__message">{{ store.errorMessage }}</p>
        <p class="loading__hint">请确认浏览器已启用 WebGL 2，并刷新页面重试。</p>
      </div>
    </template>

    <template v-else>
      <div class="loading__panel">
        <p class="loading__eyebrow">ASHEN WOOD · 第一章</p>
        <h1 class="loading__title">灰烬之森</h1>
        <div class="loading__divider" aria-hidden="true">
          <span></span>
          <i></i>
          <span></span>
        </div>
        <p class="loading__message">正在唤醒林地、河流与残垣…</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.loading {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(ellipse at 50% 38%, rgba(36, 52, 46, 0.55) 0%, rgba(6, 10, 9, 0.96) 62%),
    #050807;
  color: var(--parchment);
}

.loading__panel {
  position: relative;
  z-index: 2;
  max-width: 520px;
  padding: 38px 48px 34px;
  text-align: center;
  border-top: 1px solid rgba(168, 138, 78, 0.35);
  border-bottom: 1px solid rgba(168, 138, 78, 0.35);
  background: linear-gradient(180deg, rgba(8, 12, 10, 0.2), rgba(8, 12, 10, 0.55));
}

.loading__eyebrow {
  margin: 0 0 12px;
  font-family: var(--font-ui);
  font-size: 10px;
  letter-spacing: 0.5em;
  color: rgba(200, 164, 92, 0.75);
}

.loading__title {
  margin: 0;
  font-family: var(--font-display);
  font-size: 52px;
  font-weight: 600;
  letter-spacing: 0.28em;
  text-indent: 0.28em;
  color: #efe0bd;
  text-shadow:
    0 4px 24px rgba(0, 0, 0, 0.9),
    0 0 42px rgba(220, 140, 60, 0.25);
}

.loading__title--error {
  font-size: 36px;
  letter-spacing: 0.16em;
  text-indent: 0.16em;
  color: #e8b9a4;
}

.loading__divider {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 18px auto 20px;
  width: 240px;
}

.loading__divider span {
  flex: 1;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(200, 164, 92, 0.7), transparent);
}

.loading__divider i {
  width: 7px;
  height: 7px;
  transform: rotate(45deg);
  background: #c8a45c;
  box-shadow: 0 0 14px rgba(255, 170, 70, 0.8);
}

.loading__message {
  margin: 0;
  font-family: var(--font-ui);
  font-size: 13px;
  letter-spacing: 0.22em;
  color: rgba(228, 214, 184, 0.78);
  animation: loading-breathe 2.4s ease-in-out infinite;
}

.loading__hint {
  margin: 16px 0 0;
  font-family: var(--font-ui);
  font-size: 11px;
  letter-spacing: 0.08em;
  color: rgba(214, 198, 165, 0.55);
}

@keyframes loading-breathe {
  0%,
  100% {
    opacity: 0.45;
  }
  50% {
    opacity: 1;
  }
}

.loading__embers {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.loading__embers span {
  position: absolute;
  bottom: -10px;
  left: calc(var(--i) * 10.5% + 3%);
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #ffb066;
  box-shadow: 0 0 10px 2px rgba(255, 140, 60, 0.75);
  opacity: 0;
  animation: ember-rise calc(5s + var(--i) * 0.7s) linear infinite;
  animation-delay: calc(var(--i) * -0.9s);
}

@keyframes ember-rise {
  0% {
    transform: translate3d(0, 0, 0) scale(1);
    opacity: 0;
  }
  12% {
    opacity: 0.9;
  }
  60% {
    opacity: 0.6;
  }
  100% {
    transform: translate3d(calc((var(--i) - 5) * 22px), -105vh, 0) scale(0.4);
    opacity: 0;
  }
}
</style>
