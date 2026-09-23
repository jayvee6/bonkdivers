// src/utils.ts
// Matrix helper utilities using gl-matrix
// Provides functions to create perspective, orthographic, and lookAt matrices.

import { mat4, vec3 } from 'gl-matrix';

export function perspectiveMatrix(fovDegrees: number, aspect: number, near: number, far: number): Float32Array {
  const fovRadians = (fovDegrees * Math.PI) / 180.0;
  const out = mat4.create();
  mat4.perspective(out, fovRadians, aspect, near, far);
  return new Float32Array(out);
}

export function orthographicMatrix(left: number, right: number, bottom: number, top: number, near: number, far: number): Float32Array {
  const out = mat4.create();
  mat4.ortho(out, left, right, bottom, top, near, far);
  return new Float32Array(out);
}

export function lookAtMatrix(eye: Float32Array, target: Float32Array, up: Float32Array): Float32Array {
  const out = mat4.create();
  mat4.lookAt(out, eye as unknown as vec3, target as unknown as vec3, up as unknown as vec3);
  return new Float32Array(out);
}

export function multiplyMatrices(a: Float32Array, b: Float32Array): Float32Array {
  const out = mat4.create();
  mat4.multiply(out, a as unknown as mat4, b as unknown as mat4);
  return new Float32Array(out);
}
