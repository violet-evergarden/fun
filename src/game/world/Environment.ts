import * as THREE from 'three';
import type { AssetManager } from '../core/AssetManager';
import type { GameSystem, Vec3Like } from '../core/GameTypes';

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uTime;
  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = p * 2.03 + vec2(17.1, 9.4);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 sky = mix(uHorizon, uZenith, smoothstep(0.0, 0.62, h));
    sky = mix(uGround, sky, smoothstep(-0.14, 0.02, h));

    // Slow drifting cloud deck projected onto the dome.
    vec2 cuv = d.xz / max(h + 0.22, 0.07) * 0.5 + vec2(uTime * 0.0035, uTime * 0.0018);
    float clouds = smoothstep(0.46, 0.8, fbm(cuv)) * smoothstep(0.02, 0.22, h);
    vec3 cloudColor = mix(vec3(0.055, 0.075, 0.085), vec3(0.3, 0.2, 0.14), smoothstep(0.02, 0.4, h));
    sky = mix(sky, cloudColor, clouds * 0.6);

    // Sun disc + warm atmospheric scattering around it.
    float s = max(dot(d, normalize(uSunDir)), 0.0);
    float glow = pow(s, 900.0) * 9.0 + pow(s, 22.0) * 0.42 + pow(s, 4.0) * 0.13;
    sky += uSunColor * glow * smoothstep(-0.06, 0.08, h);

    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const DEG = Math.PI / 180;

/**
 * Sky dome, sun + shadow rig, hemisphere fill, exponential fog and the PMREM
 * environment map derived from the procedural sky. The sun drifts very slowly
 * so the scene lighting stays alive without any hard cuts.
 */
export class Environment implements GameSystem {
  readonly name = 'environment';

  readonly fogColor = new THREE.Color(0x14231f);
  readonly fogDensity = 0.0165;
  readonly sunColor = new THREE.Color(0xffc28a);

  private readonly scene: THREE.Scene;
  private readonly sun: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly skyGeometrySmall: THREE.BufferGeometry;
  private readonly envTarget: THREE.WebGLRenderTarget;
  readonly sunDirection = new THREE.Vector3();
  private readonly shadowFocus = new THREE.Vector3();
  private readonly baseAzimuth = -122 * DEG;
  private readonly baseElevation = 31 * DEG;
  private readonly glRenderer: THREE.WebGLRenderer;
  private shadowFrame = 0;
  private lastShadowX = Number.NaN;
  private lastShadowY = Number.NaN;
  private lastShadowZ = Number.NaN;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, assets: AssetManager) {
    this.scene = scene;
    this.glRenderer = renderer;
    // Shadow map refreshes are throttled in update() (30 Hz, or immediately when
    // the focus moves); the sun drifts slowly so this is visually lossless.
    renderer.shadowMap.autoUpdate = false;

    scene.background = this.fogColor;
    scene.fog = new THREE.FogExp2(this.fogColor.getHex(), this.fogDensity);

    this.skyMaterial = assets.material(
      new THREE.ShaderMaterial({
        name: 'SkyMaterial',
        vertexShader: SKY_VERTEX,
        fragmentShader: SKY_FRAGMENT,
        uniforms: {
          uZenith: { value: new THREE.Color(0x0a1726) },
          uHorizon: { value: new THREE.Color(0x3f595c) },
          uGround: { value: new THREE.Color(0x060a09) },
          uSunColor: { value: new THREE.Color(0xffa45c) },
          uSunDir: { value: new THREE.Vector3(0, 1, 0) },
          uTime: { value: 0 },
        },
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );

    const skyGeometry = assets.geometry(() => new THREE.SphereGeometry(420, 40, 20));
    const skyMesh = new THREE.Mesh(skyGeometry, this.skyMaterial);
    skyMesh.name = 'SkyDome';
    skyMesh.frustumCulled = false;
    skyMesh.renderOrder = -10;
    skyMesh.matrixAutoUpdate = false;
    scene.add(skyMesh);

    // Small copy of the dome used solely to bake the PMREM environment map.
    this.skyGeometrySmall = assets.geometry(() => new THREE.SphereGeometry(30, 32, 16));
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(this.skyGeometrySmall, this.skyMaterial));
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envSceneBg = new THREE.Color(0x1b2a2b);
    envScene.background = envSceneBg;
    this.updateSun(0);
    this.envTarget = pmrem.fromScene(envScene, 0.06, 0.1, 100);
    pmrem.dispose();
    scene.environment = this.envTarget.texture;
    scene.environmentIntensity = 0.7;

    this.hemi = new THREE.HemisphereLight(0x6f8e9c, 0x2a3627, 0.9);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(this.sunColor.getHex(), 4.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -32;
    this.sun.shadow.camera.right = 32;
    this.sun.shadow.camera.top = 32;
    this.sun.shadow.camera.bottom = -32;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 200;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.045;
    this.sun.shadow.radius = 2.4;
    scene.add(this.sun);
    scene.add(this.sun.target);
  }

  get envTexture(): THREE.Texture {
    return this.envTarget.texture;
  }

  /** Update the part of the world that shadows are centred on (the player). */
  setShadowFocus(point: Vec3Like): void {
    this.shadowFocus.set(point.x, point.y, point.z);
  }

  private updateSun(elapsed: number): void {
    const azimuth = this.baseAzimuth + Math.sin(elapsed * 0.012) * 0.085;
    const elevation = this.baseElevation + Math.sin(elapsed * 0.019 + 1.0) * 0.022;
    this.sunDirection.set(
      Math.cos(elevation) * Math.sin(azimuth),
      Math.sin(elevation),
      Math.cos(elevation) * Math.cos(azimuth),
    );
    this.skyMaterial.uniforms.uSunDir.value.copy(this.sunDirection);
  }

  update(_dt: number, elapsed: number): void {
    this.skyMaterial.uniforms.uTime.value = elapsed;
    this.updateSun(elapsed);

    // Snap the shadow focus to a coarse grid so the shadow map does not shimmer.
    const snap = 0.5;
    const fx = Math.round(this.shadowFocus.x / snap) * snap;
    const fy = Math.round(this.shadowFocus.y / snap) * snap;
    const fz = Math.round(this.shadowFocus.z / snap) * snap;
    this.sun.target.position.set(fx, fy, fz);
    this.sun.position.set(
      fx + this.sunDirection.x * 85,
      fy + this.sunDirection.y * 85,
      fz + this.sunDirection.z * 85,
    );
    this.sun.target.updateMatrixWorld();

    this.shadowFrame += 1;
    const moved =
      Math.abs(fx - this.lastShadowX) +
        Math.abs(fy - this.lastShadowY) +
        Math.abs(fz - this.lastShadowZ) >
      0.01;
    if (moved || this.shadowFrame < 3 || this.shadowFrame % 2 === 0) {
      this.glRenderer.shadowMap.needsUpdate = true;
      this.lastShadowX = fx;
      this.lastShadowY = fy;
      this.lastShadowZ = fz;
    }
  }

  dispose(): void {
    this.envTarget.dispose();
    this.scene.environment = null;
    this.scene.fog = null;
    // Geometry, material and shadow map textures are released via AssetManager / Renderer.
    void this.skyGeometrySmall;
  }
}
