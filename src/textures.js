// src/textures.js
// Procedural 2D canvas textures + shared texture loader helper (T1, T3, T4, T5, T6).
// Color maps use sRGB (THREE.SRGBColorSpace); data maps (normal, roughness, alpha) use linear (THREE.NoColorSpace).

import * as THREE from 'three/webgpu';

// Shared star/sun direction used by both the sky dome sun disc and the scene DirectionalLight.
export const SUN_DIR = new THREE.Vector3(0.75, 0.32, 0.58).normalize();

/**
 * Wraps an HTMLCanvasElement or image URL in a configured Three.js texture.
 * - T1: sRGB for color maps, NoColorSpace (linear) for normal/roughness/alpha maps
 * - T5: mipmaps + trilinear filtering + maximum hardware anisotropy
 */
export function makeTexture(image, { srgb = true, repeat = true, renderer = null } = {}) {
  const tex = image instanceof HTMLCanvasElement
    ? new THREE.CanvasTexture(image)
    : new THREE.TextureLoader().load(image);

  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (renderer) tex.anisotropy = renderer.getMaxAnisotropy();
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  return tex;
}

// ── Deterministic PRNG & 3D Value Noise (for seamless spherical nebula & rock detail) ──

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(ix, iy, iz) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise3D(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = smoothstep(x - ix), fy = smoothstep(y - iy), fz = smoothstep(z - iz);

  const c000 = hash3(ix, iy, iz);
  const c100 = hash3(ix + 1, iy, iz);
  const c010 = hash3(ix, iy + 1, iz);
  const c110 = hash3(ix + 1, iy + 1, iz);
  const c001 = hash3(ix, iy, iz + 1);
  const c101 = hash3(ix + 1, iy, iz + 1);
  const c011 = hash3(ix, iy + 1, iz + 1);
  const c111 = hash3(ix + 1, iy + 1, iz + 1);

  const x00 = c000 + (c100 - c000) * fx;
  const x10 = c010 + (c110 - c010) * fx;
  const x01 = c001 + (c101 - c001) * fx;
  const x11 = c011 + (c111 - c011) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

function fbm3D(x, y, z, octaves = 4) {
  let sum = 0, amp = 0.5, freq = 1.0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3D(x * freq, y * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return sum / norm;
}

/**
 * T4: Converts a periodic scalar heightfield into a tangent-space normal map canvas.
 * Central differences compute surface slope (dH/du, dH/dv), normalized to RGB in [0, 255].
 */
function heightfieldToNormalCanvas(height, size, strength = 3.0) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const mask = size - 1; // size is a power of two (512)

  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      // Central differences; CanvasTexture flips Y so +v corresponds to -y
      const dhdu = height[y * size + xp] - height[y * size + xm];
      const dhdv = height[ym * size + x] - height[yp * size + x];

      let nx = -dhdu * strength;
      let ny = -dhdv * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

// ── Ship Hull Procedural Texture Set (512×512: Color, Normal, Roughness, Emissive) ──

export function createShipTextures(renderer) {
  const size = 512;
  const rand = mulberry32(40501);

  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const emissCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = emissCanvas.width = size;
  colorCanvas.height = roughCanvas.height = emissCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const eCtx = emissCanvas.getContext('2d');

  // Base metallic hull paint (cool titanium-slate with subtle panel variation)
  cCtx.fillStyle = '#55687d';
  cCtx.fillRect(0, 0, size, size);

  // Base roughness (~0.35 -> 90/255)
  rCtx.fillStyle = 'rgb(96, 96, 96)';
  rCtx.fillRect(0, 0, size, size);

  // Emissive starts black (no glow except glowing accents)
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // Heightfield for T4 tangent-space normal map
  const height = new Float32Array(size * size);
  height.fill(0.5);

  // Draw staggered aerospace armor panels
  const rows = 8;
  const rowH = size / rows;
  for (let row = 0; row < rows; row++) {
    const cols = row % 2 === 0 ? 4 : 6;
    const colW = size / cols;
    for (let col = 0; col < cols; col++) {
      const x = Math.floor(col * colW);
      const y = Math.floor(row * rowH);
      const w = Math.floor(colW);
      const h = Math.floor(rowH);

      const shade = 78 + Math.floor(rand() * 34);
      const blueBias = 22 + Math.floor(rand() * 14);
      cCtx.fillStyle = `rgb(${shade}, ${shade + 12}, ${shade + blueBias})`;
      cCtx.fillRect(x + 2, y + 2, w - 4, h - 4);

      // Slightly different roughness per panel for realistic specular breakup
      const rough = 70 + Math.floor(rand() * 55);
      rCtx.fillStyle = `rgb(${rough}, ${rough}, ${rough})`;
      rCtx.fillRect(x + 2, y + 2, w - 4, h - 4);

      // Raised panel plateau in heightfield, recessed 2px seams around edges
      const panelH = 0.52 + rand() * 0.08;
      for (let py = y; py < y + h; py++) {
        for (let px = x; px < x + w; px++) {
          const onSeam = px < x + 2 || px >= x + w - 2 || py < y + 2 || py >= y + h - 2;
          height[py * size + px] = onSeam ? 0.12 : panelH;
        }
      }

      // Corner rivets (dots in color + bumps in heightfield)
      const inset = 7;
      const rivets = [
        [x + inset, y + inset],
        [x + w - inset, y + inset],
        [x + inset, y + h - inset],
        [x + w - inset, y + h - inset],
      ];
      cCtx.fillStyle = '#334152';
      for (const [rx, ry] of rivets) {
        cCtx.beginPath();
        cCtx.arc(rx, ry, 2.0, 0, Math.PI * 2);
        cCtx.fill();
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const distSq = dx * dx + dy * dy;
            if (distSq <= 4) {
              const px = (rx + dx) & (size - 1);
              const py = (ry + dy) & (size - 1);
              height[py * size + px] = 0.85 - distSq * 0.08;
            }
          }
        }
      }
    }
  }

  // Dark seam lines in color & high roughness inside panel grooves
  cCtx.strokeStyle = '#1e2936';
  cCtx.lineWidth = 2;
  rCtx.strokeStyle = 'rgb(210, 210, 210)';
  rCtx.lineWidth = 2;
  for (let row = 0; row < rows; row++) {
    const y = row * rowH;
    cCtx.beginPath(); cCtx.moveTo(0, y); cCtx.lineTo(size, y); cCtx.stroke();
    rCtx.beginPath(); rCtx.moveTo(0, y); rCtx.lineTo(size, y); rCtx.stroke();
  }

  // Subtle brushed-metal streaks
  cCtx.strokeStyle = 'rgba(220, 238, 255, 0.06)';
  cCtx.lineWidth = 1;
  for (let i = 0; i < 240; i++) {
    const y = rand() * size;
    cCtx.beginPath();
    cCtx.moveTo(0, y);
    cCtx.lineTo(size, y);
    cCtx.stroke();
  }

  // Racing livery accent stripes (vibrant cyan + crisp white)
  cCtx.fillStyle = '#14c8ff';
  cCtx.fillRect(0, 122, size, 12);
  cCtx.fillRect(0, 378, size, 12);
  cCtx.fillStyle = '#e8f6ff';
  cCtx.fillRect(0, 138, size, 4);
  cCtx.fillRect(0, 370, size, 4);

  // T6: Emissive glowing cyan trim, cockpit vents, and wing stripes (feeds into Bloom)  
  eCtx.fillStyle = '#00e5ff';
  eCtx.fillRect(0, 124, size, 8);
  eCtx.fillRect(0, 380, size, 8);
  for (let x = 24; x < size; x += 64) {
    eCtx.fillStyle = '#38f6ff';
    eCtx.fillRect(x, 246, 26, 12);
    // Warm amber navigation/vent slits
    eCtx.fillStyle = '#ff9838';
    eCtx.fillRect(x + 8, 56, 10, 5);
  }

  const normalCanvas = heightfieldToNormalCanvas(height, size, 3.6);

  return {
    map: makeTexture(colorCanvas, { srgb: true, repeat: true, renderer }),
    normalMap: makeTexture(normalCanvas, { srgb: false, repeat: true, renderer }),
    roughnessMap: makeTexture(roughCanvas, { srgb: false, repeat: true, renderer }),
    emissiveMap: makeTexture(emissCanvas, { srgb: true, repeat: true, renderer }),
  };
}

