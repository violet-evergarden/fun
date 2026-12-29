import { clamp, damp, dampAngle } from '../core/MathUtils';
import type { PlayerState, Vec3Like } from '../core/GameTypes';
import type { CharacterBody } from '../physics/PhysicsWorld';
import type { TerrainField } from '../world/TerrainField';
import type { MoveCommand, PlayerInputProvider } from '../input/PlayerInputAdapter';
import type { DamageResult } from '../entities/EnemyConfig';
import type { Item, ItemSlot } from '../items/ItemTypes';
import { computeGearStats, salvageValue } from '../items/Equipment';
import {
  computeModifiers,
  findUpgrade,
  initialUpgrades,
  upgradeCost,
  type PlayerModifiers,
  type UpgradeId,
  type UpgradeLevels,
} from '../progression/Upgrades';
import type { AnimInput } from './PlayerAnimator';

export const PLAYER = {
  maxSpeed: 6.8,
  accel: 36,
  decel: 50,
  dodgeDistance: 6.2,
  dodgeDuration: 0.3,
  dodgeCooldown: 0.85,
  dodgeCost: 26,
  attackDuration: 0.42,
  attackCooldown: 0.46,
  attackStrikeTime: 0.14,
  staminaRegen: 24,
  staminaDelay: 0.4,
  maxStamina: 100,
  maxHealth: 100,
  healthRegen: 1.2,
  critChance: 0.2,
  critMultiplier: 1.7,
  wadingDepth: 0.28,
  wadingSpeedFactor: 0.62,
  strideLength: 2.4,
  worldRadius: 73.5,
  potionHeal: 45,
  potionCount: 3,
  dodgeInvulnTime: 0.24,
  healthRegenDelay: 5,
  hitKnockback: 5.5,
} as const;

export interface PlayerEvents {
  onAttackStrike(origin: Vec3Like, yaw: number): void;
  onDodgeStart(origin: Vec3Like, yaw: number): void;
  onFootstep(origin: Vec3Like, inWater: boolean): void;
  onHeal?(amount: number): void;
  onPlayerDeath?(): void;
}

/**
 * Player gameplay logic. Runs on the fixed timestep, moves a kinematic capsule
 * through Rapier's character controller and drives a small action state machine:
 *
 *   idle / run  ←→  attack (0.42 s, locks movement, faces cursor)
 *   any         →   dodge  (0.30 s, 6.2 m eased dash, costs stamina, 0.24 s i-frames)
 *   health <= 0 →   dead   (waits for respawn; input is drained and ignored)
 *
 * WASD is camera-relative; right-click sets a persistent walk target that is
 * cancelled by WASD or any action.
 */
export class PlayerController {
  static readonly INVENTORY_CAP = 12;

  state: PlayerState = 'idle';
  stateTime = 0;
  yaw: number;
  targetYaw: number;
  health = 100;
  stamina: number = PLAYER.maxStamina;
  attackCooldown = 0;
  dodgeCooldown = 0;
  potions = 3;
  embers = 0;
  /** Permanent ember-shrine upgrades. */
  readonly upgradeLevels: UpgradeLevels = initialUpgrades();
  /** Equipped gear per slot (null when empty). */
  readonly equipment: Record<ItemSlot, Item | null> = { weapon: null, armor: null, charm: null };
  /** Unequipped items carried by the player. */
  readonly inventory: Item[] = [];
  /** Actual HP removed by the last applied hit (after damage reduction). */
  lastDamageTaken = 0;
  private modifiers: PlayerModifiers = computeModifiers(this.upgradeLevels);
  private gearStats = computeGearStats(this.equipment);
  /** Increments whenever the navigation path changes (markers/minimap refresh). */
  pathVersion = 0;
  speedRatio = 0;
  wading = false;
  grounded = true;
  moveTarget: { x: number; z: number } | null = null;
  readonly position: Vec3Like = { x: 0, y: 0, z: 0 };
  /** Feet position at the start of the most recent fixed step (for interpolation). */
  readonly previous: Vec3Like = { x: 0, y: 0, z: 0 };
  readonly animInput: AnimInput = {
    state: 'idle',
    stateTime: 0,
    stateDuration: 0,
    speedRatio: 0,
    moving: false,
    inWater: false,
  };

  private readonly input: PlayerInputProvider;
  private readonly body: CharacterBody;
  private readonly field: TerrainField;
  private readonly events: PlayerEvents;

