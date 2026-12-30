# CS405 Project 2 — Space Racer

A 3D **Space Racer** game built with **Three.js r187 (`0.187.0`)**, **`WebGPURenderer`**, and **TSL (Three Shading Language)** using static ES modules with zero build tools, zero npm packages, and zero forbidden add-ons (`OrbitControls`, `FlyControls`, or physics engines).

- **Repository**: `https://github.com/EnesSSezer/CS405-Proejct-Space-shooter`

---

## How to Run

ES modules cannot be loaded over `file://`. Serve the project root with any static HTTP server (e.g. Python) and open in Chrome (with WebGPU enabled):

```bash
python -m http.server 8405
```

Then open:

```text
http://localhost:8405/
```

---

## Controls

| Action | Key(s) |
| --- | --- |
| Start Game (from Start Screen) | `Enter` or **Launch Mission** button |
| Steer Left / Right | `A` / `D` or `←` / `→` |
| Steer Up / Down | `W` / `S` or `↑` / `↓` |
| Boost Throttle (up to `70 u/s`) | `Shift` |
| Brake Throttle (down to `28 u/s`, never stops) | `Ctrl` or `X` |
| Fire Twin Wingtip Lasers (`0.18 s` cooldown) | `Space` |
| Toggle Cockpit / Chase View (local-frame Bézier) | `C` |
| Toggle God Mode Free Camera (`dt = 0` + Bézier return) | `G` |
| God Mode Movement (while in God Mode) | Mouse drag (look), `W A S D` (move), `Q` / `E` (down/up), `Shift` (4× speed) |
| Pause / Resume | `P` |
| Instant Restart (any state, no page reload) | `R` |

---

## World Scale & Timing

- **Start Position**: `(0, 0, 0)` flying toward `-Z`.
- **Target Planet**: `(0, 0, -4800)`, radius `R = 220`, win sphere `1.5 × R = 330`.
- **Travel Distance**: `4470` units at `28–70 u/s` (cruise `42 u/s`) → **`~64 s`** (max boost), **`~106 s`** (cruise), **`~160 s`** (min brake) — always within the **60–180 s** window.
- **Frustum**: `PerspectiveCamera(60, aspect, 0.2, 12000)` — prevents near-ship z-fighting while enclosing both the planet and sky sphere (`radius = 8000`).

---

## Technique Table

### Gameplay (G1–G8)

| ID | Technique / Feature | File & Location |
| --- | --- | --- |
| **G1** | Continuous `-Z` flight (`[28, 70]` u/s), steering, soft corridor clamping (`x ∈ [-85, 85]`, `y ∈ [-55, 55]`), banking roll & pitch | `src/ship.js` — `updateFlight()` |
| **G2** | Rotating target planet (`0.04 rad/s`) at `(0, 0, -4800)`, win trigger at `distance < 330` | `src/main.js` — `PLANET_POS`, `WIN_DISTANCE`, `animate()` |
| **G3** | 60 varied asteroids (`r ∈ [3.5, 14]`, non-uniform scale `0.75–1.35`, color tint, tumble, 42 drifting with soft corridor bounce) | `src/asteroids.js` — `createAsteroidField()`, `reset()`, `update()` |
| **G4** | Rate-limited twin lasers (`0.18 s`, `260 u/s`), exact quadratic **segment–sphere** intersection `[prevPos, currPos]`, explosion flash + fragments | `src/combat.js` — `segmentIntersectsSphere()`, `tryFire()`, `updateBolts()`; `src/asteroids.js` — `spawnExplosion()` |
| **G5** | Exact **sphere–sphere** ship–asteroid collision (`r = 2.6`), 3 lives, 2-second blinking invulnerability | `src/combat.js` — `spheresOverlap()`, `checkShipCollision()`; `src/ship.js` — `triggerInvulnerability()` |
| **G6** | Laser-kill score tracking (collision kills do not increment score), displayed on HUD, Win, and Game Over | `src/main.js` — `animate()`; `src/ui.js` — `setState()`, `updateHUD()` |
| **G7** | Always-visible HUD (Lives, Score, Planet Distance, Throttle Speed, Camera Mode) | `index.html` (`#hud`); `src/ui.js` — `updateHUD()` |
| **G8** | State machine (`START` → `INTRO` → `PLAYING` ↔ `PAUSED`/`GOD` → `WIN`/`GAME_OVER`) + instant `R` reset without reload | `src/main.js` — `setGameState()`, `resetRunState()`; `src/ui.js` — `setState()` |

### Graphics & Texture Mapping (T1–T6)

| ID | Technique / Feature | File & Location |
| --- | --- | --- |
| **T1** | Procedural 512×512 UV textures with explicit color spaces (`SRGBColorSpace` for color/emissive, `NoColorSpace` linear for normal/roughness/alpha) | `src/textures.js` — `makeTexture()`, `createShipTextures()`, `createAsteroidTextures()` |
| **T2** | Object-space spherical mapping (`positionGeometry.normalize()`) on target planet (`worldmap.jpg`) + `dFdx`/`dFdy` + `texture().grad()` seam fix | `src/shaders.js` — `sphUV()`, `wrapped()`, `createPlanetMaterial()` |
| **T3** | 2048×1024 seamless equirectangular sky canvas (3D value-noise nebula, ~2,600 sphere-uniform stars, sun disc aligned with `SUN_DIR`) on `BackSide` sky sphere tracking `camera.position` | `src/textures.js` — `createSkyTexture()`; `src/shaders.js` — `createSkyMaterial()` |
| **T4** | Procedural tangent-space normal maps from periodic 2D heightfields (ship armor panels/rivets & asteroid craters) via central differences | `src/textures.js` — `heightfieldToNormalCanvas()` |
| **T5** | Mipmaps (`generateMipmaps = true`), trilinear filtering (`LinearMipmapLinearFilter`), and max hardware anisotropy | `src/textures.js` — `makeTexture()` |
| **T6** | Non-color textures: ship emissive map (feeds into Bloom), ship & asteroid roughness maps, and radial soft glow alpha map for laser halos & explosions | `src/textures.js` — `createShipTextures()`, `createAsteroidTextures()`, `createGlowAlphaTexture()` |

