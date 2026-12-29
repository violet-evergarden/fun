import RAPIER from '@dimforge/rapier3d-compat';
import type { Vec3Like } from '../core/GameTypes';

export type CharacterController = RAPIER.KinematicCharacterController;

/**
 * Thin wrapper around a Rapier world. The simulation is stepped with a fixed
 * timestep by the Game loop; this class only exposes the small surface the
 * game needs (static colliders + a kinematic character controller).
 */
export class PhysicsWorld {
  private world: RAPIER.World | null = null;
  private characterController: RAPIER.KinematicCharacterController | null = null;

  async init(): Promise<void> {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -28, z: 0 });
    this.world.timestep = 1 / 60;
    const controller = this.world.createCharacterController(0.05);
    controller.enableAutostep(0.45, 0.25, true);
    controller.enableSnapToGround(0.6);
    controller.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    controller.setMinSlopeSlideAngle((40 * Math.PI) / 180);
    controller.setApplyImpulsesToDynamicBodies(false);
    this.characterController = controller;
  }

  get isReady(): boolean {
    return this.world !== null;
  }

  get rawWorld(): RAPIER.World {
    if (!this.world) throw new Error('PhysicsWorld has not been initialised');
    return this.world;
  }

  get controller(): RAPIER.KinematicCharacterController {
    if (!this.characterController) throw new Error('PhysicsWorld has not been initialised');
    return this.characterController;
  }

  addTerrainTrimesh(vertices: Float32Array, indices: Uint32Array): void {
    const desc = RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(0.95).setRestitution(0);
    this.rawWorld.createCollider(desc);
  }

  addStaticCylinder(x: number, y: number, z: number, halfHeight: number, radius: number): void {
    const desc = RAPIER.ColliderDesc.cylinder(halfHeight, radius)
      .setTranslation(x, y, z)
      .setFriction(0.85);
    this.rawWorld.createCollider(desc);
  }

  addStaticBall(x: number, y: number, z: number, radius: number): void {
    const desc = RAPIER.ColliderDesc.ball(radius).setTranslation(x, y, z).setFriction(0.9);
    this.rawWorld.createCollider(desc);
  }

  addStaticCuboid(
    x: number,
    y: number,
    z: number,
    halfX: number,
    halfY: number,
    halfZ: number,
    yaw = 0,
  ): void {
    const desc = RAPIER.ColliderDesc.cuboid(halfX, halfY, halfZ)
      .setTranslation(x, y, z)
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setFriction(0.85);
    this.rawWorld.createCollider(desc);
  }

  createCharacter(
    feetX: number,
    feetY: number,
    feetZ: number,
    radius = 0.38,
    halfHeight = 0.55,
  ): CharacterBody {
    const world = this.rawWorld;
    const totalHalf = halfHeight + radius;
    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      feetX,
      feetY + totalHalf,
      feetZ,
    );
    const body = world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.capsule(halfHeight, radius).setFriction(0);
    const collider = world.createCollider(colliderDesc, body);
    return new CharacterBody(this, body, collider, radius, halfHeight);
  }

  step(dt: number): void {
    const world = this.rawWorld;
    world.timestep = dt;
    world.step();
  }

  dispose(): void {
    this.world?.free();
    this.world = null;
    this.characterController = null;
  }
}

/**
 * Kinematic capsule driven by Rapier's character controller. `position` is the
 * feet position (capsule bottom); collision resolution comes from Rapier.
 */
export class CharacterBody {
  readonly radius: number;
  readonly halfHeight: number;
  readonly totalHalf: number;
  private readonly body: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly physics: PhysicsWorld;
  private cx: number;
  private cy: number;
  private cz: number;
  private grounded = false;

  constructor(
    physics: PhysicsWorld,
    body: RAPIER.RigidBody,
    collider: RAPIER.Collider,
    radius: number,
    halfHeight: number,
  ) {
    this.physics = physics;
    this.body = body;
    this.collider = collider;
    this.radius = radius;
    this.halfHeight = halfHeight;
    this.totalHalf = halfHeight + radius;
    const t = body.translation();
    this.cx = t.x;
    this.cy = t.y;
    this.cz = t.z;
  }

  get x(): number {
    return this.cx;
  }

  get y(): number {
    return this.cy;
  }

  get z(): number {
    return this.cz;
  }

  get feetX(): number {
    return this.cx;
  }

  get feetY(): number {
    return this.cy - this.totalHalf;
  }

  get feetZ(): number {
    return this.cz;
  }

  get isGrounded(): boolean {
    return this.grounded;
  }

  /** Teleport (feet coordinates), keeping the Rapier body in sync. */
  setFeetPosition(x: number, feetY: number, z: number): void {
    this.cx = x;
    this.cz = z;
    this.cy = feetY + this.totalHalf;
    this.grounded = false;
    this.body.setTranslation({ x: this.cx, y: this.cy, z: this.cz }, true);
    this.body.setNextKinematicTranslation({ x: this.cx, y: this.cy, z: this.cz });
  }

  /**
   * Resolve a desired translation through the character controller.
   * Returns the resolved movement in `out` and whether the body is grounded.
   */
  move(dx: number, dy: number, dz: number, out: Vec3Like): boolean {
    const controller = this.physics.controller;
    controller.computeColliderMovement(this.collider, { x: dx, y: dy, z: dz });
    const m = controller.computedMovement();
    this.cx += m.x;
    this.cy += m.y;
    this.cz += m.z;
    this.body.setNextKinematicTranslation({ x: this.cx, y: this.cy, z: this.cz });
    this.grounded = controller.computedGrounded();
    out.x = m.x;
    out.y = m.y;
    out.z = m.z;
    return this.grounded;
  }
}
