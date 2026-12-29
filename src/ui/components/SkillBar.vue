<script setup lang="ts">
import { computed } from 'vue';
import { useGameStore } from '@/ui/stores/gameStore';

const store = useGameStore();

interface Slot {
  id: 'attack' | 'dodge' | 'move' | 'potion';
  key: string;
  name: string;
  hint: string;
  cooldown: number;
  active: boolean;
  disabled: boolean;
  badge?: number;
}

const slots = computed<Slot[]>(() => {
  const t = store.telemetry;
  return [
    {
      id: 'attack',
      key: '左键',
      name: '裂空斩',
      hint: '朝光标方向挥砍',
      cooldown: 1 - t.attackReady,
      active: t.state === 'attack',
      disabled: false,
    },
    {
      id: 'dodge',
      key: '空格',
      name: '影步',
      hint: '消耗 26 耐力 · 6.2 米突进',
      cooldown: 1 - t.dodgeReady,
      active: t.state === 'dodge',
      disabled: t.stamina < 26,
    },
    {
      id: 'move',
      key: '右键',
      name: '移行',
      hint: '点击地面移动 / 按住 WASD',
      cooldown: 0,
      active: t.state === 'run',
      disabled: false,
    },
    {
      id: 'potion',
      key: 'Q',
      name: '余烬药剂',
      hint: `回复 45 生命 · 余 ${t.potions}/${t.maxPotions}`,
      cooldown: 0,
      active: false,
      disabled: t.potions <= 0 || t.health >= t.maxHealth || t.state === 'dead',
      badge: t.potions,
    },
  ];
});

const stateLabel = computed(() => {
  const map: Record<string, string> = {
    idle: '静立',
    run: '疾行',
    attack: '挥砍',
    dodge: '影步',
    dead: '陨落',
  };
  return map[store.telemetry.state] ?? store.telemetry.state;
});
</script>

