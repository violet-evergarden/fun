import { Vector3 } from 'three';
import type { Vec3Like } from '../core/GameTypes';
import type { CameraRig } from '../camera/CameraRig';
import type { TerrainField } from '../world/TerrainField';
import type { Pathfinder } from '../navigation/Pathfinder';
import type { InputManager, Ndc2D } from './InputManager';
import type * as THREE from 'three';

export interface MoveCommand {
  /** Final destination (already snapped out of obstacles). */
  target: { x: number; z: number };
  /** Smoothed waypoints, last one equals target. */
  path: { x: number; z: number }[];
}

export interface PlayerInputProvider {
  /** Raw WASD vector: x = D - A, y = W - S. Returns true when any key is held. */
  getMoveVector(out: { x: number; y: number }): boolean;
  /** Convert raw WASD into a normalised world-space XZ direction (camera relative). */
  getMoveDirection(rawX: number, rawY: number, out: { x: number; z: number }): void;
  /** Direction from the player towards the cursor on the ground plane. */
  getAimDirection(feet: Vec3Like, out: { x: number; z: number }): boolean;
  consumeAttack(): boolean;
  isAttackHeld(): boolean;
  consumeDodge(): boolean;
  consumePotion(): boolean;
  /** New click-to-move command (A* path) requested since the last call, if any. */
  takeMoveCommand(): MoveCommand | null;
}

/**
 * Adapts raw InputManager events + CameraRig into gameplay intent.
 * Right clicks are resolved against the terrain mesh once per click (not per frame).
 */
export class PlayerInputAdapter implements PlayerInputProvider {
  private readonly input: InputManager;
  private readonly rig: CameraRig;
  private readonly field: TerrainField;
  private readonly terrainMesh: THREE.Object3D;
  private readonly pathfinder: Pathfinder;
  private readonly getPlayerPosition: () => { x: number; z: number };
  private readonly ndc: Ndc2D = { x: 0, y: 0 };
  private readonly hit = new Vector3();
  private readonly raw = { x: 0, y: 0 };
  private pendingCommand: MoveCommand | null = null;

  constructor(
    input: InputManager,
    rig: CameraRig,
    field: TerrainField,
    terrainMesh: THREE.Object3D,
    pathfinder: Pathfinder,
    getPlayerPosition: () => { x: number; z: number },
  ) {
    this.input = input;
    this.rig = rig;
    this.field = field;
    this.terrainMesh = terrainMesh;
    this.pathfinder = pathfinder;
    this.getPlayerPosition = getPlayerPosition;
  }

  /** Called once per rendered frame, before fixed updates. */
  beginFrame(): void {
    if (!this.input.consumeRightClick(this.ndc)) return;
    if (!this.rig.raycastObject(this.ndc, this.terrainMesh, this.hit)) return;
    const x = this.hit.x;
    const z = this.hit.z;
    if (!this.field.isInside(x, z, 4)) return;
    if (this.field.heightAt(x, z) > 15) return; // ignore the surrounding mountains
    const player = this.getPlayerPosition();
    const result = this.pathfinder.findPath({
      fromX: player.x,
      fromZ: player.z,
      toX: x,
      toZ: z,
    });
    if (!result || result.points.length === 0) return;
    const dest = result.points[result.points.length - 1];
    this.pendingCommand = {
      target: { x: dest.x, z: dest.z },
      path: result.points,
    };
  }

  getMoveVector(out: { x: number; y: number }): boolean {
    return this.input.getMoveVector(out);
  }

  getMoveDirection(rawX: number, rawY: number, out: { x: number; z: number }): void {
    this.raw.x = rawX;
    this.raw.y = rawY;
    const yaw = this.rig.currentYaw;
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    let dx = rightX * rawX + forwardX * rawY;
    let dz = rightZ * rawX + forwardZ * rawY;
    const len = Math.hypot(dx, dz);
    if (len > 1e-5) {
      dx /= len;
      dz /= len;
    }
    out.x = dx;
    out.z = dz;
  }

  getAimDirection(feet: Vec3Like, out: { x: number; z: number }): boolean {
    if (!this.rig.rayToPlane(this.input.ndc, feet.y + 1.0, this.hit)) return false;
    const dx = this.hit.x - feet.x;
    const dz = this.hit.z - feet.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) return false;
    out.x = dx / len;
    out.z = dz / len;
    return true;
  }

  consumeAttack(): boolean {
    return this.input.consumeAttack();
  }

  isAttackHeld(): boolean {
    return this.input.isAttackHeld();
  }

  consumeDodge(): boolean {
    return this.input.consumeDodge();
  }

  consumePotion(): boolean {
    return this.input.consumePotion();
  }

  takeMoveCommand(): MoveCommand | null {
    const command = this.pendingCommand;
    this.pendingCommand = null;
    return command;
  }
}
