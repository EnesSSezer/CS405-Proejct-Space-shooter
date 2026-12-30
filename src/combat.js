// src/combat.js
// G4 + G5: Hand-coded segment-sphere laser hit tests, sphere-sphere ship-asteroid
// collisions, and rate-limited twin wingtip laser bolts (no physics engine).

import * as THREE from 'three/webgpu';

const LASER_COOLDOWN = 0.18;  // seconds between twin-bolt salvos (G4)
const LASER_SPEED = 260;      // units/s along -Z
const LASER_MAX_LIFE = 2.4;   // seconds (~624 units range)
export const SHIP_BOUNDING_RADIUS = 2.6;

// Reusable scratch vectors for zero-allocation math
const _d = new THREE.Vector3();
const _f = new THREE.Vector3();

/**
 * Exact line-segment vs. sphere intersection test (G4).
 * Prevents high-speed laser bolts from tunneling through asteroids between frames.
 *
 * Segment P(t) = A + t * (B - A), t in [0, 1]; Sphere center C, radius r.
 *   d = B - A,  f = A - C
 *   a*t^2 + b*t + c = 0,  where a = d.d, b = 2*(f.d), c = f.f - r^2
 *   discriminant D = b^2 - 4*a*c
 *   Hit if D >= 0 and (t1 in [0, 1] or t2 in [0, 1] or (t1 < 0 && t2 > 1)).
 */
export function segmentIntersectsSphere(A, B, C, r) {
  _d.subVectors(B, A);
  _f.subVectors(A, C);

  const a = _d.dot(_d);
  if (a < 1e-8) {
    // Degenerate zero-length segment: fall back to point-in-sphere test
    return _f.dot(_f) <= r * r;
  }

  const b = 2 * _f.dot(_d);
  const c = _f.dot(_f) - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return false;

  const sqrtDisc = Math.sqrt(disc);
  const inv2a = 0.5 / a;
  const t1 = (-b - sqrtDisc) * inv2a;
  const t2 = (-b + sqrtDisc) * inv2a;

  return (t1 >= 0 && t1 <= 1) || (t2 >= 0 && t2 <= 1) || (t1 < 0 && t2 > 1);
}

/**
 * Exact sphere-sphere overlap test (G5): ||posA - posB||^2 < (rA + rB)^2.
 */
export function spheresOverlap(posA, rA, posB, rB) {
  const sumR = rA + rB;
  return posA.distanceToSquared(posB) < sumR * sumR;
}

export function createCombatSystem(scene, glowAlphaTex) {
  const boltGroup = new THREE.Group();
  scene.add(boltGroup);

  // Shared geometry & node materials for laser bolts
  const boltGeo = new THREE.CylinderGeometry(0.11, 0.11, 3.8, 8);
  boltGeo.rotateX(Math.PI / 2); // align along Z

  const boltMat = new THREE.MeshBasicNodeMaterial({
    color: 0x7efbff,
  });

  const haloMat = new THREE.SpriteNodeMaterial({
    color: 0x24d8ff,
    alphaMap: glowAlphaTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const bolts = [];
  let cooldown = 0;

  function spawnBolt(origin) {
    const group = new THREE.Group();
    group.position.copy(origin);

    const core = new THREE.Mesh(boltGeo, boltMat);
    group.add(core);

    const halo = new THREE.Sprite(haloMat);
    halo.scale.set(2.4, 2.4, 1);
    group.add(halo);

    boltGroup.add(group);
    bolts.push({
      group,
      prevPos: origin.clone(),
      currPos: origin.clone(),
      age: 0,
    });
  }

  /**
   * Fires twin bolts from wingtip muzzles if cooldown has elapsed.
   */
  function tryFire(ship) {
    if (cooldown > 0) return false;
    cooldown = LASER_COOLDOWN;
    const muzzles = ship.getMuzzleWorldPositions();
    for (const pos of muzzles) {
      spawnBolt(pos);
    }
    return true;
  }

  /**
   * Advances all laser bolts and tests each [prevPos, currPos] segment against
   * every active asteroid. Calls onAsteroidShot(index) on hit.
   */
  function updateBolts(dt, asteroids, onAsteroidShot) {
    if (cooldown > 0) cooldown = Math.max(0, cooldown - dt);
    if (dt <= 0) return;

    for (let i = bolts.length - 1; i >= 0; i--) {
      const bolt = bolts[i];
      bolt.age += dt;
      if (bolt.age >= LASER_MAX_LIFE) {
        boltGroup.remove(bolt.group);
        bolts.splice(i, 1);
        continue;
      }

      bolt.prevPos.copy(bolt.currPos);
      bolt.currPos.z -= LASER_SPEED * dt;
      bolt.group.position.copy(bolt.currPos);

      // Test segment [prevPos, currPos] against every active asteroid
      let hit = false;
      for (let j = 0; j < asteroids.length; j++) {
        const ast = asteroids[j];
        if (!ast.active) continue;
        // Slight generous bolt radius (+0.35) for crisp arcade feel
        if (segmentIntersectsSphere(bolt.prevPos, bolt.currPos, ast.position, ast.radius + 0.35)) {
          onAsteroidShot(j);
          hit = true;
          break;
        }
      }

      if (hit) {
        boltGroup.remove(bolt.group);
        bolts.splice(i, 1);
      }
    }
  }

  /**
   * Tests ship bounding sphere against all active asteroids (when not invulnerable).
   * Returns the index of the first colliding asteroid, or -1 if clear.
   */
  function checkShipCollision(shipPos, asteroids) {
    for (let i = 0; i < asteroids.length; i++) {
      const ast = asteroids[i];
      if (!ast.active) continue;
      if (spheresOverlap(shipPos, SHIP_BOUNDING_RADIUS, ast.position, ast.radius)) {
        return i;
      }
    }
    return -1;
  }

  function reset() {
    for (const bolt of bolts) {
      boltGroup.remove(bolt.group);
    }
    bolts.length = 0;
    cooldown = 0;
  }

  return {
    tryFire,
    updateBolts,
    checkShipCollision,
    reset,
  };
}
