import * as THREE from 'three';
import { clamp, dampAngle, lerp, smoothstep } from '../core/MathUtils';
import type { CharacterBody } from '../physics/PhysicsWorld';
import type { CameraRig } from '../camera/CameraRig';
import type { Effects } from '../effects/Effects';
import { PLAYABLE_RADIUS } from '../world/Layout';
import type { Pathfinder } from '../navigation/Pathfinder';
import {
  isInMeleeArc,
  type DamageResult,
  type EnemyAiState,
  type EnemyKind,
  type EnemyStats,
} from './EnemyConfig';
import type { EnemyGeometrySet } from './EnemyGeometry';
import { ENEMY_MODEL } from './EnemyGeometry';

export type { DamageResult } from './EnemyConfig';

/** What an enemy needs from the player (implemented by PlayerController). */
export interface CombatPlayer {
  readonly position: { x: number; y: number; z: number };
  readonly isDead: boolean;
  readonly isInvulnerable: boolean;
  /** Sword damage multiplier from ember-shrine upgrades + equipment. */
  readonly damageMultiplier: number;
  /** Crit chance / multiplier after upgrades + equipment affixes. */
  readonly critChance: number;
  readonly critMultiplier: number;
  /** Fraction of incoming damage ignored by armor (0..0.6). */
  readonly damageReduction: number;
  takeDamage(amount: number, fromX: number, fromZ: number): DamageResult;
}

export interface EnemyDeps {
  scene: THREE.Scene;
  cameraRig: CameraRig;
  pathfinder: Pathfinder;
  getPlayer: () => CombatPlayer;
  effects: Effects;
  geometries: EnemyGeometrySet;
  barGeometries: { bg: THREE.BufferGeometry; fill: THREE.BufferGeometry };
  barMaterials: { bg: THREE.Material; fill: THREE.Material };
  onDied: (enemy: Enemy) => void;
  onStrike: (enemy: Enemy, result: DamageResult, amount: number) => void;
  /** Ranged casters ask the manager to launch a projectile on this frame. */
  onCast?: (enemy: Enemy) => void;
}

export interface EnemyInit {
  index: number;
  kind: EnemyKind;
  stats: EnemyStats;
  body: CharacterBody;
  spawnX: number;
  spawnZ: number;
  spawnY: number;
  homeYaw: number;
  deps: EnemyDeps;
}

const UP = new THREE.Vector3(0, 1, 0);
const scratchQuat = new THREE.Quaternion();

/**
 * One hostile creature: kinematic capsule body + AI state machine
 * (idle → chase → windup → recover, plus hitstun / dying / dead) and a
 * procedural wraith/brute renderer with hit flash and a billboard health bar.
 */
export class Enemy {
  readonly index: number;
  readonly kind: EnemyKind;
  readonly stats: EnemyStats;
  readonly spawnX: number;
  readonly spawnZ: number;
  readonly spawnY: number;
  readonly radius: number;
  readonly position = { x: 0, y: 0, z: 0 };
  readonly previous = { x: 0, y: 0, z: 0 };
  /** `alive` means targetable (idle/chase/windup/recover/hitstun); dying/dead are false. */
  alive = true;
  hp: number;
  readonly maxHp: number;
  aiState: EnemyAiState = 'idle';
  stateTime = 0;
  aggro = false;
  yaw: number;
  targetYaw: number;

  private readonly deps: EnemyDeps;
  private readonly body: CharacterBody;
  private readonly root: THREE.Group;
  private readonly bodyGroup: THREE.Group;
  private readonly armL: THREE.Group;
  private readonly armR: THREE.Group;
  private readonly hpBar: THREE.Group;
  private readonly hpFill: THREE.Mesh;
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly armMat: THREE.MeshStandardMaterial;
  private readonly emberMat: THREE.MeshBasicMaterial;

  private velocityX = 0;
  private velocityZ = 0;
  private knockX = 0;
  private knockZ = 0;
  private verticalVelocity = 0;
  private grounded = true;
  private flash = 0;
  private respawnTimer = 0;
  private attackMode: 'melee' | 'volley' = 'melee';
  private volleyTimer = 0;
  private telegraphHandle = -1;
  private readonly chasePath: { x: number; z: number }[] = [];
  private chaseIndex = 0;
  private repathTimer = 0;
  private repathTargetX = 0;
  private repathTargetZ = 0;
  private readonly phase: number;
  private readonly homeYaw: number;
  private readonly moveResult = { x: 0, y: 0, z: 0 };