<template>
  <div class="skillbar">
    <div class="skillbar__state">
      <span class="skillbar__state-key">姿态</span>
      <span class="skillbar__state-value">{{ stateLabel }}</span>
      <span v-if="store.telemetry.wading" class="skillbar__wading">涉水</span>
    </div>
    <div class="skillbar__slots">
      <div
        v-for="slot in slots"
        :key="slot.id"
        class="slot"
        :class="{
          'slot--active': slot.active,
          'slot--disabled': slot.disabled,
          'slot--cooling': slot.cooldown > 0.01,
        }"
        :title="slot.hint"
      >
        <div class="slot__icon">
          <svg v-if="slot.id === 'attack'" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M4.5 19.5c1.2-6.3 5.6-11.4 12.6-13.8l2.4 2.4C17.1 15.1 12 19.5 5.7 20.7L4.3 20.7z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linejoin="round"
            />
            <path
              d="M15.5 4.5l4 4M18 8l2.5-2.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
            <path
              d="M3.5 20.5l3.2-3.2"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
            />
          </svg>
          <svg v-else-if="slot.id === 'dodge'" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M3 7h9M2 12h11M4 17h9"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              opacity="0.65"
            />
            <path
              d="M13 6l5 6-5 6"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <path
              d="M17.5 6l4 6-4 6"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              opacity="0.55"
            />
          </svg>
          <svg v-else-if="slot.id === 'move'" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="5.5" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5" />
            <path
              d="M12 10v6M8.5 21l3.5-5 3.5 5M8 13.5h8"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M10 3h4M10.5 3v4.2L6.2 17.4A2.4 2.4 0 0 0 8.4 21h7.2a2.4 2.4 0 0 0 2.2-3.6L13.5 7.2V3"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <path
              d="M8 14.5c2.2 1.4 5.8 1.4 8 0M9.4 16.8c1.5.8 3.8.8 5.2 0"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
            <circle cx="12" cy="17.8" r="1.1" fill="currentColor" />
          </svg>
        </div>
        <div class="slot__cooldown" :style="{ '--cd': `${slot.cooldown}turn` }"></div>
        <div v-if="slot.badge !== undefined" class="slot__badge">{{ slot.badge }}</div>
        <div class="slot__key">{{ slot.key }}</div>
      </div>
    </div>
    <div class="skillbar__names">
      <div
        v-for="slot in slots"
        :key="slot.id"
        class="skillbar__name"
        :class="{ 'skillbar__name--active': slot.active }"
      >
        <span class="skillbar__name-title">{{ slot.name }}</span>
        <span class="skillbar__name-hint">{{ slot.hint }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.skillbar {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.skillbar__state {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-family: var(--font-ui);
  font-size: 11px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--parchment-dim);
  text-shadow: 0 1px 3px #000;
}

.skillbar__state-value {
  color: var(--gold);
  letter-spacing: 0.12em;
}

.skillbar__wading {
  padding: 1px 7px;
  border: 1px solid rgba(124, 184, 190, 0.5);
  border-radius: 2px;
  color: #a9d6da;
  font-size: 10px;
  letter-spacing: 0.12em;
}

.skillbar__slots {
  display: flex;
  gap: 10px;
}

.slot {
  position: relative;
  width: 60px;
  height: 60px;
  border-radius: 4px;
  background:
    radial-gradient(circle at 50% 28%, rgba(84, 70, 44, 0.55) 0%, rgba(14, 16, 14, 0.92) 68%),
    #0c0f0d;
  box-shadow:
    inset 0 0 0 1px rgba(176, 144, 82, 0.6),
    inset 0 0 0 3px rgba(10, 12, 10, 0.9),
    inset 0 0 0 4px rgba(176, 144, 82, 0.22),
    0 6px 16px rgba(0, 0, 0, 0.6);
  overflow: hidden;
  transition:
    box-shadow 0.15s ease,
    transform 0.15s ease;
}

.slot--active {
  transform: translateY(-2px);
  box-shadow:
    inset 0 0 0 1px rgba(240, 196, 110, 0.95),
    inset 0 0 0 3px rgba(10, 12, 10, 0.9),
    inset 0 0 0 4px rgba(240, 196, 110, 0.4),
    0 0 18px rgba(255, 170, 70, 0.45),
    0 6px 16px rgba(0, 0, 0, 0.6);
}

.slot--disabled {
  filter: grayscale(0.7) brightness(0.7);
}

.slot__icon {
  position: absolute;
  inset: 11px 11px 13px 11px;
  color: #d9bd82;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.8));
}

.slot__icon svg {
  width: 100%;
  height: 100%;
}

.slot--active .slot__icon {
  color: #ffe2a6;
}

.slot__cooldown {
  position: absolute;
  inset: 0;
  background: conic-gradient(rgba(4, 6, 5, 0.82) var(--cd, 0turn), transparent 0);
  pointer-events: none;
}

.slot__badge {
  position: absolute;
  top: 3px;
  right: 4px;
  min-width: 16px;
  padding: 0 4px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  line-height: 16px;
  color: #ffe2a6;
  background: rgba(10, 8, 6, 0.85);
  border: 1px solid rgba(200, 164, 92, 0.55);
  border-radius: 8px;
  z-index: 2;
}

.slot__key {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 2px 0 3px;
  text-align: center;
  font-family: var(--font-ui);
  font-size: 10px;
  letter-spacing: 0.1em;
  color: #cbb27c;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.85), rgba(0, 0, 0, 0));
}

.skillbar__names {
  display: flex;
  gap: 10px;
}

.skillbar__name {
  width: 60px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  text-align: center;
  text-shadow: 0 1px 3px #000;
}

.skillbar__name-title {
  font-family: var(--font-display);
  font-size: 12px;
  color: var(--parchment);
  letter-spacing: 0.06em;
}

.skillbar__name--active .skillbar__name-title {
  color: #ffe0a0;
}

.skillbar__name-hint {
  font-family: var(--font-ui);
  font-size: 9px;
  line-height: 1.35;
  color: rgba(214, 198, 165, 0.55);
  min-height: 12px;
}
</style>