  private velocityX = 0;
  private velocityZ = 0;
  private verticalVelocity = 0;
  private dodgeDirX = 0;
  private dodgeDirZ = 0;
  private attackStruck = false;
  private staminaDelay = 0;
  private stepAccum = 0;
  private actualSpeed = 0;
  private lastDamageAge = 99;
  private readonly pathPoints: { x: number; z: number }[] = [];
  private pathIndex = 0;

  private readonly rawInput = { x: 0, y: 0 };
  private readonly moveDir = { x: 0, z: 0 };
  private readonly aim = { x: 0, z: 1 };
  private readonly moveResult: Vec3Like = { x: 0, y: 0, z: 0 };

  constructor(
    input: PlayerInputProvider,
    body: CharacterBody,
    field: TerrainField,
    events: PlayerEvents,
    initialYaw: number,
  ) {
    this.input = input;
    this.body = body;
    this.field = field;
    this.events = events;
    this.yaw = initialYaw;
    this.targetYaw = initialYaw;
    this.aim.x = Math.sin(initialYaw);
    this.aim.z = Math.cos(initialYaw);
    this.position.x = body.feetX;
    this.position.y = body.feetY;
    this.position.z = body.feetZ;
    this.previous.x = this.position.x;
    this.previous.y = this.position.y;
    this.previous.z = this.position.z;
  }

  get attackReady(): number {
    return 1 - clamp(this.attackCooldown / PLAYER.attackCooldown, 0, 1);
  }

  get dodgeReady(): number {
    return 1 - clamp(this.dodgeCooldown / this.dodgeCooldownTotal, 0, 1);
  }

  get maxHealth(): number {
    return this.modifiers.maxHealth + Math.round(this.gearStats.maxHealthBonus);
  }

  get maxPotions(): number {
    return this.modifiers.maxPotions;
  }

  get damageMultiplier(): number {
    return this.modifiers.damageMultiplier + this.gearStats.damageBonus;
  }

  get critChance(): number {
    return Math.min(0.75, PLAYER.critChance + this.gearStats.critChanceBonus);
  }

  get critMultiplier(): number {
    return PLAYER.critMultiplier + this.gearStats.critDamageBonus;
  }

  get damageReduction(): number {
    return Math.min(0.6, Math.max(0, this.gearStats.damageReduction));
  }

  get potionHeal(): number {
    return PLAYER.potionHeal + Math.round(this.gearStats.potionHealBonus);
  }

  get dodgeCooldownTotal(): number {
    return Math.max(0.35, this.modifiers.dodgeCooldown - this.gearStats.dodgeCooldownReduction);
  }

  get dodgeCost(): number {
    return this.modifiers.dodgeCost;
  }

  get speed(): number {
    return this.actualSpeed;
  }

  get isDead(): boolean {
    return this.state === 'dead';
  }

  private clearPath(): void {
    if (this.pathPoints.length === 0 && this.moveTarget === null) return;
    this.pathPoints.length = 0;
    this.pathIndex = 0;
    this.moveTarget = null;
    this.pathVersion += 1;
  }

  private setPath(command: MoveCommand): void {
    this.pathPoints.length = 0;
    for (const p of command.path) this.pathPoints.push(p);
    this.pathIndex = 0;
    this.moveTarget = { x: command.target.x, z: command.target.z };
    this.pathVersion += 1;
  }

  /** Cancel any pending click-to-move navigation and horizontal momentum. */
  cancelPath(): void {
    this.clearPath();
    this.velocityX = 0;
    this.velocityZ = 0;
  }

  /** Remaining navigation waypoints (allocates; call only when the path changes). */
  getRemainingPath(): { x: number; z: number }[] {
    return this.pathPoints.slice(this.pathIndex);
  }

  addEmber(value: number): void {
    this.embers += value;
  }

  /** Restore one potion charge; returns false when already full. */
  addPotion(): boolean {
    if (this.potions >= this.maxPotions) return false;
    this.potions += 1;
    return true;
  }

  private refreshGear(): void {
    this.gearStats = computeGearStats(this.equipment);
    if (this.health > this.maxHealth) this.health = this.maxHealth;
  }

  /** Try to add an item to the pack; returns false when the pack is full. */
  pickupItem(item: Item): boolean {
    if (this.inventory.length >= PlayerController.INVENTORY_CAP) return false;
    this.inventory.push(item);
    return true;
  }