// ── Asteroid Procedural Texture Set (512×512: Cratered Rock Color, Normal, Roughness) ──

export function createAsteroidTextures(renderer) {
  const size = 512;
  const rand = mulberry32(40502);

  const height = new Float32Array(size * size);

  // Base periodic rock noise using torus-mapped 3D noise (seamless in U and V)
  const twoPi = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = (y / size) * twoPi;
    const cy = Math.cos(v), sy = Math.sin(v);
    for (let x = 0; x < size; x++) {
      const u = (x / size) * twoPi;
      const nx = Math.cos(u) * 1.4;
      const ny = Math.sin(u) * 1.4;
      const nz = cy * 1.4 + sy * 0.7;
      const n = fbm3D(nx + 3.1, ny + 7.4, nz + 1.9, 4);
      height[y * size + x] = 0.55 + (n - 0.5) * 0.45;
    }
  }

  // Stamp circular impact craters with raised rims (wrapped across texture edges)
  const craterCount = 42;
  for (let i = 0; i < craterCount; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const r = 10 + rand() * 38;
    const depth = 0.14 + rand() * 0.22;
    const rOuter = r * 1.28;
    const bound = Math.ceil(rOuter);

    for (let dy = -bound; dy <= bound; dy++) {
      const py = ((Math.floor(cy) + dy) % size + size) % size;
      for (let dx = -bound; dx <= bound; dx++) {
        const px = ((Math.floor(cx) + dx) % size + size) % size;
        const d = Math.hypot(dx, dy) / r;
        if (d < 1.0) {
          // Parabolic bowl
          height[py * size + px] -= depth * (1 - d * d);
        } else if (d < 1.28) {
          // Soft raised ejecta rim
          const rimT = (d - 1.0) / 0.28;
          height[py * size + px] += depth * 0.28 * Math.sin(rimT * Math.PI);
        }
      }
    }
  }

  // Build color & roughness canvases from the cratered heightfield
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let i = 0; i < size * size; i++) {
    const h = Math.max(0, Math.min(1, height[i]));
    const idx = i * 4;
    // Dusty grey-brown regolith: darker inside crater bowls, lighter on rims
    cImg.data[idx] = Math.round(78 + h * 112);
    cImg.data[idx + 1] = Math.round(72 + h * 102);
    cImg.data[idx + 2] = Math.round(68 + h * 92);
    cImg.data[idx + 3] = 255;

    // Roughness: rough rock (0.72–0.96)
    const rough = Math.round((0.96 - h * 0.24) * 255);
    rImg.data[idx] = rough;
    rImg.data[idx + 1] = rough;
    rImg.data[idx + 2] = rough;
    rImg.data[idx + 3] = 255;
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = heightfieldToNormalCanvas(height, size, 5.0);

  return {
    map: makeTexture(colorCanvas, { srgb: true, repeat: true, renderer }),
    normalMap: makeTexture(normalCanvas, { srgb: false, repeat: true, renderer }),
    roughnessMap: makeTexture(roughCanvas, { srgb: false, repeat: true, renderer }),
  };
}

