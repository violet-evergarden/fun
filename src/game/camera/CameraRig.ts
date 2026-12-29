import * as THREE from 'three';
import { clamp, damp, dampAngle } from '../core/MathUtils';
import type { Vec3Like } from '../core/GameTypes';
import type { Ndc2D } from '../input/InputManager';

export interface CameraRigOptions {
  aspect: number;
  groundHeight: (x: number, z: number) => number;
}

const DEG = Math.PI / 180;

/**
 * Isometric-style follow camera.
 * - fixed 50° elevation, 45° base azimuth (orbit clamped to ±24°)
 * - exponential smoothing of focus, yaw and zoom
 * - wheel zoom clamped to [20, 58] metres
 * - never dips below the terrain
 */
export class CameraRig {
  readonly name = 'cameraRig';
  readonly camera: THREE.PerspectiveCamera;

  private readonly groundHeight: (x: number, z: number) => number;
  private readonly baseYaw = 45 * DEG;
  private readonly yawLimit = 24 * DEG;
  private readonly pitch = 52 * DEG;
  private readonly minDistance = 15;
  private readonly maxDistance = 44;

  private readonly focus = new THREE.Vector3();
  private readonly lookAt = new THREE.Vector3();
  private yaw: number;
  private desiredYaw: number;
  private distance = 24;
  private desiredDistance = 24;

  private shake = 0;
  private elapsed = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndcVec = new THREE.Vector2();
  private readonly plane = new THREE.Plane();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly scratch = new THREE.Vector3();

  constructor(options: CameraRigOptions) {
    this.camera = new THREE.PerspectiveCamera(40, options.aspect, 0.5, 800);
    this.groundHeight = options.groundHeight;
    this.yaw = this.baseYaw;
    this.desiredYaw = this.baseYaw;
  }

  get currentYaw(): number {
    return this.yaw;
  }

  get currentDistance(): number {
    return this.distance;
  }

  get desiredZoom(): number {
    return this.desiredDistance;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Jump to the focus point without smoothing (used on spawn). */
  snapTo(focus: Vec3Like): void {
    this.focus.set(focus.x, focus.y + 1.0, focus.z);
    this.yaw = this.desiredYaw;
    this.distance = this.desiredDistance;
    this.update(0, focus);
  }

  zoomBy(wheelDelta: number): void {
    if (wheelDelta === 0) return;
    this.desiredDistance = clamp(
      this.desiredDistance * Math.exp(wheelDelta * 0.0011),
      this.minDistance,
      this.maxDistance,
    );
  }

  rotateBy(radians: number): void {
    this.desiredYaw = clamp(
      this.desiredYaw + radians,
      this.baseYaw - this.yawLimit,
      this.baseYaw + this.yawLimit,
    );
  }

  addShake(amount: number): void {
    this.shake = Math.min(this.shake + amount, 0.6);
  }

  update(dt: number, focus: Vec3Like): void {
    this.elapsed += dt;
    this.focus.x = damp(this.focus.x, focus.x, 6, dt);
    this.focus.y = damp(this.focus.y, focus.y + 1.0, 5, dt);
    this.focus.z = damp(this.focus.z, focus.z, 6, dt);
    this.yaw = dampAngle(this.yaw, this.desiredYaw, 9, dt);
    this.distance = damp(this.distance, this.desiredDistance, 8, dt);

    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    let px = this.focus.x + Math.sin(this.yaw) * cosP * this.distance;
    let py = this.focus.y + sinP * this.distance;
    let pz = this.focus.z + Math.cos(this.yaw) * cosP * this.distance;

    const floor = this.groundHeight(px, pz) + 1.8;
    if (py < floor) py = floor;

    if (this.shake > 0.0005) {
      const s = this.shake;
      px += Math.sin(this.elapsed * 71) * s * 0.25;
      py += Math.sin(this.elapsed * 97 + 1.3) * s * 0.22;
      pz += Math.cos(this.elapsed * 83) * s * 0.25;
      this.shake = damp(this.shake, 0, 9, dt);
    } else {
      this.shake = 0;
    }

    this.camera.position.set(px, py, pz);
    this.lookAt.set(this.focus.x, this.focus.y - 0.35, this.focus.z);
    this.camera.lookAt(this.lookAt);
    this.camera.updateMatrixWorld();
  }

  /** Intersect the cursor ray with a horizontal plane at `planeY`. */
  rayToPlane(ndc: Ndc2D, planeY: number, out: THREE.Vector3): boolean {
    this.ndcVec.set(ndc.x, ndc.y);
    this.raycaster.setFromCamera(this.ndcVec, this.camera);
    this.plane.setFromNormalAndCoplanarPoint(this.upVec, this.scratch.set(0, planeY, 0));
    return this.raycaster.ray.intersectPlane(this.plane, out) !== null;
  }

  /** Intersect the cursor ray with a renderable object (used for click-to-move). */
  raycastObject(ndc: Ndc2D, object: THREE.Object3D, out: THREE.Vector3): boolean {
    this.ndcVec.set(ndc.x, ndc.y);
    this.raycaster.setFromCamera(this.ndcVec, this.camera);
    const hits = this.raycaster.intersectObject(object, false);
    if (hits.length === 0) return false;
    out.copy(hits[0].point);
    return true;
  }

  dispose(): void {
    // No GPU resources owned here.
  }
}
