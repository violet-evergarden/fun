import type * as THREE from 'three';

export interface WindUniforms {
  uTime: { value: number };
  uWindStrength: { value: number };
}

export function createWindUniforms(): WindUniforms {
  return {
    uTime: { value: 0 },
    uWindStrength: { value: 1 },
  };
}

export type WindMode = 'tree' | 'grass';

/**
 * Injects vertex-shader wind sway into a built-in MeshStandardMaterial through
 * onBeforeCompile. Trees use the per-vertex `aSway` attribute; grass and ferns
 * use the blade's uv.y (0 = root, 1 = tip). Motion is keyed off the instance
 * world position so every tree / tuft moves with its own phase.
 */
export function applyWind(
  material: THREE.MeshStandardMaterial,
  wind: WindUniforms,
  mode: WindMode,
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = wind.uTime;
    shader.uniforms.uWindStrength = wind.uWindStrength;
    if (mode === 'tree') {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute float aSway;
uniform float uTime;
uniform float uWindStrength;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
#ifdef USE_INSTANCING
  {
    vec3 iP = instanceMatrix[3].xyz;
    float gust = 0.55 + 0.45 * sin(uTime * 0.47 + iP.x * 0.06 + iP.z * 0.05);
    float w1 = sin(uTime * 1.15 + iP.x * 0.13 + iP.z * 0.11);
    float w2 = sin(uTime * 2.45 + iP.x * 0.31 - iP.z * 0.27 + position.y * 0.4);
    float bend = (w1 * 0.6 + w2 * 0.25) * aSway * (0.35 + 0.65 * gust) * uWindStrength;
    transformed.x += bend * 0.55;
    transformed.z += bend * 0.38;
  }
#endif`,
        );
    } else {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uTime;
uniform float uWindStrength;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
#ifdef USE_INSTANCING
  {
    vec3 iP = instanceMatrix[3].xyz;
    float bendAmt = uv.y * uv.y;
    float gust = 0.5 + 0.5 * sin(uTime * 0.42 + iP.x * 0.055 + iP.z * 0.047);
    float w = sin(uTime * 1.85 + iP.x * 0.42 + iP.z * 0.36)
      + 0.45 * sin(uTime * 3.6 + iP.x * 1.05 - iP.z * 0.82);
    transformed.x += w * bendAmt * (0.06 + 0.16 * gust) * uWindStrength;
    transformed.z += w * 0.62 * bendAmt * (0.05 + 0.12 * gust) * uWindStrength;
    transformed.y -= abs(w) * bendAmt * 0.025 * uWindStrength;
  }
#endif`,
        );
    }
  };
  material.customProgramCacheKey = () => `wind-${mode}`;
}
