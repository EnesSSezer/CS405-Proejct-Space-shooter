// src/main.js — WebGPURenderer + TSL multi-pass RenderPipeline// (bloom, radial speed blur, vignette, red hit flash), sky dome + environment map,
// TSL spherical-mapped planet, 5-level animated ship, instanced asteroid field,
// hand-coded collisions, and C1 cubic Bezier + God Mode camera system.

import * as THREE from 'three/webgpu';
import { pass, uniform, screenUV, vec3, vec4, float, mix } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import {
  SUN_DIR,
  makeTexture,
  createShipTextures,
  createAsteroidTextures,
  createGlowAlphaTexture,
  createSkyTexture,
} from './textures.js';
import { createSkyMaterial, createPlanetMaterial } from './shaders.js';
import { createShip } from './ship.js';
import { createAsteroidField } from './asteroids.js';
import { createCombatSystem } from './combat.js';
import { createCameraController } from './camera.js';
import { createUI } from './ui.js';

// ── World Constants (60–180 s flight window: 4470 u / [28..70 u/s] = 64..160 s) ──
const PLANET_POS = new THREE.Vector3(0, 0, -4800);
const PLANET_RADIUS = 220;
const WIN_DISTANCE = 1.5 * PLANET_RADIUS; // 330 units (G2)
const SKY_RADIUS = 8000;
const INITIAL_LIVES = 3;
const HIT_FLASH_DURATION = 0.4;

// ── 1. WebGPU Renderer & Scene ──
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);

await renderer.init();

const scene = new THREE.Scene();

// Near 0.2 / Far 12000 avoids near-ship z-fighting while enclosing planet & sky dome
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.2,
  12000,
);

// ── 2. Star Lighting (S3: Crisp Planet Day/Night Terminator) ──
const sunLight = new THREE.DirectionalLight(0xfff4e0, 3.2);
sunLight.position.copy(SUN_DIR).multiplyScalar(1000);
scene.add(sunLight);

// ── 3. Sky Dome & Environment Map (T3 + Section 3.3 Environment Mapping) ──
const skyTex = createSkyTexture(renderer);
skyTex.mapping = THREE.EquirectangularReflectionMapping;
scene.environment = skyTex;
scene.environmentIntensity = 0.25;

const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(SKY_RADIUS, 64, 32),
  createSkyMaterial(skyTex),
);
skyDome.frustumCulled = false;
scene.add(skyDome);

// ── 4. Target Planet (T2 + G2) ──
const planetTex = makeTexture('./textures/worldmap.jpg', {
  srgb: true,
  repeat: false,
  renderer,
});
const planet = new THREE.Mesh(
  new THREE.SphereGeometry(PLANET_RADIUS, 64, 48),
  createPlanetMaterial(planetTex),
);
planet.position.copy(PLANET_POS);
scene.add(planet);

// ── 5. Ship, Instanced Asteroid Field, Combat & Camera Controller ──
const shipTextures = createShipTextures(renderer);
const asteroidTextures = createAsteroidTextures(renderer);
const glowAlphaTex = createGlowAlphaTexture(renderer);

const ship = createShip(shipTextures);
scene.add(ship.root);

const asteroidField = createAsteroidField(scene, asteroidTextures, glowAlphaTex);
const combat = createCombatSystem(scene, glowAlphaTex);
const cameraCtrl = createCameraController(camera, ship, renderer.domElement);

// ── 6. Multi-Pass Post-Processing Pipeline (Section 3.3, adapted from Week 9 step09.js) ──
// Pass 1: Render 3D scene to linear texture -> Pass 2+: Bloom mip chain -> Final pass:
// 8-tap radial speed blur + additive bloom + radial vignette + red asteroid-hit flash.
const pipeline = new THREE.RenderPipeline(renderer);
const scenePass = pass(scene, camera).getTextureNode('output');
const speedBlur = uniform(0);  // 0 at cruise/brake, up to 0.045 when boosting (Shift)
const hitFlash = uniform(0);   // 1 on asteroid collision, decays to 0 over 0.4 s

