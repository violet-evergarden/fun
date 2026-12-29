<script setup lang="ts">
import { useGameStore } from '@/ui/stores/gameStore';

const store = useGameStore();

const controls: { keys: string; label: string }[] = [
  { keys: 'W A S D', label: '移动（镜头相对）' },
  { keys: '右键', label: '点击地面移动（A* 寻路）' },
  { keys: '左键', label: '朝光标方向挥砍' },
  { keys: '空格', label: '影步闪避（0.24s 无敌帧）' },
  { keys: 'Q', label: '饮下余烬药剂（回复 45 生命）' },
  { keys: '滚轮', label: '缩放镜头' },
  { keys: 'Z / C · 中键拖动', label: '旋转镜头（角度受限）' },
  { keys: 'R', label: '倒下后重返营地' },
  { keys: 'E', label: '在灰烬祭坛旁开启强化面板' },
  { keys: 'I', label: '打开背包与装备栏' },
  { keys: 'M', label: '音效开关（程序化合成）' },
  { keys: 'H / F3', label: '切换操作提示 / 性能面板' },
];
</script>

<template>
  <div class="zone">
    <div class="zone__plate">
      <span class="zone__chapter">第一章</span>
      <h1 class="zone__title">灰烬之森</h1>
      <span class="zone__subtitle">ASHEN WOOD</span>
    </div>

    <transition name="zone-fade">
      <ul v-if="store.showHelp" class="zone__help">
        <li v-for="item in controls" :key="item.keys" class="zone__help-row">
          <kbd class="zone__key">{{ item.keys }}</kbd>
          <span class="zone__desc">{{ item.label }}</span>
        </li>
      </ul>
    </transition>
  </div>
</template>

<style scoped>
.zone {
  display: flex;
  flex-direction: column;
  gap: 14px;
  pointer-events: none;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.85);
}

.zone__plate {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding-left: 14px;
  border-left: 2px solid rgba(200, 164, 92, 0.75);
}

.zone__chapter {
  font-family: var(--font-ui);
  font-size: 10px;
  letter-spacing: 0.42em;
  color: rgba(214, 198, 165, 0.68);
}

.zone__title {
  margin: 3px 0 2px;
  font-family: var(--font-display);
  font-size: 30px;
  font-weight: 600;
  letter-spacing: 0.2em;
  color: #ecdcb8;
  text-shadow:
    0 2px 10px rgba(0, 0, 0, 0.9),
    0 0 22px rgba(200, 150, 70, 0.22);
}

.zone__subtitle {
  font-family: var(--font-ui);
  font-size: 9px;
  letter-spacing: 0.48em;
  color: rgba(200, 164, 92, 0.72);
}

.zone__help {
  list-style: none;
  margin: 0;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  background: linear-gradient(150deg, rgba(10, 14, 12, 0.66) 0%, rgba(6, 8, 7, 0.5) 100%);
  border: 1px solid rgba(168, 138, 78, 0.22);
  border-radius: 3px;
  backdrop-filter: blur(2px);
  max-width: 268px;
}

.zone__help-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-family: var(--font-ui);
  font-size: 11px;
  line-height: 1.35;
}

.zone__key {
  flex: 0 0 auto;
  min-width: 72px;
  padding: 1px 6px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.03em;
  color: #e2c88e;
  background: rgba(16, 13, 9, 0.9);
  border: 1px solid rgba(168, 138, 78, 0.45);
  border-radius: 2px;
  box-shadow: inset 0 -1px 0 rgba(0, 0, 0, 0.7);
}

.zone__desc {
  color: rgba(228, 214, 184, 0.8);
  letter-spacing: 0.04em;
}

.zone-fade-enter-active,
.zone-fade-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.zone-fade-enter-from,
.zone-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
