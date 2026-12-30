// src/asteroids.js
// G3 + Section 3.3 (Instancing): 60 varied, tumbling/drifting asteroids drawn in a single
// THREE.InstancedMesh, plus bright flash + glowing fragment explosion bursts (T6 alpha map).

import * as THREE from 'three/webgpu';

export const ASTEROID_COUNT = 60;

// Corridor bounds for asteroid spawning & soft drifting bounce
const BOUNDS = {
  xMin: -95,
  xMax: 95,
  yMin: -60,
  yMax: 60,
  zMin: -4200,
  zMax: -250,
};

// Deterministic PRNG so restarts produce a fair, well-distributed belt (with slight variation per run)
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Creates a rocky, deterministically displaced icosahedron geometry so every
 * asteroid instance has an organic faceted silhouette while sharing one VBO.
 */
function createRockyGeometry() {
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Layered trig displacement keyed by direction (identical vertices stay welded!)
    const n1 = Math.sin(v.x * 3.7 + v.y * 2.3) * Math.cos(v.z * 3.1 - v.x * 1.9);
    const n2 = Math.sin(v.y * 6.1 - v.z * 5.3) * Math.cos(v.x * 4.7 + v.y * 2.9);
    const r = 1.0 + n1 * 0.16 + n2 * 0.07;
    v.multiplyScalar(r);
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  return geo;
}