const toCentre = screenUV.sub(0.5);
let blurSum = vec3(0);
for (let i = 0; i < 8; i++) {
  blurSum = blurSum.add(
    scenePass.sample(screenUV.sub(toCentre.mul(speedBlur.mul(i / 8)))).rgb,
  );
}
const glow = bloom(scenePass, 0.7, 0.4, 0.85);
const vignette = float(1).sub(toCentre.length().mul(0.85).pow(2.4));
let finalCol = blurSum.div(8).add(glow.rgb).mul(vignette);
// Red impact flash overlay on ship-asteroid hit
// Note: use free function mix(a, b, t) — in TSL r187, a.mix(b, t) evaluates mix(b, t, a)!
finalCol = mix(finalCol, vec3(0.95, 0.1, 0.08), hitFlash.mul(0.45));
pipeline.outputNode = vec4(finalCol, 1);

// ── 7. Game State Machine (G8) ──
// States: 'START' | 'INTRO' | 'PLAYING' | 'PAUSED' | 'GOD' | 'WIN' | 'GAME_OVER'
let gameState = 'START';
let lives = INITIAL_LIVES;
let score = 0;
let elapsedFlightTime = 0;
let hitFlashTimer = 0;

function getDistanceToWin() {
  return Math.max(0, ship.root.position.distanceTo(PLANET_POS) - WIN_DISTANCE);
}

const ui = createUI({
  onStart: () => startGame(),
  onResume: () => togglePause(),
  onRestart: () => restartGame(),
});

function setGameState(nextState) {
  gameState = nextState;
  ui.setState(nextState, {
    score,
    elapsed: elapsedFlightTime,
    distanceToWin: getDistanceToWin(),
  });
}

function resetRunState() {
  lives = INITIAL_LIVES;
  score = 0;
  elapsedFlightTime = 0;
  hitFlashTimer = 0;
  hitFlash.value = 0;
  speedBlur.value = 0;
  ship.reset();
  asteroidField.reset();
  combat.reset();
  cameraCtrl.snapChaseToShip();
}

function startGame() {
  resetRunState();
  cameraCtrl.startIntro();
  setGameState('INTRO');
}

function restartGame() {
  resetRunState();
  cameraCtrl.startIntro();
  setGameState('INTRO');
}

function togglePause() {
  if (gameState === 'PLAYING') setGameState('PAUSED');
  else if (gameState === 'PAUSED') setGameState('PLAYING');
}

function toggleGodMode() {
  if (gameState === 'PLAYING') {
    cameraCtrl.enterGodMode();
    setGameState('GOD');
  } else if (gameState === 'GOD' && !cameraCtrl.isGodReturning()) {
    cameraCtrl.startGodReturn();
  }
}

// ── 8. Keyboard Input Tracking ──
const keys = new Set();

