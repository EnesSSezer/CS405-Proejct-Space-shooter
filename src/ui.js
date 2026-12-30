// src/ui.js
// G7 + G8: Always-visible in-flight HUD and full-screen overlays for all game states.

export function createUI({ onStart, onResume, onRestart }) {
  const hudEl = document.getElementById('hud');
  const reticleEl = document.getElementById('reticle');
  const godBannerEl = document.getElementById('god-banner');
  const livesContainer = document.getElementById('hud-lives');
  const lifePips = Array.from(livesContainer.querySelectorAll('.life-pip'));
  const scoreEl = document.getElementById('hud-score');
  const distanceEl = document.getElementById('hud-distance');
  const speedEl = document.getElementById('hud-speed');
  const speedBarEl = document.getElementById('hud-speed-bar');
  const cameraEl = document.getElementById('hud-camera');

  const overlays = {
    START: document.getElementById('overlay-start'),
    PAUSED: document.getElementById('overlay-paused'),
    WIN: document.getElementById('overlay-win'),
    GAME_OVER: document.getElementById('overlay-gameover'),
  };

  const winScoreEl = document.getElementById('win-score');
  const winTimeEl = document.getElementById('win-time');
  const gameoverScoreEl = document.getElementById('gameover-score');
  const gameoverDistanceEl = document.getElementById('gameover-distance');

  // Wire buttons
  document.getElementById('btn-start').addEventListener('click', onStart);
  document.getElementById('btn-resume').addEventListener('click', onResume);
  document.getElementById('btn-win-restart').addEventListener('click', onRestart);
  document.getElementById('btn-gameover-restart').addEventListener('click', onRestart);

  function setState(state, summary = {}) {
    // Show HUD during active flight, pause, intro, and god mode
    const showHud = state === 'PLAYING' || state === 'PAUSED' || state === 'GOD' || state === 'INTRO';
    hudEl.classList.toggle('visible', showHud);
    reticleEl.classList.toggle('hidden', state !== 'PLAYING');
    godBannerEl.classList.toggle('visible', state === 'GOD');

    for (const [key, el] of Object.entries(overlays)) {
      el.classList.toggle('visible', key === state);
    }

    if (state === 'WIN') {
      winScoreEl.textContent = String(summary.score ?? 0);
      winTimeEl.textContent = `${(summary.elapsed ?? 0).toFixed(1)} s`;
    } else if (state === 'GAME_OVER') {
      gameoverScoreEl.textContent = String(summary.score ?? 0);
      gameoverDistanceEl.textContent = `${Math.round(summary.distanceToWin ?? 0)} m`;
    }
  }

  function updateHUD({ lives, score, distanceToWin, speed, speedNorm, cameraMode }) {
    for (let i = 0; i < lifePips.length; i++) {
      lifePips[i].classList.toggle('lost', i >= lives);
    }
    scoreEl.textContent = String(score);
    distanceEl.textContent = `${Math.max(0, Math.round(distanceToWin))} m`;
    speedEl.textContent = String(Math.round(speed));
    speedBarEl.style.width = `${Math.round(12 + speedNorm * 88)}%`;
    cameraEl.textContent = cameraMode;
  }

  return {
    setState,
    updateHUD,
  };
}