export function createAsteroidField(scene, asteroidTextures, glowAlphaTex) {
  const geo = createRockyGeometry();
  const mat = new THREE.MeshStandardNodeMaterial({
    map: asteroidTextures.map,
    normalMap: asteroidTextures.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: asteroidTextures.roughnessMap,
    roughness: 0.92,
    metalness: 0.08,
  });

  // Single InstancedMesh for all 60 asteroids (1 draw call for the entire field)
  const mesh = new THREE.InstancedMesh(geo, mat, ASTEROID_COUNT);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; // asteroids span 4000 units along -Z
  scene.add(mesh);

  // Per-asteroid state table
  const asteroids = [];
  for (let i = 0; i < ASTEROID_COUNT; i++) {
    asteroids.push({
      active: true,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      tumbleAxis: new THREE.Vector3(0, 1, 0),
      tumbleSpeed: 0,
      scale: new THREE.Vector3(1, 1, 1),
      radius: 5, // bounding sphere radius for collision tests
    });
  }

  // Reusable scratch objects (zero per-frame GC allocations)
  const dummyMat = new THREE.Matrix4();
  const zeroScale = new THREE.Vector3(0, 0, 0);
  const deltaQuat = new THREE.Quaternion();
  const tintPalette = [
    new THREE.Color(0xb8aea4), // warm dusty grey
    new THREE.Color(0x9e7d6c), // iron rust
    new THREE.Color(0x6e737b), // dark basalt
    new THREE.Color(0x88929e), // cool slate
    new THREE.Color(0xa69882), // ochre regolith
  ];

  // ── Explosion Particles & Flash Bursts (T6: Alpha-Mapped Glow Sprites) ──
  const explosionGroup = new THREE.Group();
  scene.add(explosionGroup);
  const explosions = [];

  const flashMatTemplate = new THREE.SpriteNodeMaterial({
    color: 0xfff0c8,
    alphaMap: glowAlphaTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const fragMatTemplate = new THREE.SpriteNodeMaterial({
    color: 0xff8c38,
    alphaMap: glowAlphaTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  /**
   * Spawns a bright expanding flash + 18 glowing fragments at an asteroid's position.
   */
  function spawnExplosion(position, radius) {
    const flashMat = flashMatTemplate.clone();
    const flash = new THREE.Sprite(flashMat);
    flash.position.copy(position);
    const flashBaseSize = Math.max(8, radius * 2.8);
    flash.scale.set(flashBaseSize, flashBaseSize, 1);
    explosionGroup.add(flash);

    const fragments = [];
    const fragCount = 18;
    for (let i = 0; i < fragCount; i++) {
      const fMat = fragMatTemplate.clone();
      // Mix hot orange, gold, and cyan-white sparks
      if (i % 4 === 0) fMat.color.setHex(0x88f2ff);
      else if (i % 3 === 0) fMat.color.setHex(0xffd26a);
      else fMat.color.setHex(0xff6b2b);

      const sprite = new THREE.Sprite(fMat);
      sprite.position.copy(position);
      const size = (1.6 + Math.random() * 2.2) * Math.max(0.7, radius * 0.18);
      sprite.scale.set(size, size, 1);
      explosionGroup.add(sprite);

      // Random spherical velocity outward
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = (18 + Math.random() * 44) * Math.max(0.8, radius * 0.12);
      const vel = new THREE.Vector3(
        Math.sin(phi) * Math.cos(theta) * speed,
        Math.sin(phi) * Math.sin(theta) * speed,
        Math.cos(phi) * speed,
      );
      fragments.push({ sprite, vel, baseSize: size });
    }

    explosions.push({
      age: 0,
      duration: 0.72,
      flash,
      flashBaseSize,
      fragments,
    });
  }

  function clearExplosions() {
    for (const ex of explosions) {
      explosionGroup.remove(ex.flash);
      ex.flash.material.dispose();
      for (const f of ex.fragments) {
        explosionGroup.remove(f.sprite);
        f.sprite.material.dispose();
      }
    }
    explosions.length = 0;
  }

  let runCounter = 0;

  /**
   * Populates / resets all 60 asteroids with varied size, non-uniform scale,
   * color tint, tumble angular velocity, and drifting motion (42 drifters).
   */
  function reset() {
    clearExplosions();
    runCounter += 1;
    const rand = mulberry32(405000 + runCounter * 7919);
    const zSpan = BOUNDS.zMax - BOUNDS.zMin; // 3950 units

    for (let i = 0; i < ASTEROID_COUNT; i++) {
      const ast = asteroids[i];
      ast.active = true;

      // Stratified Z distribution along [-250, -4200] so the whole flight has steady action
      const frac = (i + rand() * 0.85) / ASTEROID_COUNT;
      const z = BOUNDS.zMax - frac * zSpan;
      let x = (rand() * 2 - 1) * BOUNDS.xMax;
      let y = (rand() * 2 - 1) * BOUNDS.yMax;

      // Keep the first couple of hundred units slightly forgiving near (0, 0)
      if (z > -420 && Math.hypot(x, y) < 18) {
        x += (x >= 0 ? 1 : -1) * 20;
      }

      ast.position.set(x, y, z);

      // Radius 3.5 to 14 with non-uniform scale 0.75..1.35 per axis
      const baseR = 3.5 + Math.pow(rand(), 1.35) * 10.5;
      const sx = baseR * (0.75 + rand() * 0.6);
      const sy = baseR * (0.75 + rand() * 0.6);
      const sz = baseR * (0.75 + rand() * 0.6);
      ast.scale.set(sx, sy, sz);

      // Bounding sphere radius tightly encloses the non-uniform rocky mesh
      ast.radius = Math.max(sx, sy, sz) * 0.94;

      // Random initial orientation + tumble axis/speed
      ast.quaternion.setFromEuler(new THREE.Euler(
        rand() * Math.PI * 2,
        rand() * Math.PI * 2,
        rand() * Math.PI * 2,
      ));
      ast.tumbleAxis.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      ast.tumbleSpeed = 0.25 + rand() * 1.15;

      // 42 of 60 asteroids (>35 required) drift slowly through the corridor
      if (i < 42) {
        const driftSpeed = 4.0 + rand() * 9.5;
        ast.velocity.set(
          (rand() - 0.5) * 2,
          (rand() - 0.5) * 1.6,
          (rand() - 0.5) * 0.8,
        ).normalize().multiplyScalar(driftSpeed);
      } else {
        ast.velocity.set(0, 0, 0);
      }

      // Per-instance color variation
      const baseTint = tintPalette[Math.floor(rand() * tintPalette.length)].clone();
      const shade = 0.82 + rand() * 0.34;
      baseTint.multiplyScalar(shade);
      mesh.setColorAt(i, baseTint);

      dummyMat.compose(ast.position, ast.quaternion, ast.scale);
      mesh.setMatrixAt(i, dummyMat);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  /**
   * Destroys asteroid i: zeroes its instance scale and triggers a glowing explosion.
   */
  function destroyAsteroid(index) {
    const ast = asteroids[index];
    if (!ast || !ast.active) return;
    ast.active = false;

    spawnExplosion(ast.position, ast.radius);

    // Zero scale hides the instance cleanly without rebuilding the InstancedMesh
    dummyMat.compose(ast.position, ast.quaternion, zeroScale);
    mesh.setMatrixAt(index, dummyMat);
    mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Advances asteroid tumbling, drifting (with soft corridor bounce), and explosion particles.
   */
  function update(dt) {
    if (dt <= 0) return;

    for (let i = 0; i < ASTEROID_COUNT; i++) {
      const ast = asteroids[i];
      if (!ast.active) continue;

      // Drift & bounce softly inside the flight corridor
      if (ast.velocity.lengthSq() > 0) {
        ast.position.addScaledVector(ast.velocity, dt);
        if (ast.position.x < BOUNDS.xMin) { ast.position.x = BOUNDS.xMin; ast.velocity.x = Math.abs(ast.velocity.x); }
        if (ast.position.x > BOUNDS.xMax) { ast.position.x = BOUNDS.xMax; ast.velocity.x = -Math.abs(ast.velocity.x); }
        if (ast.position.y < BOUNDS.yMin) { ast.position.y = BOUNDS.yMin; ast.velocity.y = Math.abs(ast.velocity.y); }
        if (ast.position.y > BOUNDS.yMax) { ast.position.y = BOUNDS.yMax; ast.velocity.y = -Math.abs(ast.velocity.y); }
        if (ast.position.z < BOUNDS.zMin) { ast.position.z = BOUNDS.zMin; ast.velocity.z = Math.abs(ast.velocity.z); }
        if (ast.position.z > BOUNDS.zMax) { ast.position.z = BOUNDS.zMax; ast.velocity.z = -Math.abs(ast.velocity.z); }
      }

      // Tumble around local axis
      deltaQuat.setFromAxisAngle(ast.tumbleAxis, ast.tumbleSpeed * dt);
      ast.quaternion.premultiply(deltaQuat);

      dummyMat.compose(ast.position, ast.quaternion, ast.scale);
      mesh.setMatrixAt(i, dummyMat);
    }
    mesh.instanceMatrix.needsUpdate = true;

    // Update active explosions
    for (let i = explosions.length - 1; i >= 0; i--) {
      const ex = explosions[i];
      ex.age += dt;
      const t = ex.age / ex.duration;
      if (t >= 1) {
        explosionGroup.remove(ex.flash);
        ex.flash.material.dispose();
        for (const f of ex.fragments) {
          explosionGroup.remove(f.sprite);
          f.sprite.material.dispose();
        }
        explosions.splice(i, 1);
        continue;
      }

      // Flash expands rapidly and fades out over first 40% of burst
      const flashT = Math.min(1, t * 2.5);
      const flashScale = ex.flashBaseSize * (1.0 + flashT * 1.4);
      ex.flash.scale.set(flashScale, flashScale, 1);
      ex.flash.material.opacity = (1 - flashT) * (1 - flashT);

      // Fragments fly outward and shrink/fade smoothly
      const fade = 1 - t;
      for (const f of ex.fragments) {
        f.sprite.position.addScaledVector(f.vel, dt);
        f.vel.multiplyScalar(1 - Math.min(0.9, dt * 1.6));
        const s = f.baseSize * (0.4 + 0.6 * fade);
        f.sprite.scale.set(s, s, 1);
        f.sprite.material.opacity = fade;
      }
    }
  }

  reset();

  return {
    mesh,
    asteroids,
    reset,
    destroyAsteroid,
    update,
  };
}
