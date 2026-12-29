import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/**
 * WebGL renderer plus a compact HDR post-processing chain
 * (scene → bloom → ACES tone mapping / sRGB output).
 */
export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly renderPass: RenderPass;
  private readonly outputPass: OutputPass;
  private pixelRatio = 1;
  private basePixelRatio = 1;
  private renderScale = 1;
  private viewportWidth = 1280;
  private viewportHeight = 720;

  constructor(canvas: HTMLCanvasElement, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.shadowMap.enabled = true;
    // PCFSoftShadowMap was removed in three r188; PCFShadowMap + light.shadow.radius gives soft edges.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Stats are accumulated manually across every composer pass.
    this.renderer.info.autoReset = false;

    const size = new THREE.Vector2();
    this.renderer.getDrawingBufferSize(size);
    const target = new THREE.WebGLRenderTarget(Math.max(size.x, 1), Math.max(size.y, 1), {
      type: THREE.HalfFloatType,
      samples: 2,
    });
    this.composer = new EffectComposer(this.renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.42, 0.72, 0.82);
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  get currentPixelRatio(): number {
    return this.pixelRatio;
  }

  get currentRenderScale(): number {
    return this.renderScale;
  }

  setSize(width: number, height: number): void {
    this.viewportWidth = Math.max(1, width);
    this.viewportHeight = Math.max(1, height);
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.applySize();
  }

  /**
   * Dynamic resolution: scales the internal render resolution (0.55–1.0 of the
   * device pixel ratio) so weak GPUs can hold frame rate without changing the
   * CSS-sized canvas or the DOM HUD.
   */
  setRenderScale(scale: number): void {
    const clamped = Math.min(1, Math.max(0.55, scale));
    if (Math.abs(clamped - this.renderScale) < 1e-3) return;
    this.renderScale = clamped;
    this.applySize();
  }

  private applySize(): void {
    const ratio = Math.max(0.55, this.basePixelRatio * this.renderScale);
    this.pixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.viewportWidth, this.viewportHeight, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(this.viewportWidth, this.viewportHeight);
  }

  setCamera(camera: THREE.Camera): void {
    this.renderPass.camera = camera;
  }

  render(): void {
    this.renderer.info.reset();
    this.composer.render();
  }

  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  get triangles(): number {
    return this.renderer.info.render.triangles;
  }

  get gpuDescription(): string {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const value = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      if (typeof value === 'string') return value;
    }
    return gl.getParameter(gl.RENDERER) as string;
  }

  dispose(): void {
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.renderPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
