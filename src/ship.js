// src/ship.js
// S1: 5-level hierarchical ship scene graph with animated parts (spinning radar + dynamic engine flames).
// Nose points along -Z (forward), dorsal mast along +Y, swept wings along +/-X.
//
// Hierarchy:
//   Level 1: shipRoot (Group — world transform, banking roll, pitch)
//     └── Level 2: hull (Mesh — tapered fuselage with MeshPhysicalNodeMaterial + clearcoat)
//           ├── Level 3: noseCone, tailFin (Meshes)
//           ├── Level 3: cockpitCanopy (Mesh — glossy tinted glass reflecting scene.environment)
//           ├── Level 3: dorsalMast (Group)
//           │     └── Level 4: radarDish (Group — animated continuous spin around Y)
//           └── Level 3: leftWing & rightWing (Groups — swept wings + wingtip cannon barrels)
//                 └── Level 4: leftEnginePod & rightEnginePod (Meshes — thruster nacelles)
//                       └── Level 5: leftFlame & rightFlame (Meshes — pulsing/stretching exhaust cones)

import * as THREE from 'three/webgpu';

export function createShip(shipTextures) {
  // ── Materials (WebGPU NodeMaterials, T1 + T4 + T6 + Environment Mapping) ──
  const hullMat = new THREE.MeshPhysicalNodeMaterial({
    map: shipTextures.map,
    normalMap: shipTextures.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: shipTextures.roughnessMap,
    emissiveMap: shipTextures.emissiveMap,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.35,
    metalness: 0.65,
    roughness: 0.35,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
  });

  const trimMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x263242,
    normalMap: shipTextures.normalMap,
    roughness: 0.42,
    metalness: 0.78,
    clearcoat: 0.6,
    clearcoatRoughness: 0.12,
  });

  const canopyMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x112233,
    metalness: 0.1,
    roughness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    ior: 1.8,
  });

  const glowCoreMat = new THREE.MeshBasicNodeMaterial({
    color: 0x6ef7ff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const flameOuterMat = new THREE.MeshBasicNodeMaterial({
    color: 0x1888ff,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const flameInnerMat = new THREE.MeshBasicNodeMaterial({
    color: 0xd6fcff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // ── Level 1: shipRoot ──
  const root = new THREE.Group();
  root.name = 'shipRoot';

  // ── Level 2: hull (tapered main fuselage along Z) ──
  const hullGeo = new THREE.CylinderGeometry(0.58, 0.95, 4.4, 12);
  hullGeo.rotateX(Math.PI / 2); // align cylinder axis with Z (small end toward -Z)
  hullGeo.scale(1.15, 0.72, 1.0); // sleek flattened fuselage cross-section
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.name = 'hull';
  root.add(hull);

  // Nose cone (attached to hull, pointing toward -Z)
  const noseGeo = new THREE.ConeGeometry(0.58, 2.3, 12);
  noseGeo.rotateX(-Math.PI / 2);
  noseGeo.scale(1.15, 0.72, 1.0);
  const noseCone = new THREE.Mesh(noseGeo, hullMat);
  noseCone.name = 'noseCone';
  noseCone.position.set(0, 0, -3.35);
  hull.add(noseCone);

  // Dorsal tail stabilizer fin
  const finGeo = new THREE.BoxGeometry(0.14, 1.15, 1.6);
  const tailFin = new THREE.Mesh(finGeo, hullMat);
  tailFin.name = 'tailFin';
  tailFin.position.set(0, 0.78, 1.45);
  tailFin.rotation.x = -0.28;
  hull.add(tailFin);

  // ── Level 3: cockpitCanopy (glossy tinted glass) ──
  const canopyGeo = new THREE.SphereGeometry(0.62, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.55);
  canopyGeo.scale(0.88, 0.85, 2.05);
  const cockpitCanopy = new THREE.Mesh(canopyGeo, canopyMat);
  cockpitCanopy.name = 'cockpitCanopy';
  cockpitCanopy.position.set(0, 0.42, -0.55);
  hull.add(cockpitCanopy);

  // ── Level 3: dorsalMast → Level 4: radarDish (animated continuous Y rotation) ──
  const dorsalMast = new THREE.Group();
  dorsalMast.name = 'dorsalMast';
  dorsalMast.position.set(0, 0.62, 0.65);
  hull.add(dorsalMast);

  const mastPost = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.55, 8), trimMat);
  mastPost.position.y = 0.27;
  dorsalMast.add(mastPost);

  const radarDish = new THREE.Group();
  radarDish.name = 'radarDish';
  radarDish.position.y = 0.58;
  dorsalMast.add(radarDish);

  // Curved dish + cross-bar + glowing beacon tip
  const dishGeo = new THREE.CylinderGeometry(0.42, 0.14, 0.14, 16, 1, true);
  dishGeo.rotateX(Math.PI * 0.38);
  const dishMesh = new THREE.Mesh(dishGeo, trimMat);
  radarDish.add(dishMesh);

  const dishBar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, 0.1), hullMat);
  radarDish.add(dishBar);

  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 10), glowCoreMat);
  beacon.position.set(0, 0.12, -0.14);
  radarDish.add(beacon);

  // ── Level 3: leftWing & rightWing → Level 4: Engine Pods → Level 5: Animated Flames ──
  const flames = [];
  const muzzleMarkers = [];

  function buildWingAssembly(side) {
    // side = -1 (left) or +1 (right)
    const wingGroup = new THREE.Group();
    wingGroup.name = side < 0 ? 'leftWing' : 'rightWing';
    wingGroup.position.set(side * 0.85, -0.05, 0.35);
    hull.add(wingGroup);

    // Swept main wing panel (mirror 2D shape points so triangle winding stays outward)
    const wingShape = new THREE.Shape();
    if (side > 0) {
      wingShape.moveTo(0, -1.25);
      wingShape.lineTo(2.45, 0.55);
      wingShape.lineTo(2.45, 1.35);
      wingShape.lineTo(0, 1.45);
    } else {
      wingShape.moveTo(0, 1.45);
      wingShape.lineTo(-2.45, 1.35);
      wingShape.lineTo(-2.45, 0.55);
      wingShape.lineTo(0, -1.25);
    }
    wingShape.closePath();

    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    wingGeo.rotateX(Math.PI / 2); // lay flat in XZ plane

    const wingMesh = new THREE.Mesh(wingGeo, hullMat);
    wingMesh.position.y = 0.07;
    wingGroup.add(wingMesh);

    // Wingtip laser cannon barrel (pointing along -Z)
    const cannonGeo = new THREE.CylinderGeometry(0.075, 0.095, 1.85, 10);
    cannonGeo.rotateX(Math.PI / 2);
    const cannon = new THREE.Mesh(cannonGeo, trimMat);
    cannon.position.set(side * 2.45, 0.02, 0.3);
    wingGroup.add(cannon);

    // Glowing muzzle ring + marker for laser spawning    
    const muzzleRing = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.16, 10), glowCoreMat);
    muzzleRing.rotation.x = Math.PI / 2;
    muzzleRing.position.set(side * 2.45, 0.02, -0.62);
    wingGroup.add(muzzleRing);

    const muzzleMarker = new THREE.Object3D();
    muzzleMarker.position.set(side * 2.45, 0.02, -0.8);
    wingGroup.add(muzzleMarker);
    muzzleMarkers.push(muzzleMarker);

    // Level 4: Engine nacelle pod mounted under the inner wing
    const podGeo = new THREE.CylinderGeometry(0.32, 0.38, 2.35, 14);
    podGeo.rotateX(Math.PI / 2);
    const enginePod = new THREE.Mesh(podGeo, trimMat);
    enginePod.name = side < 0 ? 'leftEnginePod' : 'rightEnginePod';
    enginePod.position.set(side * 0.92, -0.14, 0.95);
    wingGroup.add(enginePod);

    // Glowing exhaust nozzle ring at rear (+Z) of nacelle
    const nozzleRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.045, 8, 18), glowCoreMat);
    nozzleRing.position.set(0, 0, 1.18);
    enginePod.add(nozzleRing);

    // Level 5: Animated exhaust flame (outer blue + inner white-cyan core)
    const flameGroup = new THREE.Group();
    flameGroup.name = side < 0 ? 'leftFlame' : 'rightFlame';
    flameGroup.position.set(0, 0, 1.2);
    enginePod.add(flameGroup);

    const outerConeGeo = new THREE.ConeGeometry(0.27, 2.2, 14, 1, true);
    outerConeGeo.rotateX(Math.PI / 2);
    outerConeGeo.translate(0, 0, 1.1); // pivot at nozzle mouth
    const outerCone = new THREE.Mesh(outerConeGeo, flameOuterMat);
    flameGroup.add(outerCone);

    const innerConeGeo = new THREE.ConeGeometry(0.15, 1.4, 12, 1, true);
    innerConeGeo.rotateX(Math.PI / 2);
    innerConeGeo.translate(0, 0, 0.7);
    const innerCone = new THREE.Mesh(innerConeGeo, flameInnerMat);
    flameGroup.add(innerCone);

    flames.push(flameGroup);
  }

  buildWingAssembly(-1);
  buildWingAssembly(+1);

  // ── Flight Controller & Invulnerability State (G1, G5) ──
  const SPEED_MIN = 28;
  const SPEED_DEFAULT = 42;
  const SPEED_MAX = 70;
  const CORRIDOR_X = 85;
  const CORRIDOR_Y = 55;
  const LATERAL_MAX_SPEED = 46;
  const VERTICAL_MAX_SPEED = 36;

  let forwardSpeed = SPEED_DEFAULT;
  let vx = 0;
  let vy = 0;
  let bankAngle = 0;
  let pitchAngle = 0;
  let invulnTimer = 0;
  let animTime = 0;
  const velocity = new THREE.Vector3(0, 0, -SPEED_DEFAULT);

  /**
   * Animates hierarchical ship parts:
   * - radarDish spins continuously around its local Y axis
   * - leftFlame & rightFlame pulse and stretch with normalized speed in [0, 1]
   */
  function updateAnimation(dt, speedNorm = null) {
    animTime += dt;
    radarDish.rotation.y += dt * 3.4;

    const norm = speedNorm !== null
      ? speedNorm
      : (forwardSpeed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN);

    const pulse = 1.0 + Math.sin(animTime * 34.0) * 0.12 + Math.sin(animTime * 19.0) * 0.06;
    const lengthScale = (0.7 + norm * 1.2) * pulse;
    const widthScale = 0.85 + norm * 0.28;

    for (const flame of flames) {
      flame.scale.set(widthScale, widthScale, lengthScale);
    }
  }

  /**
   * G1: Updates ship forward flight, steering, soft corridor clamping, banking/pitching,
   * and G5: 2-second blinking invulnerability timer.
   */
  function updateFlight(dt, input) {
    if (dt <= 0) return;

    // 1. Forward throttle (continuous -Z motion, never stops: [28, 70] u/s)
    const targetSpeed = input.boost
      ? SPEED_MAX
      : (input.brake ? SPEED_MIN : SPEED_DEFAULT);
    const accelRate = (input.boost || input.brake) ? 4.2 : 2.2;
    forwardSpeed += (targetSpeed - forwardSpeed) * Math.min(1, dt * accelRate);
    forwardSpeed = Math.max(SPEED_MIN, Math.min(SPEED_MAX, forwardSpeed));

    // 2. Lateral & vertical steering with smooth inertia
    const targetVx = input.steerX * LATERAL_MAX_SPEED;
    const targetVy = input.steerY * VERTICAL_MAX_SPEED;
    const steerSmooth = Math.min(1, dt * 8.0);
    vx += (targetVx - vx) * steerSmooth;
    vy += (targetVy - vy) * steerSmooth;

    // Integrate position
    root.position.x += vx * dt;
    root.position.y += vy * dt;
    root.position.z -= forwardSpeed * dt;

    // Soft damping near corridor boundaries (x in [-85, 85], y in [-55, 55])
    if (Math.abs(root.position.x) > CORRIDOR_X - 8) {
      const sign = Math.sign(root.position.x);
      if (vx * sign > 0) vx *= Math.max(0, 1 - dt * 8);
    }
    if (Math.abs(root.position.y) > CORRIDOR_Y - 6) {
      const sign = Math.sign(root.position.y);
      if (vy * sign > 0) vy *= Math.max(0, 1 - dt * 8);
    }
    root.position.x = Math.max(-CORRIDOR_X, Math.min(CORRIDOR_X, root.position.x));
    root.position.y = Math.max(-CORRIDOR_Y, Math.min(CORRIDOR_Y, root.position.y));

    velocity.set(vx, vy, -forwardSpeed);

    // 3. Visual banking (roll around Z) & pitching (around X)
    const targetBank = -(vx / LATERAL_MAX_SPEED) * 0.52;
    const targetPitch = (vy / VERTICAL_MAX_SPEED) * 0.28;
    const rotSmooth = Math.min(1, dt * 10.0);
    bankAngle += (targetBank - bankAngle) * rotSmooth;
    pitchAngle += (targetPitch - pitchAngle) * rotSmooth;
    root.rotation.set(pitchAngle, 0, bankAngle);

    // 4. Invulnerability blinking (2.0 s after asteroid collision)
    if (invulnTimer > 0) {
      invulnTimer = Math.max(0, invulnTimer - dt);
      if (invulnTimer === 0) {
        root.visible = true;
      } else {
        // Blink at ~10 Hz
        root.visible = Math.floor(invulnTimer * 14) % 2 === 0;
      }
    }

    // 5. Hierarchical part animations
    updateAnimation(dt);
  }

  function triggerInvulnerability(duration = 2.0) {
    invulnTimer = duration;
  }

  function isInvulnerable() {
    return invulnTimer > 0;
  }

  function reset() {
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    root.visible = true;
    forwardSpeed = SPEED_DEFAULT;
    vx = 0;
    vy = 0;
    bankAngle = 0;
    pitchAngle = 0;
    invulnTimer = 0;
    velocity.set(0, 0, -SPEED_DEFAULT);
  }

  /**
  * Returns world-space positions of both wingtip laser muzzles.   */
  function getMuzzleWorldPositions() {
    root.updateWorldMatrix(true, true);
    return muzzleMarkers.map((m) => m.getWorldPosition(new THREE.Vector3()));
  }

  return {
    root,
    hull,
    cockpitCanopy,
    dorsalMast,
    radarDish,
    flames,
    velocity,
    getSpeed: () => forwardSpeed,
    getSpeedNorm: () => (forwardSpeed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN),
    updateAnimation,
    updateFlight,
    triggerInvulnerability,
    isInvulnerable,
    reset,
    getMuzzleWorldPositions,
  };
}