  /** Equip the inventory item at `index`, returning the replaced item to the pack. */
  equipItem(index: number): boolean {
    const item = this.inventory[index];
    if (!item) return false;
    const previous = this.equipment[item.slot] ?? null;
    this.inventory.splice(index, 1);
    this.equipment[item.slot] = item;
    if (previous) this.inventory.push(previous);
    this.refreshGear();
    return true;
  }

  /** Move an equipped item back to the pack (fails when the pack is full). */
  unequipItem(slot: ItemSlot): boolean {
    const item = this.equipment[slot] ?? null;
    if (!item) return false;
    if (this.inventory.length >= PlayerController.INVENTORY_CAP) return false;
    this.equipment[slot] = null;
    this.inventory.push(item);
    this.refreshGear();
    return true;
  }

  /** Salvage an inventory item into embers; returns the ember value gained. */
  salvageItem(index: number): number | null {
    const item = this.inventory[index];
    if (!item) return null;
    const value = salvageValue(item);
    this.inventory.splice(index, 1);
    this.embers += value;
    return value;
  }

  /** Restore persistent progress loaded from a save file. */
  applyProgress(progress: {
    embers: number;
    upgrades: UpgradeLevels;
    equipment: Partial<Record<ItemSlot, Item | null>>;
    inventory: Item[];
  }): void {
    this.embers = Math.max(0, Math.floor(progress.embers));
    for (const id of Object.keys(this.upgradeLevels) as UpgradeId[]) {
      this.upgradeLevels[id] = progress.upgrades[id] ?? 0;
    }
    for (const slot of ['weapon', 'armor', 'charm'] as ItemSlot[]) {
      this.equipment[slot] = progress.equipment[slot] ?? null;
    }
    this.inventory.length = 0;
    for (const item of progress.inventory) {
      if (this.inventory.length < PlayerController.INVENTORY_CAP) this.inventory.push(item);
    }
    this.modifiers = computeModifiers(this.upgradeLevels);
    this.refreshGear();
    this.health = this.maxHealth;
    this.stamina = PLAYER.maxStamina;
    this.potions = this.maxPotions;
  }

  /** Snapshot of the effective combat stats (derived from upgrades + gear). */
  getModifierSummary(): {
    damageMultiplier: number;
    critChance: number;
    critMultiplier: number;
    maxHealth: number;
    damageReduction: number;
    potionHeal: number;
    dodgeCooldown: number;
    maxPotions: number;
  } {
    return {
      damageMultiplier: this.damageMultiplier,
      critChance: this.critChance,
      critMultiplier: this.critMultiplier,
      maxHealth: this.maxHealth,
      damageReduction: this.damageReduction,
      potionHeal: this.potionHeal,
      dodgeCooldown: this.dodgeCooldownTotal,
      maxPotions: this.maxPotions,
    };
  }

  /** Spend embers at the shrine; returns the outcome and cost. */
  purchaseUpgrade(id: UpgradeId): { ok: boolean; reason?: 'max' | 'embers'; cost?: number } {
    const def = findUpgrade(id);
    const cost = upgradeCost(def, this.upgradeLevels[id]);
    if (cost === null) return { ok: false, reason: 'max' };
    if (this.embers < cost) return { ok: false, reason: 'embers' };
    this.embers -= cost;
    this.upgradeLevels[id] += 1;
    this.modifiers = computeModifiers(this.upgradeLevels);
    if (id === 'vigor') {
      this.health = this.maxHealth;
    } else if (id === 'alchemy') {
      this.potions = Math.min(this.maxPotions, this.potions + 1);
    }
    return { ok: true, cost };
  }

  /** Dodge grants brief invulnerability frames at the start of the dash. */
  get isInvulnerable(): boolean {
    return this.state === 'dodge' && this.stateTime <= PLAYER.dodgeInvulnTime;
  }

  /**
   * Apply incoming damage. Returns 'hit' when applied, 'dodged' when the
   * player was inside dodge i-frames and 'ignored' when already dead.
   */
  takeDamage(amount: number, fromX: number, fromZ: number): DamageResult {
    if (this.state === 'dead') return 'ignored';
    if (this.isInvulnerable) return 'dodged';
    const applied = Math.max(1, Math.round(amount * (1 - this.damageReduction)));
    this.lastDamageTaken = applied;
    this.health = Math.max(0, this.health - applied);
    this.lastDamageAge = 0;
    const dx = this.position.x - fromX;
    const dz = this.position.z - fromZ;
    const len = Math.hypot(dx, dz) || 1;
    this.velocityX += (dx / len) * PLAYER.hitKnockback;
    this.velocityZ += (dz / len) * PLAYER.hitKnockback;
    this.clearPath();
    if (this.state === 'attack') {
      this.state = 'idle';
      this.stateTime = 0;
    }
    if (this.health <= 0) {
      this.state = 'dead';
      this.stateTime = 0;
      this.velocityX = 0;
      this.velocityZ = 0;
      this.events.onPlayerDeath?.();
    }
    return 'hit';
  }

