// src/camera.js
// S2 + S4: Hand-coded cubic Bezier camera system (no OrbitControls / FlyControls).
// Supports:
//   (a) C1 piecewise cubic Bezier Intro Fly-In (2 segments x 1.8 s = 3.6 s)
//   (b) Velocity-matched C1 cubic Bezier Chase Camera (T = 0.35 s)
//   (c) Local-frame cubic Bezier Cockpit transition & rigid cockpit view (C key)
//   (d) God Mode free camera (G key: mouse drag + WASD + Q/E + Shift 4x) with
//       1.0 s cubic Bezier return curve on exit.

import * as THREE from 'three/webgpu';
import {
  evalBezier,
  evalBezierDeriv,
  makeC1JointControlPoint,
  buildVelocityMatchedCurve,
} from './bezier.js';

const CHASE_LOCAL_POS = new THREE.Vector3(0, 4.2, 13.0);
const CHASE_LOCAL_LOOK = new THREE.Vector3(0, 0.5, -60.0);
const COCKPIT_LOCAL_POS = new THREE.Vector3(0, 1.35, -0.6);
const COCKPIT_LOCAL_LOOK = new THREE.Vector3(0, 1.15, -120.0);

const INTRO_SEG_DURATION = 1.8;      // 2 segments -> 3.6 s total
const CHASE_CURVE_DURATION = 0.35;   // live velocity-matched Bezier window
const COCKPIT_TRANS_DURATION = 0.65; // local-frame Bezier transition
const GOD_RETURN_DURATION = 1.0;     // Bezier return from God Mode

const FREE_BASE_SPEED = 55;
const FREE_BOOST_MULT = 4.0;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

