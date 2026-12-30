// src/shaders.js
// Three.js r187 TSL (Three Shading Language) helpers for seamless spherical mapping (T2, T3).
// Adapted from CS405 Week 9 step05.js.

import * as THREE from 'three/webgpu';
import {
  vec2, atan, asin, fract, select, abs, dFdx, dFdy, texture, positionGeometry,
} from 'three/tsl';

/**
 * T2: Equirectangular spherical UV from a unit 3D direction vector d:
 *   u = atan2(d.z, d.x) / (2*pi) + 0.5   (longitude in [0, 1])
 *   v = asin(clamp(d.y, -1, 1)) / pi + 0.5 (latitude in [0, 1])
 */
export const sphUV = (d) => vec2(
  atan(d.z, d.x).div(2 * Math.PI).add(0.5),
  asin(d.y.clamp(-1, 1)).div(Math.PI).add(0.5),
);

/**
 * T2 seam fix: At the longitude wrap seam (u = 0 <-> 1), hardware screen-space
 * derivatives dFdx(st) / dFdy(st) spike to ~1.0, forcing the GPU to pick the
 * coarsest mipmap level along a 1-pixel vertical line.
 *
 * Fix: Evaluate a second copy st2 shifted by +0.5 in u (putting its seam on the
 * opposite side of the sphere), pick per-pixel whichever derivative has smaller
 * |du|, and pass those clean gradients to texture(tex, st).grad(dx, dy).
 */
export function wrapped(tex, st) {
  const st2 = vec2(fract(st.x.add(0.5)), st.y);
  const pick = (deriv) => select(
    abs(deriv(st).x).lessThan(abs(deriv(st2).x)),
    deriv(st),
    deriv(st2),
  );
  return texture(tex, st).grad(pick(dFdx), pick(dFdy));
}

/**
 * T3: Sky dome material — unlit BackSide sphere sampled in object space.
 * Depth writes disabled so the dome always sits behind all scene geometry.
 */
export function createSkyMaterial(skyTex) {
  const mat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
  });
  const dir = positionGeometry.normalize();
  mat.colorNode = wrapped(skyTex, sphUV(dir));
  return mat;
}

/**
 * T2 + S3: Target planet material — physically shaded MeshStandardNodeMaterial
 * using object-space positionGeometry.normalize() so continents stay locked to
 * the sphere as it rotates around Y, while directional star light produces a
 * crisp day/night terminator.
 */
export function createPlanetMaterial(planetTex) {
  // Ensure horizontal wrap is enabled for clean seam-free gradient sampling
  planetTex.wrapS = THREE.RepeatWrapping;
  planetTex.wrapT = THREE.ClampToEdgeWrapping;

  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.78,
    metalness: 0.04,
  });
  const dir = positionGeometry.normalize();
  mat.colorNode = wrapped(planetTex, sphUV(dir));
  return mat;
}
