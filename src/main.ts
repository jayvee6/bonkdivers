import './index.css';
import { Game } from './game';
import { Controls } from './controls';
import { Renderer } from './renderer';
import { HUD } from './hud';
import { AudioSynth } from './audio';

async function bootstrap() {
  const canvas = document.getElementById("gpu-canvas") as HTMLCanvasElement;
  if (!canvas) return;

  const game = new Game();
  const controls = new Controls(canvas, game.strategemsList);
  const renderer = new Renderer();
  const hud = new HUD();
  const audio = new AudioSynth();

  (window as any).game = game;
  (window as any).renderer = renderer;

  // Screen shake intensity
  let screenShake = 0.0;

  // Initialize WebGPU
  const webGpuSuccess = await renderer.init(canvas);
  if (!webGpuSuccess) {
    // Show compatibility fallback warning
    document.getElementById("webgpu-fallback")?.classList.remove("hidden");
    return;
  }

  // Bind controls event notifications
  controls.onStrategemComboChange = (combo) => {
    game.activeComboString = combo;
  };

  controls.onStrategemTriggered = (stratId) => {
    game.triggerStrategem(stratId);
  };

  controls.onComboError = () => {
    // Flag combo error with an X indicator and error beep
    game.activeComboString += "X";
    audio.play("died");
  };

  // Bind UI deploy actions
  hud.bindButtons(game, () => {
    game.start();
    audio.play("beacon");
  });

  // Key event listener for pausing (ESC / P), deploying (Enter), or upgrade selection (1, 2, 3)
  window.addEventListener('keydown', (e) => {
    if (game.upgradeOptions.length > 0) {
      if (e.key === '1' || e.code === 'Digit1') {
        game.selectUpgrade(0);
        audio.play("beacon");
        return;
      } else if (e.key === '2' || e.code === 'Digit2') {
        game.selectUpgrade(1);
        audio.play("beacon");
        return;
      } else if (e.key === '3' || e.code === 'Digit3') {
        game.selectUpgrade(2);
        audio.play("beacon");
        return;
      }
    }

    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (game.phase === "playing") {
        game.phase = "paused";
      } else if (game.phase === "paused") {
        game.phase = "playing";
      }
    }
    
    if (e.key === 'Enter') {
      if (game.phase === "boot" || game.phase === "over" || game.phase === "victory" || (game.playerRef && !game.playerRef.active && game.tickets > 0)) {
        game.start();
        audio.play("beacon");
      }
    }
  });

  // ResizeObserver viewport sync - fixes the cold-load stale-size bug
  const resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const { width, height } = entry.contentRect;
      // Adjust canvas resolution backbuffer matching device pixels ratio
      const dpr = window.devicePixelRatio || 1;
      const w = Math.floor(width * dpr);
      const h = Math.floor(height * dpr);
      
      canvas.width = w;
      canvas.height = h;
      
      renderer.resize(w, h);
    }
  });
  resizeObserver.observe(canvas.parentElement || document.body);

  // Main game tick variables
  let lastTime = performance.now();

  function tick(now: number) {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;

    // Run game logic tick
    const aspect = canvas.width / canvas.height;
    const playerX = game.playerRef ? game.playerRef.x : 0;
    const playerZ = game.playerRef ? game.playerRef.z : 0;
    
    // Obtain inputs translated to game coordinates
    const controlsState = controls.getControlsState(playerX, playerZ, aspect);
    game.update(rawDt, controlsState);

    // Audio SFX Event Triggers
    if (game.lastStrategemTriggered) {
      audio.play(game.lastStrategemTriggered);
      
      // Trigger screenshake depending on effect type
      if (game.lastStrategemTriggered === "strike") {
        screenShake = 1.0;
      } else if (game.lastStrategemTriggered === "explosion") {
        screenShake = 0.5;
      } else if (game.lastStrategemTriggered === "died") {
        screenShake = 0.8;
      }
      
      game.lastStrategemTriggered = null; // consume event
    }

    // Decay screenshake
    if (screenShake > 0) {
      screenShake -= rawDt * 2.5;
      if (screenShake < 0) screenShake = 0;
    }

    // Render 3D Frame
    if (game.phase !== "boot") {
      renderer.render(game, screenShake);
    }

    // Sync HUD Elements
    hud.update(game, controlsState);

    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}

// Boot application
if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