  /** Restore the player at the camp spawn after death. */
  respawn(x: number, feetY: number, z: number, yaw: number): void {
    this.body.setFeetPosition(x, feetY + 0.05, z);
    this.position.x = this.body.feetX;
    this.position.y = this.body.feetY;
    this.position.z = this.body.feetZ;
    this.previous.x = this.position.x;
    this.previous.y = this.position.y;
    this.previous.z = this.position.z;
    this.health = this.maxHealth;
    this.stamina = PLAYER.maxStamina;
    this.potions = this.maxPotions;
    this.state = 'idle';
    this.stateTime = 0;
    this.yaw = yaw;
    this.targetYaw = yaw;
    this.aim.x = Math.sin(yaw);
    this.aim.z = Math.cos(yaw);
    this.velocityX = 0;
    this.velocityZ = 0;
    this.verticalVelocity = 0;
    this.attackCooldown = 0;
    this.dodgeCooldown = 0;
    this.staminaDelay = 0;
    this.lastDamageAge = 99;
    this.clearPath();
    this.attackStruck = false;
    this.speedRatio = 0;
    this.wading = false;
    const a = this.animInput;
    a.state = 'idle';
    a.stateTime = 0;
    a.stateDuration = 0;
    a.speedRatio = 0;
    a.moving = false;
  }

  private startDodge(dx: number, dz: number): void {
    let dirX = dx;
    let dirZ = dz;
    const len = Math.hypot(dirX, dirZ);
    if (len < 1e-4) {
      dirX = Math.sin(this.yaw);
      dirZ = Math.cos(this.yaw);
    } else {
      dirX /= len;
      dirZ /= len;
    }
    this.state = 'dodge';
    this.stateTime = 0;
    this.dodgeDirX = dirX;
    this.dodgeDirZ = dirZ;
    this.targetYaw = Math.atan2(dirX, dirZ);
    this.dodgeCooldown = this.dodgeCooldownTotal;
    this.stamina = Math.max(0, this.stamina - this.dodgeCost);
    this.staminaDelay = PLAYER.staminaDelay;
    this.clearPath();
    this.velocityX = 0;
    this.velocityZ = 0;
    this.events.onDodgeStart(this.position, this.targetYaw);
  }

  /** Damp the locomotion ratio to zero (used while dead). */
  private spawnRatioReset(): void {
    this.speedRatio = 0;
  }

  private startAttack(): void {
    this.state = 'attack';
    this.stateTime = 0;
    this.attackStruck = false;
    this.attackCooldown = PLAYER.attackCooldown;
    this.targetYaw = Math.atan2(this.aim.x, this.aim.z);
    this.clearPath();
    this.velocityX = 0;
    this.velocityZ = 0;
  }