export function createCameraController(camera, ship, domElement) {
  // Active in-game camera mode: 'chase' | 'cockpit' | 'to_cockpit' | 'to_chase'
  let playMode = 'chase';

  // ── (a) Intro C1 Piecewise Cubic Bezier State ──
  let introSegIndex = 0;
  let introT = 0;
  let introPosSegs = [];
  let introLookSegs = [];

  // ── (b) Chase Live Cubic Bezier State ──
  const chasePos = new THREE.Vector3(0, 4.2, 13.0);
  const chasePosVel = new THREE.Vector3();
  const chaseLook = new THREE.Vector3(0, 0.5, -60.0);
  const chaseLookVel = new THREE.Vector3();

  // ── (c) Local-Frame Cockpit Transition State ──
  let transT = 0;
  let transPosCurve = null;
  let transLookCurve = null;

  // ── (d) God Mode Free Camera & Bezier Return State ──
  let godReturning = false;
  let godReturnT = 0;
  let godReturnPosCurve = null;
  let godReturnLookCurve = null;
  const savedGamePos = new THREE.Vector3();
  const savedGameLook = new THREE.Vector3();
  const savedGameUp = new THREE.Vector3(0, 1, 0);

  let freeYaw = 0;
  let freePitch = 0;
  let isDragging = false;
  let lastMouseX = 0;
  let lastMouseY = 0;
  let godModeActive = false;

  // Scratch vectors (zero per-frame allocations)
  const _desiredPos = new THREE.Vector3();
  const _desiredLook = new THREE.Vector3();
  const _tmpPos = new THREE.Vector3();
  const _tmpLook = new THREE.Vector3();
  const _tmpUp = new THREE.Vector3();
  const _forward = new THREE.Vector3();
  const _right = new THREE.Vector3();

  // ── Mouse Drag Listeners for God Mode Free Look ──
  domElement.addEventListener('mousedown', (e) => {
    if (!godModeActive || godReturning || e.button !== 0) return;
    isDragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging || !godModeActive || godReturning) return;
    const dx = e.clientX - lastMouseX;
    const dy = e.clientY - lastMouseY;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;

    freeYaw -= dx * 0.0045;
    freePitch = Math.max(-1.48, Math.min(1.48, freePitch - dy * 0.0045));
  });

  window.addEventListener('mouseup', () => {
    isDragging = false;
  });

  // ── Helpers ──
  function getDesiredChasePos(out) {
    return out.set(
      ship.root.position.x * 0.94 + CHASE_LOCAL_POS.x,
      ship.root.position.y + CHASE_LOCAL_POS.y,
      ship.root.position.z + CHASE_LOCAL_POS.z,
    );
  }

  function getDesiredChaseLook(out) {
    return out.set(
      ship.root.position.x,
      ship.root.position.y + CHASE_LOCAL_LOOK.y,
      ship.root.position.z + CHASE_LOCAL_LOOK.z,
    );
  }

  function snapChaseToShip() {
    playMode = 'chase';
    getDesiredChasePos(chasePos);
    getDesiredChaseLook(chaseLook);
    chasePosVel.copy(ship.velocity);
    chaseLookVel.copy(ship.velocity);
    camera.up.copy(WORLD_UP);
    camera.position.copy(chasePos);
    camera.lookAt(chaseLook);
  }

  // ── (a) Intro Fly-In: 2-Segment C1 Piecewise Cubic Bezier ──
  function startIntro() {
    playMode = 'chase';
    godModeActive = false;
    godReturning = false;
    introSegIndex = 0;
    introT = 0;

    // Segment 1: sweeps from in front & above the ship's nose around starboard (+X)
    const p0 = new THREE.Vector3(-4.5, 6.2, -16.0);
    const p1 = new THREE.Vector3(10.5, 7.8, -14.0);
    const p2 = new THREE.Vector3(17.5, 5.6, -2.5);
    const p3 = new THREE.Vector3(12.5, 4.8, 6.0);

    // Segment 2: starts at Q0 = P3 with Q1 = P3 + (P3 - P2) for exact C1 continuity,
    // settling smoothly behind the ship at CHASE_LOCAL_POS (0, 4.2, 13.0)
    const q0 = p3.clone();
    const q1 = makeC1JointControlPoint(p2, p3, INTRO_SEG_DURATION, INTRO_SEG_DURATION);
    const q2 = new THREE.Vector3(4.5, 4.2, 14.5);
    const q3 = CHASE_LOCAL_POS.clone();

    introPosSegs = [
      [p0, p1, p2, p3],
      [q0, q1, q2, q3],
    ];

    // Matching C1 piecewise Bezier for the look-at target (from ship nose -> planet ahead)
    const lp0 = new THREE.Vector3(0, 0.2, -1.5);
    const lp1 = new THREE.Vector3(0, 0.3, -1.0);
    const lp2 = new THREE.Vector3(0, 0.4, -8.0);
    const lp3 = new THREE.Vector3(0, 0.5, -22.0);

    const lq0 = lp3.clone();
    const lq1 = makeC1JointControlPoint(lp2, lp3, INTRO_SEG_DURATION, INTRO_SEG_DURATION);
    const lq2 = new THREE.Vector3(0, 0.5, -48.0);
    const lq3 = CHASE_LOCAL_LOOK.clone();

    introLookSegs = [
      [lp0, lp1, lp2, lp3],
      [lq0, lq1, lq2, lq3],
    ];

    camera.up.copy(WORLD_UP);
    camera.position.copy(p0);
    camera.lookAt(lp0);
  }

  function updateIntro(dt) {
    introT += dt / INTRO_SEG_DURATION;
    if (introT >= 1.0) {
      if (introSegIndex === 0) {
        introSegIndex = 1;
        introT -= 1.0;
      } else {
        // Intro complete -> hand off smoothly to Chase Bezier camera
        snapChaseToShip();
        return true;
      }
    }

    const posSeg = introPosSegs[introSegIndex];
    const lookSeg = introLookSegs[introSegIndex];
    evalBezier(posSeg[0], posSeg[1], posSeg[2], posSeg[3], introT, _tmpPos);
    evalBezier(lookSeg[0], lookSeg[1], lookSeg[2], lookSeg[3], introT, _tmpLook);

    camera.up.copy(WORLD_UP);
    camera.position.copy(_tmpPos);
    camera.lookAt(_tmpLook);
    return false;
  }

  // ── (b) & (c) Playing Camera: Bezier Chase & Local-Frame Cockpit ──
  function toggleCockpit() {
    if (playMode === 'chase' || playMode === 'to_chase') {
      playMode = 'to_cockpit';
      transT = 0;
      // Local-frame cubic Bezier arcing slightly up over the canopy into the cockpit
      transPosCurve = [
        CHASE_LOCAL_POS.clone(),
        new THREE.Vector3(0, 5.0, 7.2),
        new THREE.Vector3(0, 2.2, 2.0),
        COCKPIT_LOCAL_POS.clone(),
      ];
      transLookCurve = [
        CHASE_LOCAL_LOOK.clone(),
        new THREE.Vector3(0, 0.7, -80),
        new THREE.Vector3(0, 1.0, -105),
        COCKPIT_LOCAL_LOOK.clone(),
      ];
    } else {
      playMode = 'to_chase';
      transT = 0;
      transPosCurve = [
        COCKPIT_LOCAL_POS.clone(),
        new THREE.Vector3(0, 2.4, 2.5),
        new THREE.Vector3(0, 4.8, 8.2),
        CHASE_LOCAL_POS.clone(),
      ];
      transLookCurve = [
        COCKPIT_LOCAL_LOOK.clone(),
        new THREE.Vector3(0, 1.0, -100),
        new THREE.Vector3(0, 0.7, -75),
        CHASE_LOCAL_LOOK.clone(),
      ];
    }
  }

  function updatePlayCamera(dt) {
    if (playMode === 'chase') {
      // Rebuild live velocity-matched cubic Bezier curves for position & lookAt (T = 0.35 s)
      getDesiredChasePos(_desiredPos);
      getDesiredChaseLook(_desiredLook);

      const posCurve = buildVelocityMatchedCurve(
        chasePos, chasePosVel, _desiredPos, ship.velocity, CHASE_CURVE_DURATION,
      );
      const lookCurve = buildVelocityMatchedCurve(
        chaseLook, chaseLookVel, _desiredLook, ship.velocity, CHASE_CURVE_DURATION,
      );

      const s = Math.min(1, dt / CHASE_CURVE_DURATION);
      evalBezier(posCurve.p0, posCurve.p1, posCurve.p2, posCurve.p3, s, chasePos);
      evalBezierDeriv(posCurve.p0, posCurve.p1, posCurve.p2, posCurve.p3, s, chasePosVel)
        .divideScalar(CHASE_CURVE_DURATION);

      evalBezier(lookCurve.p0, lookCurve.p1, lookCurve.p2, lookCurve.p3, s, chaseLook);
      evalBezierDeriv(lookCurve.p0, lookCurve.p1, lookCurve.p2, lookCurve.p3, s, chaseLookVel)
        .divideScalar(CHASE_CURVE_DURATION);

      camera.up.copy(WORLD_UP);
      camera.position.copy(chasePos);
      camera.lookAt(chaseLook);
    } else if (playMode === 'cockpit') {
      // Rigidly attached in the ship's local frame (banks & pitches with the cockpit!)
      ship.root.updateWorldMatrix(true, false);
      _tmpPos.copy(COCKPIT_LOCAL_POS);
      ship.root.localToWorld(_tmpPos);
      _tmpLook.copy(COCKPIT_LOCAL_LOOK);
      ship.root.localToWorld(_tmpLook);

      _tmpUp.copy(WORLD_UP).applyQuaternion(ship.root.quaternion);
      camera.up.copy(_tmpUp);
      camera.position.copy(_tmpPos);
      camera.lookAt(_tmpLook);
    } else {
      // Local-frame cubic Bezier transition ('to_cockpit' or 'to_chase')
      transT = Math.min(1, transT + dt / COCKPIT_TRANS_DURATION);
      ship.root.updateWorldMatrix(true, false);

      evalBezier(
        transPosCurve[0], transPosCurve[1], transPosCurve[2], transPosCurve[3], transT, _tmpPos,
      );
      evalBezier(
        transLookCurve[0], transLookCurve[1], transLookCurve[2], transLookCurve[3], transT, _tmpLook,
      );

      // Transform local-frame Bezier points into world space so endpoints track the moving ship
      ship.root.localToWorld(_tmpPos);
      ship.root.localToWorld(_tmpLook);

      // Smoothly blend camera up vector between world-up (chase) and ship-up (cockpit)
      const shipUpWeight = playMode === 'to_cockpit' ? transT : (1 - transT);
      _tmpUp.copy(WORLD_UP).applyQuaternion(ship.root.quaternion);
      camera.up.copy(WORLD_UP).lerp(_tmpUp, shipUpWeight).normalize();
      camera.position.copy(_tmpPos);
      camera.lookAt(_tmpLook);

      if (transT >= 1) {
        if (playMode === 'to_cockpit') {
          playMode = 'cockpit';
        } else {
          playMode = 'chase';
          chasePos.copy(_tmpPos);
          chaseLook.copy(_tmpLook);
          chasePosVel.copy(ship.velocity);
          chaseLookVel.copy(ship.velocity);
        }
      }
    }
  }

  // ── (d) God Mode Free Camera & 1.0 s Bezier Return ──
  function enterGodMode() {
    godModeActive = true;
    godReturning = false;
    isDragging = false;

    // Save exact game camera pose for the Bezier return curve
    savedGamePos.copy(camera.position);
    savedGameUp.copy(camera.up);
    camera.getWorldDirection(_forward);
    savedGameLook.copy(camera.position).addScaledVector(_forward, 40);

    // Initialize free-camera yaw & pitch from current look direction
    freeYaw = Math.atan2(-_forward.x, -_forward.z);
    freePitch = Math.asin(Math.max(-1, Math.min(1, _forward.y)));
  }

  function startGodReturn() {
    if (!godModeActive || godReturning) return;
    godReturning = true;
    godReturnT = 0;
    isDragging = false;

    const currPos = camera.position.clone();
    camera.getWorldDirection(_forward);
    const currLook = currPos.clone().addScaledVector(_forward, 40);

    // Build smooth S-curve cubic Bezier back to saved game camera pose (zero start/end velocity)
    const zero = new THREE.Vector3();
    const midLift = currPos.distanceTo(savedGamePos) * 0.12;
    const p1 = currPos.clone().lerp(savedGamePos, 0.33);
    const p2 = currPos.clone().lerp(savedGamePos, 0.67);
    p1.y += Math.min(18, midLift);
    p2.y += Math.min(12, midLift * 0.6);

    godReturnPosCurve = [currPos, p1, p2, savedGamePos.clone()];
    const lookBuilder = buildVelocityMatchedCurve(
      currLook, zero, savedGameLook, zero, GOD_RETURN_DURATION,
    );
    godReturnLookCurve = [lookBuilder.p0, lookBuilder.p1, lookBuilder.p2, lookBuilder.p3];
  }

  /**
   * Updates God Mode using realDt (gameDt is 0).
   * Returns true when the Bezier return curve completes and gameplay should resume.
   */
  function updateGodMode(realDt, keys) {
    if (godReturning) {
      godReturnT = Math.min(1, godReturnT + realDt / GOD_RETURN_DURATION);
      evalBezier(
        godReturnPosCurve[0], godReturnPosCurve[1], godReturnPosCurve[2], godReturnPosCurve[3],
        godReturnT, _tmpPos,
      );
      evalBezier(
        godReturnLookCurve[0], godReturnLookCurve[1], godReturnLookCurve[2], godReturnLookCurve[3],
        godReturnT, _tmpLook,
      );

      camera.up.copy(WORLD_UP).lerp(savedGameUp, godReturnT).normalize();
      camera.position.copy(_tmpPos);
      camera.lookAt(_tmpLook);

      if (godReturnT >= 1) {
        godModeActive = false;
        godReturning = false;
        camera.up.copy(savedGameUp);
        camera.position.copy(savedGamePos);
        camera.lookAt(savedGameLook);
        return true; // signal main.js to resume PLAYING
      }
      return false;
    }

    // Compute camera orientation from freeYaw & freePitch
    const cosP = Math.cos(freePitch);
    _forward.set(
      -Math.sin(freeYaw) * cosP,
      Math.sin(freePitch),
      -Math.cos(freeYaw) * cosP,
    ).normalize();
    _right.crossVectors(_forward, WORLD_UP).normalize();

    const moveSpeed = FREE_BASE_SPEED * (
      (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? FREE_BOOST_MULT : 1.0
    );
    const step = moveSpeed * realDt;

    if (keys.has('KeyW') || keys.has('ArrowUp')) camera.position.addScaledVector(_forward, step);
    if (keys.has('KeyS') || keys.has('ArrowDown')) camera.position.addScaledVector(_forward, -step);
    if (keys.has('KeyD') || keys.has('ArrowRight')) camera.position.addScaledVector(_right, step);
    if (keys.has('KeyA') || keys.has('ArrowLeft')) camera.position.addScaledVector(_right, -step);
    if (keys.has('KeyE')) camera.position.y += step;
    if (keys.has('KeyQ')) camera.position.y -= step;

    _tmpLook.copy(camera.position).addScaledVector(_forward, 40);
    camera.up.copy(WORLD_UP);
    camera.lookAt(_tmpLook);
    return false;
  }

  function getCameraLabel(gameState) {
    if (gameState === 'INTRO') return 'INTRO FLY-IN';
    if (gameState === 'GOD') return godReturning ? 'GOD → RETURN' : 'GOD FREE CAM';
    if (playMode === 'cockpit') return 'COCKPIT';
    if (playMode === 'to_cockpit' || playMode === 'to_chase') return 'BÉZIER SHIFT';
    return 'BÉZIER CHASE';
  }

  return {
    startIntro,
    updateIntro,
    toggleCockpit,
    updatePlayCamera,
    enterGodMode,
    startGodReturn,
    updateGodMode,
    snapChaseToShip,
    isGodReturning: () => godReturning,
    getCameraLabel,
  };
}
