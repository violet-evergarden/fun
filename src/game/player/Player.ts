import type * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem } from '../core/GameTypes';
import { lerp } from '../core/MathUtils';
import type { TerrainField } from '../world/TerrainField';
import type { WindUniforms } from '../world/Wind';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { PlayerInputProvider } from '../input/PlayerInputAdapter';
import { PlayerModel } from './PlayerModel';
import { PlayerAnimator } from './PlayerAnimator';
import { PlayerController, type PlayerEvents } from './PlayerController';

/**
 * Composition root of the player: physics body + controller (fixed step) +
 * model + procedural animator (visual step). Interpolates between the last two
 * fixed states so rendering stays smooth on displays faster than 60 Hz.
 */
export class Player implements GameSystem {
  readonly name = 'player';
  readonly model: PlayerModel;
  readonly controller: PlayerController;
  readonly animator: PlayerAnimator;
  /** Interpolated world position of the feet, used for rendering & camera. */
  readonly renderPosition = { x: 0, y: 0, z: 0 };

  constructor(
    scene: THREE.Scene,
    assets: AssetManager,
    field: TerrainField,
    physics: PhysicsWorld,
    input: PlayerInputProvider,
    wind: WindUniforms,
    events: PlayerEvents,
    initialYaw: number,
  ) {
    const body = physics.createCharacter(field.spawnX, field.spawnHeight + 0.05, field.spawnZ);
    this.controller = new PlayerController(input, body, field, events, initialYaw);
    this.model = new PlayerModel(assets, wind);
    this.animator = new PlayerAnimator(this.model);
    scene.add(this.model.root);
    this.renderPosition.x = this.controller.position.x;
    this.renderPosition.y = this.controller.position.y;
    this.renderPosition.z = this.controller.position.z;
  }

  fixedUpdate(dt: number): void {
    this.controller.fixedUpdate(dt);
  }

  updateVisual(dt: number, elapsed: number, alpha: number): void {
    const prev = this.controller.previous;
    const curr = this.controller.position;
    this.renderPosition.x = lerp(prev.x, curr.x, alpha);
    this.renderPosition.y = lerp(prev.y, curr.y, alpha);
    this.renderPosition.z = lerp(prev.z, curr.z, alpha);
    this.model.root.position.set(
      this.renderPosition.x,
      this.renderPosition.y,
      this.renderPosition.z,
    );
    this.model.root.rotation.y = this.controller.yaw;
    this.animator.update(dt, elapsed, this.controller.animInput);
  }

  dispose(): void {
    this.model.dispose();
  }
}
