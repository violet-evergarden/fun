import * as THREE from 'three';

export interface Disposable {
  dispose(): void;
}

type TextureDrawer = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
type TextureConfigurator<T> = (texture: T) => void;

/**
 * Owns every GPU resource (geometry, material, texture) created by the game.
 * Modules must create resources through this manager so that disposeAll()
 * releases the complete set exactly once when the game shuts down.
 */
export class AssetManager {
  private readonly resources = new Set<Disposable>();
  private disposed = false;

  get size(): number {
    return this.resources.size;
  }

  track<T extends Disposable>(resource: T): T {
    if (this.disposed) {
      resource.dispose();
      return resource;
    }
    this.resources.add(resource);
    return resource;
  }

  trackAll<T extends Disposable>(resources: T[]): T[] {
    for (const resource of resources) this.track(resource);
    return resources;
  }

  geometry(factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
    return this.track(factory());
  }

  material<T extends THREE.Material>(material: T): T {
    return this.track(material);
  }

  canvasTexture(
    width: number,
    height: number,
    draw: TextureDrawer,
    configure?: TextureConfigurator<THREE.CanvasTexture>,
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to create a 2D canvas context for texture generation');
    draw(ctx, width, height);
    const texture = new THREE.CanvasTexture(canvas);
    configure?.(texture);
    texture.needsUpdate = true;
    return this.track(texture);
  }

  dataTexture(
    data: Uint8Array | Uint16Array | Uint32Array | Float32Array,
    width: number,
    height: number,
    format: THREE.PixelFormat,
    type: THREE.TextureDataType,
    configure?: TextureConfigurator<THREE.DataTexture>,
  ): THREE.DataTexture {
    const texture = new THREE.DataTexture(data, width, height, format, type);
    configure?.(texture);
    texture.needsUpdate = true;
    return this.track(texture);
  }

  disposeAll(): void {
    for (const resource of this.resources) resource.dispose();
    this.resources.clear();
    this.disposed = true;
  }
}
