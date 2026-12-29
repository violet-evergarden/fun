import { clamp, dampFactor, lerp, smoothstep } from '../core/MathUtils';
import type { PlayerState } from '../core/GameTypes';
import type { PlayerModel } from './PlayerModel';

export interface AnimInput {
  state: PlayerState;
  stateTime: number;
  stateDuration: number;
  speedRatio: number;
  moving: boolean;
  inWater: boolean;
}

const enum Ch {
  HipsY = 0,
  BodyX,
  BodyZ,
  TorsoX,
  TorsoY,
  TorsoZ,
  HeadX,
  HeadY,
  ArmLX,
  ArmLY,
  ArmLZ,
  ForeLX,
  ArmRX,
  ArmRY,
  ArmRZ,
  ForeRX,
  WeaponX,
  LegLX,
  LegLZ,
  ShinLX,
  LegRX,
  LegRZ,
  ShinRX,
  CapeX,
  COUNT,
}

const STATE_INDEX: Record<PlayerState, number> = { idle: 0, run: 1, attack: 2, dodge: 3, dead: 4 };
const WEIGHT_LAMBDA = [13, 13, 30, 28, 16];

/**
 * Procedural animation state machine for the player rig.
 *
 * Every state produces a full-body pose (joint euler targets). State weights
 * are exponentially smoothed and the final pose is their weighted sum, which
 * gives automatic cross-fades between idle / run / attack / dodge without
 * any external animation clips.
 */
export class PlayerAnimator {
  private readonly model: PlayerModel;
  private readonly weights = new Float32Array(5);
  private readonly idlePose = new Float32Array(Ch.COUNT);
  private readonly runPose = new Float32Array(Ch.COUNT);
  private readonly attackPose = new Float32Array(Ch.COUNT);
  private readonly dodgePose = new Float32Array(Ch.COUNT);
  private readonly deadPose = new Float32Array(Ch.COUNT);
  private readonly windupPose = new Float32Array(Ch.COUNT);
  private readonly slashPose = new Float32Array(Ch.COUNT);
  private readonly dodgeTarget = new Float32Array(Ch.COUNT);
  private readonly deadTarget = new Float32Array(Ch.COUNT);
  private readonly blended = new Float32Array(Ch.COUNT);
  private runPhase = 0;

  constructor(model: PlayerModel) {
    this.model = model;
    this.weights[0] = 1;
    this.fillDodgeTarget();
    this.fillDeadTarget();
  }

  private fillDeadTarget(): void {
    const out = this.deadTarget;
    out.fill(0);
    out[Ch.HipsY] = -0.62;
    out[Ch.BodyX] = 1.32;
    out[Ch.BodyZ] = 0.08;
    out[Ch.TorsoX] = 0.15;
    out[Ch.TorsoY] = 0.1;
    out[Ch.TorsoZ] = 0.05;
    out[Ch.HeadX] = 0.25;
    out[Ch.HeadY] = 0.3;
    out[Ch.ArmLX] = -1.25;
    out[Ch.ArmLZ] = 0.65;
    out[Ch.ForeLX] = -0.35;
    out[Ch.ArmRX] = -1.45;
    out[Ch.ArmRZ] = -0.55;
    out[Ch.ForeRX] = -0.3;
    out[Ch.WeaponX] = 0.25;
    out[Ch.LegLX] = 0.25;
    out[Ch.LegLZ] = 0.15;
    out[Ch.ShinLX] = 0.5;
    out[Ch.LegRX] = -0.15;
    out[Ch.LegRZ] = -0.12;
    out[Ch.ShinRX] = 0.85;
    out[Ch.CapeX] = 0.45;
  }

  private fillDodgeTarget(): void {
    const out = this.dodgeTarget;
    out.fill(0);
    out[Ch.HipsY] = -0.34;
    out[Ch.BodyX] = 0.42;
    out[Ch.BodyZ] = 0.06;
    out[Ch.TorsoX] = 0.55;
    out[Ch.TorsoY] = -0.12;
    out[Ch.HeadX] = -0.3;
    out[Ch.HeadY] = 0.1;
    out[Ch.ArmLX] = 0.85;
    out[Ch.ArmLZ] = 0.32;
    out[Ch.ForeLX] = -1.25;
    out[Ch.ArmRX] = 0.75;
    out[Ch.ArmRZ] = -0.38;
    out[Ch.ForeRX] = -1.05;
    out[Ch.WeaponX] = 1.1;
    out[Ch.LegLX] = -0.8;
    out[Ch.LegLZ] = 0.06;
    out[Ch.ShinLX] = 1.25;
    out[Ch.LegRX] = 0.55;
    out[Ch.LegRZ] = -0.06;
    out[Ch.ShinRX] = 1.05;
    out[Ch.CapeX] = 1.0;
  }