  constructor(init: EnemyInit) {
    this.index = init.index;
    this.kind = init.kind;
    this.stats = init.stats;
    this.body = init.body;
    this.deps = init.deps;
    this.spawnX = init.spawnX;
    this.spawnZ = init.spawnZ;
    this.spawnY = init.spawnY;
    this.radius = init.stats.radius;
    this.maxHp = init.stats.maxHp;
    this.hp = this.maxHp;
    this.phase = init.index * 1.913 + 0.7;
    this.homeYaw = init.homeYaw;
    this.yaw = this.homeYaw;
    this.targetYaw = this.homeYaw;
    this.position.x = this.body.feetX;
    this.position.y = this.body.feetY;
    this.position.z = this.body.feetZ;
    this.previous.x = this.position.x;
    this.previous.y = this.position.y;
    this.previous.z = this.position.z;

    const { geometries, barGeometries, barMaterials } = init.deps;

    this.bodyMat = new THREE.MeshStandardMaterial({
      name: `EnemyBody_${init.kind}`,
      vertexColors: true,
      flatShading: true,
      roughness: 0.88,
      metalness: 0.05,
      emissive: new THREE.Color(0xff6a3a),
      emissiveIntensity: 0,
      envMapIntensity: 0.45,
    });
    this.armMat = new THREE.MeshStandardMaterial({
      name: `EnemyArm_${init.kind}`,
      vertexColors: true,
      flatShading: true,
      roughness: 0.8,
      metalness: 0.1,
      emissive: new THREE.Color(0xff6a3a),
      emissiveIntensity: 0,
      envMapIntensity: 0.5,
    });
    this.emberMat = new THREE.MeshBasicMaterial({
      name: `EnemyEmber_${init.kind}`,
      color: new THREE.Color(2.5, 0.95, 0.32),
      fog: false,
    });

    this.root = new THREE.Group();
    this.root.name = `Enemy_${init.kind}_${init.index}`;
    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);

    const bodyMesh = new THREE.Mesh(geometries.body, this.bodyMat);
    bodyMesh.castShadow = true;
    this.bodyGroup.add(bodyMesh);

    const emberMesh = new THREE.Mesh(geometries.ember, this.emberMat);
    emberMesh.castShadow = false;
    this.bodyGroup.add(emberMesh);

    this.armL = new THREE.Group();
    this.armL.position.set(ENEMY_MODEL.shoulderX, ENEMY_MODEL.shoulderY, 0);
    this.armR = new THREE.Group();
    this.armR.position.set(-ENEMY_MODEL.shoulderX, ENEMY_MODEL.shoulderY, 0);
    const armLMesh = new THREE.Mesh(geometries.arm, this.armMat);
    armLMesh.castShadow = true;
    const armRMesh = new THREE.Mesh(geometries.arm, this.armMat);
    armRMesh.castShadow = true;
    this.armL.add(armLMesh);
    this.armR.add(armRMesh);
    this.bodyGroup.add(this.armL, this.armR);
    this.bodyGroup.scale.setScalar(init.stats.scale);

    // Billboard health bar (hidden until damaged or aggro).
    this.hpBar = new THREE.Group();
    this.hpBar.position.set(0, 2.55 * init.stats.scale, 0);
    this.hpBar.visible = false;
    const bg = new THREE.Mesh(barGeometries.bg, barMaterials.bg);
    bg.renderOrder = 8;
    this.hpFill = new THREE.Mesh(barGeometries.fill, barMaterials.fill);
    this.hpFill.position.set(-0.5, 0.002, 0.001);
    this.hpFill.renderOrder = 9;
    this.hpBar.add(bg, this.hpFill);
    this.root.add(this.hpBar);