  fixedUpdate(dt: number): void {
    this.previous.x = this.position.x;
    this.previous.y = this.position.y;
    this.previous.z = this.position.z;

    this.stateTime += dt;
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.dodgeCooldown = Math.max(0, this.dodgeCooldown - dt);
    this.staminaDelay = Math.max(0, this.staminaDelay - dt);
    this.lastDamageAge += dt;
    if (this.state !== 'dodge' && this.staminaDelay <= 0 && this.stamina < PLAYER.maxStamina) {
      this.stamina = Math.min(PLAYER.maxStamina, this.stamina + PLAYER.staminaRegen * dt);
    }
    if (
      this.lastDamageAge > PLAYER.healthRegenDelay &&
      this.health > 0 &&
      this.health < this.maxHealth
    ) {
      this.health = Math.min(this.maxHealth, this.health + PLAYER.healthRegen * dt);
    }

    // --- Dead: ignore input, settle on the ground until respawn ------------
    if (this.state === 'dead') {
      this.input.getMoveVector(this.rawInput);
      this.input.getAimDirection(this.position, this.aim);
      this.input.takeMoveCommand();
      this.input.consumeAttack();
      this.input.consumeDodge();
      this.input.consumePotion();
      this.velocityX = 0;
      this.velocityZ = 0;
      this.clearPath();
      this.spawnRatioReset();
      if (this.body.isGrounded) {
        this.verticalVelocity = -2.5;
      } else {
        this.verticalVelocity = Math.max(this.verticalVelocity - 30 * dt, -45);
      }
      const grounded = this.body.move(0, this.verticalVelocity * dt, 0, this.moveResult);
      this.grounded = grounded;
      if (grounded && this.verticalVelocity < 0) this.verticalVelocity = 0;
      this.position.x = this.body.feetX;
      this.position.y = this.body.feetY;
      this.position.z = this.body.feetZ;
      this.actualSpeed = 0;
      const deadAnim = this.animInput;
      deadAnim.state = 'dead';
      deadAnim.stateTime = this.stateTime;
      deadAnim.stateDuration = 0.55;
      deadAnim.speedRatio = 0;
      deadAnim.moving = false;
      deadAnim.inWater = this.wading;
      return;
    }

    // --- Gather intent -----------------------------------------------------
    const hasMoveInput = this.input.getMoveVector(this.rawInput);
    if (hasMoveInput) {
      this.input.getMoveDirection(this.rawInput.x, this.rawInput.y, this.moveDir);
    }
    this.input.getAimDirection(this.position, this.aim);
    const moveCommand = this.input.takeMoveCommand();
    if (moveCommand) this.setPath(moveCommand);
    if (hasMoveInput) this.clearPath();

    const wantAttack = this.input.consumeAttack() || this.input.isAttackHeld();
    const wantDodge = this.input.consumeDodge();
    const wantPotion = this.input.consumePotion();

    if (wantPotion && this.potions > 0 && this.health < this.maxHealth) {
      this.potions -= 1;
      const healed = Math.min(this.potionHeal, this.maxHealth - this.health);
      this.health += healed;
      this.lastDamageAge = 0;
      this.events.onHeal?.(Math.round(healed));
    }

    // --- Action transitions -------------------------------------------------
    if (
      wantDodge &&
      this.state !== 'dodge' &&
      this.dodgeCooldown <= 0 &&
      this.stamina >= this.dodgeCost
    ) {
      let dx = this.aim.x;
      let dz = this.aim.z;
      if (this.state !== 'attack' && hasMoveInput) {
        dx = this.moveDir.x;
        dz = this.moveDir.z;
      }
      this.startDodge(dx, dz);
    } else if (
      wantAttack &&
      this.state !== 'dodge' &&
      this.state !== 'attack' &&
      this.attackCooldown <= 0
    ) {
      this.startAttack();
    }

    this.wading = this.field.waterDepthAt(this.position.x, this.position.z) > PLAYER.wadingDepth;

    // --- Per-state movement -------------------------------------------------
    let moveX = 0;
    let moveZ = 0;
    switch (this.state) {
      case 'dodge': {
        const dur = PLAYER.dodgeDuration;
        const tOld = clamp((this.stateTime - dt) / dur, 0, 1);
        const tNew = clamp(this.stateTime / dur, 0, 1);
        const fOld = 1 - (1 - tOld) * (1 - tOld);
        const fNew = 1 - (1 - tNew) * (1 - tNew);
        const step = (fNew - fOld) * PLAYER.dodgeDistance;
        moveX = this.dodgeDirX * step;
        moveZ = this.dodgeDirZ * step;
        this.velocityX = 0;
        this.velocityZ = 0;
        this.yaw = dampAngle(this.yaw, this.targetYaw, 22, dt);
        if (this.stateTime >= dur) {
          this.state = 'idle';
          this.stateTime = 0;
        }
        break;
      }
      case 'attack': {
        this.velocityX = 0;
        this.velocityZ = 0;
        this.targetYaw = Math.atan2(this.aim.x, this.aim.z);
        this.yaw = dampAngle(this.yaw, this.targetYaw, 24, dt);
        if (!this.attackStruck && this.stateTime >= PLAYER.attackStrikeTime) {
          this.attackStruck = true;
          this.events.onAttackStrike(this.position, this.yaw);
        }
        if (this.stateTime >= PLAYER.attackDuration) {
          this.state = 'idle';
          this.stateTime = 0;
        }
        break;
      }
      default: {
        let dirX = 0;
        let dirZ = 0;
        let speedScale = 1;
        if (hasMoveInput) {
          dirX = this.moveDir.x;
          dirZ = this.moveDir.z;
        } else if (this.pathPoints.length > 0) {
          // Follow A* waypoints; skip any that are already within reach.
          while (this.pathIndex < this.pathPoints.length) {
            const wp = this.pathPoints[this.pathIndex];
            const dx = wp.x - this.position.x;
            const dz = wp.z - this.position.z;
            const dist = Math.hypot(dx, dz);
            const isLast = this.pathIndex === this.pathPoints.length - 1;
            if (dist < (isLast ? 0.4 : 0.55)) {
              this.pathIndex += 1;
              continue;
            }
            dirX = dx / dist;
            dirZ = dz / dist;
            if (isLast) speedScale = clamp(dist / 1.0, 0.35, 1);
            break;
          }
          if (this.pathIndex >= this.pathPoints.length) this.clearPath();
        }
        const hasDir = dirX !== 0 || dirZ !== 0;
        const maxSpeed = PLAYER.maxSpeed * (this.wading ? PLAYER.wadingSpeedFactor : 1);
        if (hasDir) {
          const dvx = dirX * maxSpeed * speedScale - this.velocityX;
          const dvz = dirZ * maxSpeed * speedScale - this.velocityZ;
          const dvLen = Math.hypot(dvx, dvz);
          if (dvLen > 1e-5) {
            const k = Math.min(1, (PLAYER.accel * dt) / dvLen);
            this.velocityX += dvx * k;
            this.velocityZ += dvz * k;
          }
          this.targetYaw = Math.atan2(dirX, dirZ);
        } else {
          const speed = Math.hypot(this.velocityX, this.velocityZ);
          if (speed > 0) {
            const drop = Math.min(speed, PLAYER.decel * dt);
            const k = (speed - drop) / speed;
            this.velocityX *= k;
            this.velocityZ *= k;
            if (speed - drop < 0.04) {
              this.velocityX = 0;
              this.velocityZ = 0;
            }
          }
        }
        this.yaw = dampAngle(this.yaw, this.targetYaw, 14, dt);
        moveX = this.velocityX * dt;
        moveZ = this.velocityZ * dt;

        const movingNow = Math.hypot(this.velocityX, this.velocityZ) > 0.4;
        if (movingNow && this.state !== 'run') {
          this.state = 'run';
          this.stateTime = 0;
        } else if (!movingNow && this.state === 'run') {
          this.state = 'idle';
          this.stateTime = 0;
        }
        break;
      }
    }

    // --- Vertical motion + Rapier character controller ----------------------
    if (this.body.isGrounded) {
      this.verticalVelocity = -2.5;
    } else {
      this.verticalVelocity = Math.max(this.verticalVelocity - 30 * dt, -45);
    }
    const desiredY = this.verticalVelocity * dt;
    const grounded = this.body.move(moveX, desiredY, moveZ, this.moveResult);
    this.grounded = grounded;
    if (grounded && this.verticalVelocity < 0) this.verticalVelocity = 0;

    this.position.x = this.body.feetX;
    this.position.y = this.body.feetY;
    this.position.z = this.body.feetZ;

    // Soft circular world boundary (keeps the player on the terrain trimesh).
    const radial = Math.hypot(this.position.x, this.position.z);
    if (radial > PLAYER.worldRadius) {
      const k = PLAYER.worldRadius / radial;
      this.position.x *= k;
      this.position.z *= k;
      this.body.setFeetPosition(this.position.x, this.position.y + 0.15, this.position.z);
      this.position.y = this.body.feetY;
      this.velocityX = 0;
      this.velocityZ = 0;
      this.clearPath();
    }

    // --- Derived animation / feedback data ----------------------------------
    this.actualSpeed = Math.hypot(this.moveResult.x, this.moveResult.z) / dt;
    this.speedRatio = damp(
      this.speedRatio,
      clamp(this.actualSpeed / PLAYER.maxSpeed, 0, 1.15),
      12,
      dt,
    );

    if (this.state === 'run' && grounded) {
      this.stepAccum += this.actualSpeed * dt;
      if (this.stepAccum >= PLAYER.strideLength) {
        this.stepAccum = 0;
        this.events.onFootstep(this.position, this.wading);
      }
    } else if (this.state !== 'run') {
      this.stepAccum = Math.min(this.stepAccum, PLAYER.strideLength * 0.5);
    }

    const a = this.animInput;
    a.state = this.state;
    a.stateTime = this.stateTime;
    a.stateDuration =
      this.state === 'attack'
        ? PLAYER.attackDuration
        : this.state === 'dodge'
          ? PLAYER.dodgeDuration
          : 0;
    a.speedRatio = this.speedRatio;
    a.moving = this.state === 'run';
    a.inWater = this.wading;
  }
}