  private poseIdle(t: number, out: Float32Array): void {
    out[Ch.HipsY] = Math.sin(t * 1.7) * 0.012;
    out[Ch.BodyX] = 0;
    out[Ch.BodyZ] = 0;
    out[Ch.TorsoX] = 0.04 + Math.sin(t * 1.7) * 0.015;
    out[Ch.TorsoY] = Math.sin(t * 0.6) * 0.045;
    out[Ch.TorsoZ] = 0;
    out[Ch.HeadX] = -0.03 + Math.sin(t * 0.9) * 0.02;
    out[Ch.HeadY] = Math.sin(t * 0.5 + 1.0) * 0.09;
    out[Ch.ArmLX] = 0.07 + Math.sin(t * 1.7) * 0.02;
    out[Ch.ArmLY] = 0;
    out[Ch.ArmLZ] = 0.17;
    out[Ch.ForeLX] = -0.24;
    out[Ch.ArmRX] = 0.12 + Math.sin(t * 1.7 + 0.9) * 0.02;
    out[Ch.ArmRY] = 0;
    out[Ch.ArmRZ] = -0.2;
    out[Ch.ForeRX] = -0.55;
    out[Ch.WeaponX] = 0.3;
    out[Ch.LegLX] = 0.03;
    out[Ch.LegLZ] = 0.06;
    out[Ch.ShinLX] = 0.06;
    out[Ch.LegRX] = -0.05;
    out[Ch.LegRZ] = -0.06;
    out[Ch.ShinRX] = 0.08;
    out[Ch.CapeX] = 0.1 + Math.sin(t * 1.3) * 0.04;
  }

  private poseRun(phi: number, speedRatio: number, out: Float32Array): void {
    const k = clamp(speedRatio, 0.35, 1);
    const s = Math.sin(phi);
    const c = Math.cos(phi);
    out[Ch.HipsY] = -0.035 + Math.abs(s) * 0.06 * k;
    out[Ch.BodyX] = 0.06;
    out[Ch.BodyZ] = 0;
    out[Ch.TorsoX] = 0.17 + 0.035 * Math.sin(phi * 2);
    out[Ch.TorsoY] = s * 0.17;
    out[Ch.TorsoZ] = 0.03 * s;
    out[Ch.HeadX] = -0.13;
    out[Ch.HeadY] = -s * 0.11;
    out[Ch.ArmLX] = s * 0.78 * k;
    out[Ch.ArmLY] = 0;
    out[Ch.ArmLZ] = 0.13;
    out[Ch.ForeLX] = -0.95 - 0.25 * Math.max(0, s);
    out[Ch.ArmRX] = -s * 0.42 * k + 0.06;
    out[Ch.ArmRY] = 0;
    out[Ch.ArmRZ] = -0.24;
    out[Ch.ForeRX] = -0.95;
    out[Ch.WeaponX] = 0.62;
    out[Ch.LegLX] = -s * 0.82 * k;
    out[Ch.LegLZ] = 0.045;
    out[Ch.ShinLX] = 0.14 + 1.0 * Math.max(0, -c) * k;
    out[Ch.LegRX] = s * 0.82 * k;
    out[Ch.LegRZ] = -0.045;
    out[Ch.ShinRX] = 0.14 + 1.0 * Math.max(0, c) * k;
    out[Ch.CapeX] = 0.55 + 0.13 * Math.sin(phi * 2);
  }

  private poseAttack(t: number, out: Float32Array): void {
    const windEnd = 0.3;
    const slashEnd = 0.56;
    const windW = smoothstep(0, windEnd, t);
    const slashW = smoothstep(windEnd, slashEnd, t);
    const recW = smoothstep(slashEnd, 1.0, t);

    const a = this.windupPose;
    a.fill(0);
    a[Ch.HipsY] = -0.05;
    a[Ch.BodyZ] = -0.05;
    a[Ch.TorsoX] = 0.08;
    a[Ch.TorsoY] = -0.62;
    a[Ch.TorsoZ] = -0.05;
    a[Ch.HeadX] = -0.05;
    a[Ch.HeadY] = 0.42;
    a[Ch.ArmLX] = -0.35;
    a[Ch.ArmLZ] = 0.35;
    a[Ch.ForeLX] = -0.85;
    a[Ch.ArmRX] = -2.35;
    a[Ch.ArmRY] = 0.25;
    a[Ch.ArmRZ] = -0.5;
    a[Ch.ForeRX] = -1.1;
    a[Ch.WeaponX] = 0.15;
    a[Ch.LegLX] = -0.28;
    a[Ch.LegLZ] = 0.08;
    a[Ch.ShinLX] = 0.32;
    a[Ch.LegRX] = 0.22;
    a[Ch.LegRZ] = -0.08;
    a[Ch.ShinRX] = 0.34;
    a[Ch.CapeX] = 0.3;

    const b = this.slashPose;
    b.fill(0);
    b[Ch.HipsY] = -0.1;
    b[Ch.BodyX] = 0.08;
    b[Ch.BodyZ] = 0.05;
    b[Ch.TorsoX] = 0.27;
    b[Ch.TorsoY] = 0.55;
    b[Ch.TorsoZ] = 0.06;
    b[Ch.HeadX] = -0.08;
    b[Ch.HeadY] = -0.32;
    b[Ch.ArmLX] = 0.55;
    b[Ch.ArmLZ] = 0.4;
    b[Ch.ForeLX] = -0.5;
    b[Ch.ArmRX] = -0.95;
    b[Ch.ArmRY] = -0.3;
    b[Ch.ArmRZ] = 0.32;
    b[Ch.ForeRX] = -0.12;
    b[Ch.WeaponX] = 0.98;
    b[Ch.LegLX] = -0.48;
    b[Ch.LegLZ] = 0.1;
    b[Ch.ShinLX] = 0.52;
    b[Ch.LegRX] = 0.36;
    b[Ch.LegRZ] = -0.08;
    b[Ch.ShinRX] = 0.48;
    b[Ch.CapeX] = 0.8;

    for (let i = 0; i < Ch.COUNT; i += 1) {
      let v = lerp(this.idlePose[i], a[i], windW);
      v = lerp(v, b[i], slashW);
      v = lerp(v, this.idlePose[i], recW * 0.9);
      out[i] = v;
    }
  }