    init.deps.scene.add(this.root);
    this.syncRoot(1);
  }

  get isDead(): boolean {
    return this.aiState === 'dead';
  }

  private setState(state: EnemyAiState): void {
    this.aiState = state;
    this.stateTime = 0;
    // Only a windup keeps its chosen attack mode; every other transition clears it.
    if (state !== 'windup') this.attackMode = 'melee';
  }

  private beginWindup(): void {
    this.endTelegraph(false);
    this.setState('windup');
    if (this.attackMode === 'volley') {
      this.telegraphHandle = this.deps.effects.showTelegraph({
        x: this.position.x,
        y: this.position.y,
        z: this.position.z,
        yaw: this.yaw,
        range: this.stats.volleyRange,
        halfAngle: 0.42,
        inner: 0.5,
        duration: this.stats.windupTime,
      });
      return;
    }
    this.telegraphHandle = this.deps.effects.showTelegraph({
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
      yaw: this.yaw,
      range: this.stats.attackHitRange,
      halfAngle: (this.stats.attackHalfAngleDeg * Math.PI) / 180,
      inner: this.radius * 0.9,
      duration: this.stats.windupTime,
    });
  }

  private endTelegraph(flash: boolean): void {
    if (this.telegraphHandle < 0) return;
    if (flash) this.deps.effects.flashTelegraph(this.telegraphHandle);
    else this.deps.effects.cancelTelegraph(this.telegraphHandle);
    this.telegraphHandle = -1;
  }

  private syncRoot(alpha: number): void {
    const prev = this.previous;
    const curr = this.position;
    this.root.position.set(
      lerp(prev.x, curr.x, alpha),
      lerp(prev.y, curr.y, alpha),
      lerp(prev.z, curr.z, alpha),
    );
    this.root.rotation.y = this.yaw;
  }

  private strike(player: CombatPlayer): void {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const halfArc = (this.stats.attackHalfAngleDeg * Math.PI) / 180;
    this.deps.effects.spawnSlash(
      { x: this.position.x, y: this.position.y, z: this.position.z },
      this.yaw,
      0xff5a2a,
      0.72,
    );
    const inArc = isInMeleeArc(
      this.position.x,
      this.position.z,
      fx,
      fz,
      player.position.x,
      player.position.z,
      this.stats.attackHitRange,
      halfArc,
      0.44,
    );
    let result: DamageResult = 'ignored';
    if (inArc) {
      result = player.takeDamage(this.stats.damage, this.position.x, this.position.z);
    }
    this.deps.onStrike(this, result, this.stats.damage);
    if (this.stats.volley) {
      this.deps.effects.spawnShockwave(this.position.x, this.position.y + 0.05, this.position.z);
    }
  }

  /** Returns true when this hit was lethal. */
  takeDamage(amount: number, fromX: number, fromZ: number): boolean {
    if (this.aiState === 'dying' || this.aiState === 'dead') return false;
    this.hp = Math.max(0, this.hp - amount);
    this.flash = 1;
    this.aggro = true;
    const dx = this.position.x - fromX;
    const dz = this.position.z - fromZ;
    const len = Math.hypot(dx, dz) || 1;
    this.knockX += (dx / len) * this.stats.knockbackScale;
    this.knockZ += (dz / len) * this.stats.knockbackScale;
    if (this.hp <= 0) {
      this.alive = false;
      this.velocityX = 0;
      this.velocityZ = 0;
      this.endTelegraph(false);
      this.setState('dying');
      this.deps.onDied(this);
      return true;
    }
    this.endTelegraph(false);
    this.setState('hitstun');
    return false;
  }

  /** Drop aggro (called when the player respawns at the camp). */
  clearAggro(): void {
    this.aggro = false;
    this.resetChasePath();
    if (this.aiState === 'chase' || this.aiState === 'windup' || this.aiState === 'recover') {
      this.endTelegraph(false);
      this.setState('idle');
    }
  }

  private resetChasePath(): void {
    this.chasePath.length = 0;
    this.chaseIndex = 0;
    this.repathTimer = 0;
  }

  private revive(): void {
    this.hp = this.maxHp;
    this.alive = true;
    this.aggro = false;
    this.flash = 0;
    this.resetChasePath();
    this.velocityX = 0;
    this.velocityZ = 0;
    this.knockX = 0;
    this.knockZ = 0;
    this.verticalVelocity = 0;
    this.body.setFeetPosition(this.spawnX, this.spawnY, this.spawnZ);
    this.position.x = this.spawnX;
    this.position.y = this.spawnY;
    this.position.z = this.spawnZ;
    this.previous.x = this.spawnX;
    this.previous.y = this.spawnY;
    this.previous.z = this.spawnZ;
    this.yaw = this.homeYaw;
    this.targetYaw = this.homeYaw;
    this.setState('idle');
    this.root.visible = true;
    this.syncRoot(1);
  }

  fixedUpdate(dt: number, sepX: number, sepZ: number): void {
    this.previous.x = this.position.x;
    this.previous.y = this.position.y;
    this.previous.z = this.position.z;
    this.stateTime += dt;
    this.flash = Math.max(0, this.flash - dt * 5.5);

    if (this.aiState === 'dead') {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) this.revive();
      return;
    }

    if (this.volleyTimer > 0) this.volleyTimer = Math.max(0, this.volleyTimer - dt);

    const knockDecay = Math.exp(-9 * dt);
    this.knockX *= knockDecay;
    this.knockZ *= knockDecay;

    const player = this.deps.getPlayer();
    const px = player.position.x;
    const pz = player.position.z;
    const dx = px - this.position.x;
    const dz = pz - this.position.z;
    const dist = Math.hypot(dx, dz);
    const dirX = dist > 1e-4 ? dx / dist : 0;
    const dirZ = dist > 1e-4 ? dz / dist : 1;

    let steerX = 0;
    let steerZ = 0;
    switch (this.aiState) {
      case 'idle': {
        const hx = this.spawnX - this.position.x;
        const hz = this.spawnZ - this.position.z;
        const homeDist = Math.hypot(hx, hz);
        if (homeDist > 0.6) {
          const speed = this.stats.moveSpeed * 0.55;
          steerX = (hx / homeDist) * speed;
          steerZ = (hz / homeDist) * speed;
          this.targetYaw = Math.atan2(hx, hz);
        } else {
          this.targetYaw = this.homeYaw + Math.sin(this.stateTime * 0.5 + this.phase) * 0.6;
        }
        if (!player.isDead && dist < this.stats.aggroRadius) {
          this.aggro = true;
          this.setState('chase');
        }
        break;
      }
      case 'chase': {
        if (player.isDead || dist > this.stats.leashRadius) {
          this.aggro = false;
          this.resetChasePath();
          this.setState('idle');
          break;
        }
        if (this.stats.volley) {
          if (dist <= this.stats.attackRange) {
            if (dt > 0) {
              this.attackMode = 'melee';
              this.targetYaw = Math.atan2(dx, dz);
              this.beginWindup();
              break;
            }
          } else if (this.volleyTimer <= 0 && dist <= this.stats.volleyRange && dt > 0) {
            this.attackMode = 'volley';
            this.volleyTimer = this.stats.volleyCooldown;
            this.targetYaw = Math.atan2(dx, dz);
            this.beginWindup();
            break;
          }
        }
        const inCastBand = this.stats.ranged
          ? dist <= this.stats.attackRange && dist >= this.stats.minDistance
          : dist <= this.stats.attackRange;
        if (inCastBand && dt > 0) {
          this.targetYaw = Math.atan2(dx, dz);
          this.beginWindup();
          break;
        }
        if (this.stats.ranged && dist < this.stats.minDistance) {
          // Kite away from the player while keeping the staff pointed at them.
          const side = Math.sin(this.stateTime * 1.7 + this.phase) * 0.45;
          steerX = (-dirX - dirZ * side) * this.stats.moveSpeed * 0.9 + sepX;
          steerZ = (-dirZ + dirX * side) * this.stats.moveSpeed * 0.9 + sepZ;
          this.targetYaw = Math.atan2(dx, dz);
          break;
        }
        // Approach: follow an A* route when line of sight is blocked, otherwise
        // steer straight at the player.
        this.repathTimer -= dt;
        const needsRepath =
          this.repathTimer <= 0 ||
          Math.hypot(px - this.repathTargetX, pz - this.repathTargetZ) > 2.2;
        if (needsRepath) {
          this.repathTimer = 0.55 + this.index * 0.035;
          this.repathTargetX = px;
          this.repathTargetZ = pz;
          this.chasePath.length = 0;
          this.chaseIndex = 0;
          if (!this.deps.pathfinder.hasLineOfSight(this.position.x, this.position.z, px, pz)) {
            const route = this.deps.pathfinder.findPath({
              fromX: this.position.x,
              fromZ: this.position.z,
              toX: px,
              toZ: pz,
            });
            if (route) {
              for (const wp of route.points) this.chasePath.push(wp);
            }
          }
        }
        let goalX = px;
        let goalZ = pz;
        if (this.chasePath.length > 0) {
          while (this.chaseIndex < this.chasePath.length - 1) {
            const wp = this.chasePath[this.chaseIndex];
            if (Math.hypot(wp.x - this.position.x, wp.z - this.position.z) < 0.8) {
              this.chaseIndex += 1;
            } else {
              break;
            }
          }
          const wp = this.chasePath[this.chaseIndex];
          if (wp) {
            goalX = wp.x;
            goalZ = wp.z;
          }
        }
        const gx = goalX - this.position.x;
        const gz = goalZ - this.position.z;
        const glen = Math.hypot(gx, gz) || 1;
        steerX = (gx / glen) * this.stats.moveSpeed + sepX;
        steerZ = (gz / glen) * this.stats.moveSpeed + sepZ;
        this.targetYaw = Math.atan2(gx, gz);
        break;
      }
      case 'windup': {
        if (!player.isDead) this.targetYaw = Math.atan2(dx, dz);
        if (this.stateTime >= this.stats.windupTime) {
          this.endTelegraph(true);
          if (this.stats.ranged || (this.stats.volley && this.attackMode === 'volley')) {
            this.deps.onCast?.(this);
          } else {
            this.strike(player);
          }
          this.setState('recover');
        }
        break;
      }
      case 'recover': {
        steerX = sepX;
        steerZ = sepZ;
        if (this.stateTime >= this.stats.recoverTime) {
          this.setState(!player.isDead && dist < this.stats.leashRadius ? 'chase' : 'idle');
        }
        break;
      }
      case 'hitstun': {
        if (this.stateTime >= this.stats.hitstunTime) {
          this.setState(player.isDead || dist > this.stats.leashRadius ? 'idle' : 'chase');
        }
        break;
      }
      case 'dying': {
        if (this.stateTime >= 0.55) {
          this.aiState = 'dead';
          this.respawnTimer = this.stats.respawnTime;
          this.root.visible = false;
        }
        break;
      }
    }

    // Steering + knockback integration.
    const desiredVX = steerX + sepX + this.knockX;
    const desiredVZ = steerZ + sepZ + this.knockZ;
    if (this.aiState === 'dying') {
      this.velocityX *= Math.exp(-6 * dt);
      this.velocityZ *= Math.exp(-6 * dt);
    } else {
      const dvx = desiredVX - this.velocityX;
      const dvz = desiredVZ - this.velocityZ;
      const dvLen = Math.hypot(dvx, dvz);
      if (dvLen > 1e-5) {
        const k = Math.min(1, (24 * dt) / dvLen);
        this.velocityX += dvx * k;
        this.velocityZ += dvz * k;
      }
    }

    this.yaw = dampAngle(this.yaw, this.targetYaw, this.aiState === 'chase' ? 9 : 6, dt);
    if (this.aiState === 'windup' && this.telegraphHandle >= 0) {
      this.deps.effects.placeTelegraph(
        this.telegraphHandle,
        this.position.x,
        this.position.y,
        this.position.z,
        this.yaw,
      );
    }

    if (this.grounded) {
      this.verticalVelocity = -2.5;
    } else {
      this.verticalVelocity = Math.max(this.verticalVelocity - 30 * dt, -45);
    }
    const moveX = this.velocityX * dt;
    const moveZ = this.velocityZ * dt;
    const grounded = this.body.move(moveX, this.verticalVelocity * dt, moveZ, this.moveResult);
    this.grounded = grounded;
    if (grounded && this.verticalVelocity < 0) this.verticalVelocity = 0;

    this.position.x = this.body.feetX;
    this.position.y = this.body.feetY;
    this.position.z = this.body.feetZ;

    const radial = Math.hypot(this.position.x, this.position.z);
    if (radial > PLAYABLE_RADIUS + 2) {
      const k = (PLAYABLE_RADIUS + 2) / radial;
      this.position.x *= k;
      this.position.z *= k;
      this.body.setFeetPosition(this.position.x, this.position.y + 0.15, this.position.z);
      this.position.y = this.body.feetY;
    }
  }

  updateVisual(dt: number, elapsed: number, alpha: number): void {
    void dt;
    if (this.aiState === 'dead') return;
    this.syncRoot(alpha);

    let hover = 0.06 + Math.sin(elapsed * 2.1 + this.phase) * 0.055;
    let lean = 0;
    let armSwing = 0;
    let armRaise = 0.3;
    let lunge = 0;
    let sink = 0;
    let squash = 1;

    switch (this.aiState) {
      case 'chase': {
        const gait = Math.sin(elapsed * 7.5 + this.phase);
        lean = 0.2 + gait * 0.035;
        armSwing = gait * 0.4;
        hover += Math.abs(gait) * 0.045;
        break;
      }
      case 'windup': {
        const w = smoothstep(0, this.stats.windupTime, this.stateTime);
        lean = -0.3 * w;
        armRaise = 0.3 + 1.9 * w;
        hover += 0.14 * w;
        break;
      }
      case 'recover': {
        const r = clamp(this.stateTime / 0.24, 0, 1);
        const lungeCurve = 1 - r;
        lean = 0.55 * lungeCurve;
        armRaise = 0.3 + 1.0 * lungeCurve;
        armSwing = -0.6 * lungeCurve;
        lunge = 0.32 * lungeCurve;
        break;
      }
      case 'hitstun': {
        const h = clamp(1 - this.stateTime / Math.max(0.05, this.stats.hitstunTime), 0, 1);
        lean = -0.42 * h;
        armRaise = 0.3 - 0.5 * h;
        break;
      }
      case 'dying': {
        const d = clamp(this.stateTime / 0.55, 0, 1);
        sink = -d * 1.25;
        squash = 1 - d * 0.42;
        lean = 0.35 * d;
        hover = 0.02;
        break;
      }
      default:
        break;
    }

    this.bodyGroup.position.set(0, hover + sink, lunge);
    this.bodyGroup.rotation.set(lean, 0, 0);
    this.bodyGroup.scale.setScalar(this.stats.scale * squash);

    this.armL.rotation.set(-armRaise + armSwing, 0, 0.24);
    this.armR.rotation.set(-armRaise - armSwing, 0, -0.24);

    // Hit flash & dimming while dying.
    const emissive = this.flash * 2.6 + (this.aiState === 'dying' ? 0.6 : 0);
    this.bodyMat.emissiveIntensity = emissive;
    this.armMat.emissiveIntensity = emissive;
    const emberScale =
      (this.aiState === 'dying' ? 1 - clamp(this.stateTime / 0.55, 0, 1) : 1) + this.flash * 0.6;
    this.emberMat.color.setRGB(
      2.5 * emberScale + this.flash,
      0.95 * emberScale + this.flash,
      0.32 * emberScale + this.flash,
    );

    // Health bar billboard.
    const cam = this.deps.cameraRig.camera;
    const visible =
      this.alive &&
      this.aiState !== 'dying' &&
      (this.hp < this.maxHp || (this.aggro && this.aiState !== 'idle')) &&
      this.root.position.distanceToSquared(cam.position) < 1000;
    this.hpBar.visible = visible;
    if (visible) {
      scratchQuat.setFromAxisAngle(UP, -this.yaw);
      this.hpBar.quaternion.copy(cam.quaternion).premultiply(scratchQuat);
      const ratio = clamp(this.hp / this.maxHp, 0, 1);
      this.hpFill.scale.x = Math.max(0.0001, ratio);
      this.hpFill.visible = ratio > 0.015;
      // Subtle pulse while winding up an attack.
      const pulse = this.aiState === 'windup' ? 1 + 0.06 * Math.sin(this.stateTime * 30) : 1;
      this.hpBar.scale.setScalar(pulse);
    }
  }

  dispose(): void {
    this.endTelegraph(false);
    this.root.removeFromParent();
    this.bodyMat.dispose();
    this.armMat.dispose();
    this.emberMat.dispose();
  }
}