// ── T6: Radial Soft Glow Alpha Map (for laser glows & explosion sprites) ──

export function createGlowAlphaTexture(renderer) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.7, 'rgba(255, 255, 255, 0.18)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  return makeTexture(canvas, { srgb: false, repeat: false, renderer });
}

// ── T3: Deep-Space Equirectangular Sky Texture (2048×1024) ──

export function createSkyTexture(renderer) {
  const W = 2048;
  const H = 1024;
  const rand = mulberry32(40503);

  // 1. Paint seamless 3D value-noise nebula + sun corona at 512×256, then upscale smoothly
  const lowW = 512;
  const lowH = 256;
  const nebCanvas = document.createElement('canvas');
  nebCanvas.width = lowW;
  nebCanvas.height = lowH;
  const nCtx = nebCanvas.getContext('2d');
  const nImg = nCtx.createImageData(lowW, lowH);
  const nd = nImg.data;

  for (let py = 0; py < lowH; py++) {
    // Match sphUV(): v = 1 at top (py=0), latitude in [-pi/2, +pi/2]
    const v = 1.0 - (py + 0.5) / lowH;
    const lat = (v - 0.5) * Math.PI;
    const cosLat = Math.cos(lat);
    const dy = Math.sin(lat);

    for (let px = 0; px < lowW; px++) {
      const u = (px + 0.5) / lowW;
      const lon = (u - 0.5) * Math.PI * 2;
      const dx = cosLat * Math.cos(lon);
      const dz = cosLat * Math.sin(lon);

      // 3D FBM evaluated directly on the unit sphere -> zero seam at u = 0 / 1
      const n1 = fbm3D(dx * 2.4 + 1.3, dy * 2.4 - 0.7, dz * 2.4 + 2.1, 4);
      const n2 = fbm3D(dx * 5.2 - 3.2, dy * 5.2 + 2.4, dz * 5.2 - 1.5, 3);

      // Subtle galactic band tilted across the sky
      const galactic = Math.exp(-Math.pow((dy * 0.8 + dx * 0.45 - dz * 0.35) * 3.4, 2));
      const cloud = Math.max(0, n1 - 0.42) * 1.9;
      const wisp = Math.max(0, n2 - 0.52) * 1.5;

      // Deep space base + dark-blue / violet / faint teal nebula clouds
      let r = 3 + cloud * 24 + wisp * 28 + galactic * 12;
      let g = 6 + cloud * 18 + wisp * 16 + galactic * 16;
      let b = 15 + cloud * 54 + wisp * 34 + galactic * 30;

      // Bright star/sun glow aligned with SUN_DIR in 3D direction space
      const sunDot = dx * SUN_DIR.x + dy * SUN_DIR.y + dz * SUN_DIR.z;
      if (sunDot > 0.85) {
        const halo = Math.pow((sunDot - 0.85) / 0.15, 4.0);
        const core = sunDot > 0.996 ? Math.pow((sunDot - 0.996) / 0.004, 1.5) : 0;
        r += halo * 180 + core * 255;
        g += halo * 155 + core * 245;
        b += halo * 110 + core * 215;
      }

      const idx = (py * lowW + px) * 4;
      nd[idx] = Math.min(255, Math.round(r));
      nd[idx + 1] = Math.min(255, Math.round(g));
      nd[idx + 2] = Math.min(255, Math.round(b));
      nd[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  // 2. Upscale nebula onto the full 2048×1024 sky canvas
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = W;
  skyCanvas.height = H;
  const ctx = skyCanvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(nebCanvas, 0, 0, W, H);

  // 3. Draw ~2,500 crisp stars sampled uniformly on the sphere (avoiding pole clustering)
  const starTints = [
    [255, 255, 255], // white
    [205, 228, 255], // blue-white
    [175, 210, 255], // hot blue
    [255, 240, 210], // warm yellow
    [255, 212, 175], // orange giant
  ];

  const starCount = 2600;
  for (let i = 0; i < starCount; i++) {
    // Uniform area sampling on the sphere: sin(lat) uniform in [-1, 1]
    const sinLat = rand() * 2 - 1;
    const lat = Math.asin(sinLat);
    const u = rand();
    const v = lat / Math.PI + 0.5;

    const sx = u * W;
    const sy = (1.0 - v) * H;
    const tint = starTints[Math.floor(rand() * starTints.length)];
    const brightness = 0.35 + Math.pow(rand(), 2.2) * 0.65;
    const radius = rand() < 0.08 ? 1.6 + rand() * 1.1 : 0.65 + rand() * 0.85;

    ctx.fillStyle = `rgba(${tint[0]}, ${tint[1]}, ${tint[2]}, ${brightness.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Crisp sun disc center at exact (u, v) of SUN_DIR
  const sunU = Math.atan2(SUN_DIR.z, SUN_DIR.x) / (2 * Math.PI) + 0.5;
  const sunV = Math.asin(Math.max(-1, Math.min(1, SUN_DIR.y))) / Math.PI + 0.5;
  const sunX = sunU * W;
  const sunY = (1.0 - sunV) * H;

  const sunGrad = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, 54);
  sunGrad.addColorStop(0.0, 'rgba(255, 253, 242, 1.0)');
  sunGrad.addColorStop(0.22, 'rgba(255, 238, 198, 0.92)');
  sunGrad.addColorStop(0.55, 'rgba(255, 200, 128, 0.32)');
  sunGrad.addColorStop(1.0, 'rgba(255, 180, 100, 0.0)');
  ctx.fillStyle = sunGrad;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 54, 0, Math.PI * 2);
  ctx.fill();

  const skyTex = makeTexture(skyCanvas, { srgb: true, repeat: false, renderer });
  // Also allow wrapping horizontally so wrapped() seam-fix filtering never clamps at u = 0 / 1
  skyTex.wrapS = THREE.RepeatWrapping;
  skyTex.wrapT = THREE.ClampToEdgeWrapping;
  return skyTex;
}
