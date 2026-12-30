// src/bezier.js
// S2: Hand-coded cubic Bezier math (Bernstein form), first derivative,
// C1 piecewise joint builder, and velocity-matched curve builder.

import * as THREE from 'three/webgpu';

/**
 * Evaluates a cubic Bezier curve at parameter t in [0, 1] using the Bernstein basis:
 *   B(t) = (1-t)^3 * P0 + 3(1-t)^2 * t * P1 + 3(1-t) * t^2 * P2 + t^3 * P3
 */
export function evalBezier(p0, p1, p2, p3, t, out = new THREE.Vector3()) {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  return out
    .set(0, 0, 0)
    .addScaledVector(p0, uu * u)
    .addScaledVector(p1, 3 * uu * t)
    .addScaledVector(p2, 3 * u * tt)
    .addScaledVector(p3, tt * t);
}

/**
 * Evaluates the first derivative B'(t) of a cubic Bezier curve at t in [0, 1]:
 *   B'(t) = 3(1-t)^2 * (P1 - P0) + 6(1-t)t * (P2 - P1) + 3t^2 * (P3 - P2)
 * Divide by curve duration T to obtain world-space velocity v(t) = B'(t) / T.
 */
export function evalBezierDeriv(p0, p1, p2, p3, t, out = new THREE.Vector3()) {
  const u = 1 - t;
  const c0 = 3 * u * u;
  const c1 = 6 * u * t;
  const c2 = 3 * t * t;

  return out
    .set(0, 0, 0)
    .addScaledVector(p1, c0)
    .addScaledVector(p0, -c0)
    .addScaledVector(p2, c1)
    .addScaledVector(p1, -c1)
    .addScaledVector(p3, c2)
    .addScaledVector(p2, -c2);
}

/**
 * Computes control point Q1 for Segment 2 (starting at Q0 = P3) to guarantee
 * C1 continuity across the joint with Segment 1 (ending with P2, P3):
 *   B1'(1) / T1 = 3(P3 - P2) / T1  ==  B2'(0) / T2 = 3(Q1 - P3) / T2
 *   => Q1 = P3 + (P3 - P2) * (T2 / T1)
 * For equal segment durations (T1 == T2), this simplifies to Q1 = P3 + (P3 - P2).
 */
export function makeC1JointControlPoint(p2, p3, seg1Duration = 1, seg2Duration = 1) {
  const ratio = seg2Duration / seg1Duration;
  return new THREE.Vector3()
    .subVectors(p3, p2)
    .multiplyScalar(ratio)
    .add(p3);
}

/**
 * Builds a cubic Bezier curve [P0, P1, P2, P3] of duration T that matches
 * initial position/velocity (p0, v0) and target position/velocity (p3, v3):
 *   P1 = p0 + v0 * (T / 3)
 *   P2 = p3 - v3 * (T / 3)
 */
export function buildVelocityMatchedCurve(p0, v0, p3, v3, duration) {
  const thirdT = duration / 3;
  return {
    p0: p0.clone(),
    p1: p0.clone().addScaledVector(v0, thirdT),
    p2: p3.clone().addScaledVector(v3, -thirdT),
    p3: p3.clone(),
    duration,
  };
}