window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    e.preventDefault();
  }
  keys.add(e.code);

  if (e.repeat) return;

  if (e.code === 'Enter' && gameState === 'START') {
    startGame();
  } else if (e.code === 'KeyP' && (gameState === 'PLAYING' || gameState === 'PAUSED')) {
    togglePause();
  } else if (e.code === 'KeyC' && gameState === 'PLAYING') {
    cameraCtrl.toggleCockpit();
  } else if (e.code === 'KeyG' && (gameState === 'PLAYING' || gameState === 'GOD')) {
    toggleGodMode();
  } else if (e.code === 'KeyR') {
    restartGame();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('blur', () => {
  keys.clear();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function readFlightInput() {
  const left = keys.has('KeyA') || keys.has('ArrowLeft');
  const right = keys.has('KeyD') || keys.has('ArrowRight');
  const up = keys.has('KeyW') || keys.has('ArrowUp');
  const down = keys.has('KeyS') || keys.has('ArrowDown');

  return {
    steerX: (right ? 1 : 0) - (left ? 1 : 0),
    steerY: (up ? 1 : 0) - (down ? 1 : 0),
    boost: keys.has('ShiftLeft') || keys.has('ShiftRight'),
    brake: keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('KeyX'),
    fire: keys.has('Space'),
  };
}

// Initial state
resetRunState();
setGameState('START');

// ── 9. Main Render Loop ──
let lastTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);
  const realDt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  // Game simulation clock advances ONLY during PLAYING (dt = 0 in PAUSED and GOD)
  const gameDt = gameState === 'PLAYING' ? realDt : 0;

  if (gameState === 'START') {
    planet.rotation.y += 0.04 * realDt;
    ship.updateAnimation(realDt, 0.35);
    camera.up.set(0, 1, 0);
    camera.position.set(Math.sin(now * 0.0003) * 2.5, 4.2, 13.0);
    camera.lookAt(0, 0.5, -80);
  } else if (gameState === 'INTRO') {
    planet.rotation.y += 0.04 * realDt;
    ship.updateAnimation(realDt, 0.45);
    const finished = cameraCtrl.updateIntro(realDt);
    if (finished) {
      setGameState('PLAYING');
    }
  } else if (gameState === 'GOD') {
    const returned = cameraCtrl.updateGodMode(realDt, keys);
    if (returned) {
      setGameState('PLAYING');
    }
  } else if (gameState === 'PLAYING') {
    elapsedFlightTime += gameDt;
    planet.rotation.y += 0.04 * gameDt;

    const input = readFlightInput();

    // Update ship flight & animations
    ship.updateFlight(gameDt, input);

    // Fire twin lasers on Space (rate-limited inside combat.js)
    if (input.fire) {
      combat.tryFire(ship);
    }

    // Advance asteroids & explosions
    asteroidField.update(gameDt);

    // Advance lasers & check segment-sphere hits -> score +1 (G4, G6)
    combat.updateBolts(gameDt, asteroidField.asteroids, (astIndex) => {
      asteroidField.destroyAsteroid(astIndex);
      score += 1;
    });

    // Check ship-asteroid sphere-sphere collisions when not invulnerable (G5)
    if (!ship.isInvulnerable()) {
      const hitIndex = combat.checkShipCollision(ship.root.position, asteroidField.asteroids);
      if (hitIndex !== -1) {
        asteroidField.destroyAsteroid(hitIndex);
        hitFlashTimer = HIT_FLASH_DURATION;
        hitFlash.value = 1.0;
        lives = Math.max(0, lives - 1);
        if (lives <= 0) {
          ship.root.visible = false;
          setGameState('GAME_OVER');
        } else {
          ship.triggerInvulnerability(2.0);
        }
      }
    }

    // Check Win trigger near target planet (G2)
    if (gameState === 'PLAYING' && ship.root.position.distanceTo(PLANET_POS) < WIN_DISTANCE) {
      setGameState('WIN');
    }

    // Update hand-coded Bezier chase / cockpit camera
    cameraCtrl.updatePlayCamera(gameDt);
  }

  // Update post-processing uniforms
  if (gameState === 'PLAYING') {
    // Radial speed blur engages above cruise speed (42 u/s) up to 0.045 at max boost (70 u/s)
    const boostFrac = Math.max(0, (ship.getSpeed() - 42) / (70 - 42));
    speedBlur.value = boostFrac * 0.045;
  } else {
    speedBlur.value = 0;
  }

  if (hitFlashTimer > 0) {
    hitFlashTimer = Math.max(0, hitFlashTimer - realDt);
    hitFlash.value = hitFlashTimer / HIT_FLASH_DURATION;
  }

  // Update HUD whenever active
  if (gameState === 'INTRO' || gameState === 'PLAYING' || gameState === 'PAUSED' || gameState === 'GOD') {
    ui.updateHUD({
      lives,
      score,
      distanceToWin: getDistanceToWin(),
      speed: ship.getSpeed(),
      speedNorm: ship.getSpeedNorm(),
      cameraMode: cameraCtrl.getCameraLabel(gameState),
    });
  }

  // Keep sky dome centered on camera
  skyDome.position.copy(camera.position);

  // Render full multi-pass post-processing pipeline (scene -> bloom -> blur/vignette/flash)
  pipeline.render();
}

requestAnimationFrame(animate);