### Scene Graph, Bézier Cameras, Lighting & God Mode (S1–S4)

| ID | Technique / Feature | File & Location |
| --- | --- | --- |
| **S1** | 5-level ship scene graph (`shipRoot` → `hull` → `dorsalMast` → spinning `radarDish`; `shipRoot` → `hull` → `leftWing`/`rightWing` → `leftEnginePod`/`rightEnginePod` → pulsing/stretching `leftFlame`/`rightFlame`) | `src/ship.js` — `createShip()`, `updateAnimation()` |
| **S2** | Hand-coded Bernstein cubic Bézier evaluation & derivative, $C^1$ piecewise 2-segment intro fly-in (`Q1 = P3 + (P3 - P2)`), live velocity-matched Bézier chase camera (`T = 0.35 s`), and local-frame Bézier cockpit transition (`ship.root.localToWorld`) | `src/bezier.js` — `evalBezier()`, `evalBezierDeriv()`, `makeC1JointControlPoint()`, `buildVelocityMatchedCurve()`; `src/camera.js` — `startIntro()`, `updateIntro()`, `toggleCockpit()`, `updatePlayCamera()` |
| **S3** | Directional star light (`DirectionalLight(0xfff4e0, 3.2)`) along `SUN_DIR` + low `scene.environmentIntensity = 0.25` for a crisp day/night terminator on the planet | `src/textures.js` — `SUN_DIR`; `src/main.js` — `sunLight` |
| **S4** | God Mode (`G`): pauses simulation (`gameDt = 0`), unlocks hand-coded free camera (drag + `WASD` + `Q/E` + `Shift` 4×), and flies back along a `1.0 s` cubic Bézier curve on exit | `src/camera.js` — `enterGodMode()`, `startGodReturn()`, `updateGodMode()`; `src/main.js` — `toggleGodMode()` |

### Three Further Techniques (Section 3.3)

| # | Technique | File & Location |
| --- | --- | --- |
| **1** | **Instancing**: All 60 asteroids drawn in a single `THREE.InstancedMesh` with per-frame `setMatrixAt()`, per-instance `setColorAt()`, and zero-scale culling on destruction | `src/asteroids.js` — `createAsteroidField()`, `destroyAsteroid()`, `update()` |
| **2** | **Multi-Pass Post-Processing**: `THREE.RenderPipeline` with `pass(scene, camera)`, `BloomNode` (`bloom(scenePass, 0.7, 0.4, 0.85)`), 8-tap radial speed blur (`speedBlur` uniform), vignette, and decaying red hit flash (`hitFlash` uniform) | `src/main.js` — `pipeline`, `scenePass`, `speedBlur`, `hitFlash`, `glow` |
| **3** | **Environment Mapping**: Equirectangular sky texture assigned to `scene.environment` (`EquirectangularReflectionMapping`, `environmentIntensity = 0.25`) reflected on `MeshPhysicalNodeMaterial` ship hull (`clearcoat: 1`) and glossy cockpit canopy | `src/main.js` — `scene.environment = skyTex`; `src/ship.js` — `hullMat`, `canopyMat` |

---

## Assets, Reused Code & AI Disclosure

- **External Assets**:
  - `textures/worldmap.jpg` — NASA Blue Marble equirectangular Earth texture (public domain), copied from the CS405 Week 9 course package.
  - `vendor/` — Three.js r187 (`0.187.0`, MIT License) WebGPU, TSL, and `BloomNode` add-on, copied from the CS405 Week 9 course package.
  - All other textures (ship panels/normal/roughness/emissive, asteroid rock/craters/normal/roughness, soft radial glow alpha, and deep-space star/nebula sky) are generated procedurally on 2D `<canvas>` elements in `src/textures.js`.
- **Reused Week 9 Course Code**:
  - TSL `sphUV()` and `wrapped()` seam-fix pattern adapted from Week 9 `step05.js`.
  - `scene.environment` equirectangular reflection setup adapted from Week 9 `step06.js`.
  - `THREE.RenderPipeline` + `pass()` + `bloom()` + 8-tap radial speed blur + vignette graph adapted from Week 9 `step09.js`.
  - Free-camera yaw/pitch initialization from `camera.getWorldDirection()` adapted from Week 9 `lib.js` (`CameraRig.startFree`).
- **AI Usage Disclosure**:
  - **Tools**: Antigravity (IDE assistant) and Gemini.
  - **What I asked**: Architectural planning against the Three.js r187 WebGPU/TSL API, debugging WebGPU/TSL shader issues (such as the r187 `.mix()` method argument-order quirk in `src/main.js`), explanatory comments for codebase, verifying cubic Bézier $C^1$ continuity and segment–sphere collision math, and structuring the README/report.
  - **What I kept**: The modular ES file layout, the `mix(a, b, t)` free-function fix in the post-processing pipeline, procedural canvas texture boilerplate, and documentation templates—all reviewed, tuned, and verified live in Chrome.