  private poseDodge(t: number, out: Float32Array): void {
    const env = smoothstep(0, 0.18, t) * (1 - smoothstep(0.62, 1.0, t));
    const d = this.dodgeTarget;
    for (let i = 0; i < Ch.COUNT; i += 1) {
      out[i] = lerp(this.idlePose[i], d[i], env);
    }
  }

  private poseDead(t: number, out: Float32Array): void {
    const env = smoothstep(0, 0.45, t);
    const d = this.deadTarget;
    for (let i = 0; i < Ch.COUNT; i += 1) {
      out[i] = lerp(this.idlePose[i], d[i], env);
    }
  }

  update(dt: number, elapsed: number, input: AnimInput): void {
    const target = STATE_INDEX[input.state];
    let total = 0;
    for (let i = 0; i < 5; i += 1) {
      const goal = i === target ? 1 : 0;
      const w = this.weights[i] + (goal - this.weights[i]) * dampFactor(WEIGHT_LAMBDA[i], dt);
      this.weights[i] = w;
      total += w;
    }
    if (total < 1e-4) {
      this.weights.fill(0);
      this.weights[target] = 1;
      total = 1;
    }
    const inv = 1 / total;

    const speedRatio = clamp(input.speedRatio, 0, 1.2);
    if (speedRatio > 0.02) {
      this.runPhase += dt * (6.5 + 5.0 * speedRatio) * speedRatio;
    }

    this.poseIdle(elapsed, this.idlePose);
    this.poseRun(this.runPhase, speedRatio, this.runPose);

    const attackT =
      input.state === 'attack' && input.stateDuration > 0
        ? clamp(input.stateTime / input.stateDuration, 0, 1)
        : 1;
    const dodgeT =
      input.state === 'dodge' && input.stateDuration > 0
        ? clamp(input.stateTime / input.stateDuration, 0, 1)
        : 1;
    const deadT =
      input.state === 'dead' && input.stateDuration > 0
        ? clamp(input.stateTime / input.stateDuration, 0, 1)
        : 1;
    this.poseAttack(attackT, this.attackPose);
    this.poseDodge(dodgeT, this.dodgePose);
    this.poseDead(deadT, this.deadPose);

    const w0 = this.weights[0] * inv;
    const w1 = this.weights[1] * inv;
    const w2 = this.weights[2] * inv;
    const w3 = this.weights[3] * inv;
    const w4 = this.weights[4] * inv;
    for (let i = 0; i < Ch.COUNT; i += 1) {
      this.blended[i] =
        this.idlePose[i] * w0 +
        this.runPose[i] * w1 +
        this.attackPose[i] * w2 +
        this.dodgePose[i] * w3 +
        this.deadPose[i] * w4;
    }

    const b = this.blended;
    const j = this.model.joints;
    j.hips.position.y = this.model.baseHipsY + b[Ch.HipsY];
    j.body.rotation.set(b[Ch.BodyX], 0, b[Ch.BodyZ]);
    j.torso.rotation.set(b[Ch.TorsoX], b[Ch.TorsoY], b[Ch.TorsoZ]);
    j.head.rotation.set(b[Ch.HeadX], b[Ch.HeadY], 0);
    j.armL.rotation.set(b[Ch.ArmLX], b[Ch.ArmLY], b[Ch.ArmLZ]);
    j.foreL.rotation.x = b[Ch.ForeLX];
    j.armR.rotation.set(b[Ch.ArmRX], b[Ch.ArmRY], b[Ch.ArmRZ]);
    j.foreR.rotation.x = b[Ch.ForeRX];
    j.weapon.rotation.x = b[Ch.WeaponX];
    j.legL.rotation.set(b[Ch.LegLX], 0, b[Ch.LegLZ]);
    j.shinL.rotation.x = b[Ch.ShinLX];
    j.legR.rotation.set(b[Ch.LegRX], 0, b[Ch.LegRZ]);
    j.shinR.rotation.x = b[Ch.ShinRX];
    // Idle cape flutter + extra billow when wading.
    j.capePivot.rotation.x =
      b[Ch.CapeX] + Math.sin(elapsed * 1.8) * 0.04 + (input.inWater ? 0.08 : 0);
  }
}
