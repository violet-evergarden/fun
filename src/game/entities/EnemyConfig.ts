/** Pure combat rules & enemy tuning shared by gameplay, tests and UI. */

export type EnemyKind = 'wraith' | 'brute';

export type DamageResult = 'hit' | 'dodged' | 'ignored';

export type EnemyAiState = 'idle' | 'chase' | 'windup' | 'recover' | 'hitstun' | 'dying' | 'dead';

export interface EnemyStats {
  kind: EnemyKind;
  name: string;
  maxHp: number;
  moveSpeed: number;
  aggroRadius: number;
  leashRadius: number;
  /** Distance at which the enemy begins its attack windup. */
  attackRange: number;
  /** Reach of the strike at the end of the windup. */
  attackHitRange: number;
  attackHalfAngleDeg: number;
  damage: number;
  windupTime: number;
  recoverTime: number;
  hitstunTime: number;
  /** Collision capsule radius. */
  radius: number;
  /** Collision capsule half height of the cylindrical section. */
  halfHeight: number;
  scale: number;
  knockbackScale: number;
  respawnTime: number;
}

export const ENEMY_STATS: Record<EnemyKind, EnemyStats> = {
  wraith: {
    kind: 'wraith',
    name: '灰烬游魂',
    maxHp: 70,
    moveSpeed: 4.0,
    aggroRadius: 12,
    leashRadius: 30,
    attackRange: 1.75,
    attackHitRange: 2.45,
    attackHalfAngleDeg: 70,
    damage: 10,
    windupTime: 0.5,
    recoverTime: 0.45,
    hitstunTime: 0.2,
    radius: 0.42,
    halfHeight: 0.55,
    scale: 1.0,
    knockbackScale: 4.6,
    respawnTime: 14,
  },
  brute: {
    kind: 'brute',
    name: '腐枝巨怪',
    maxHp: 170,
    moveSpeed: 2.7,
    aggroRadius: 11,
    leashRadius: 26,
    attackRange: 2.1,
    attackHitRange: 2.95,
    attackHalfAngleDeg: 75,
    damage: 19,
    windupTime: 0.72,
    recoverTime: 0.65,
    hitstunTime: 0.12,
    radius: 0.62,
    halfHeight: 0.75,
    scale: 1.38,
    knockbackScale: 2.2,
    respawnTime: 16,
  },
};

/**
 * Melee arc test on the XZ plane. `dirX/dirZ` is the attacker's unit facing
 * vector; `targetRadius` widens both reach and arc so bulky targets are easier
 * to hit, matching how a swept blade would feel.
 */
export function isInMeleeArc(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  targetX: number,
  targetZ: number,
  range: number,
  halfAngleRad: number,
  targetRadius = 0,
): boolean {
  const dx = targetX - originX;
  const dz = targetZ - originZ;
  const dist = Math.hypot(dx, dz);
  if (dist > range + targetRadius) return false;
  if (dist < 1e-4) return true;
  const len = Math.hypot(dirX, dirZ) || 1;
  const dot = (dx * dirX + dz * dirZ) / (dist * len);
  const anglePad =
    targetRadius > 0 ? Math.asin(Math.min(1, targetRadius / Math.max(dist, targetRadius))) : 0;
  return dot >= Math.cos(Math.min(Math.PI, halfAngleRad + anglePad));
}

export interface DamageRoll {
  amount: number;
  crit: boolean;
}

/** Damage roll with triangular variance around `base` and an optional crit. */
export function rollDamage(
  rng: () => number,
  base: number,
  variance: number,
  critChance: number,
  critMultiplier: number,
): DamageRoll {
  const crit = rng() < critChance;
  const raw = base * (1 + (rng() - 0.5) * 2 * variance);
  const amount = Math.max(1, Math.round(raw * (crit ? critMultiplier : 1)));
  return { amount, crit };
}
