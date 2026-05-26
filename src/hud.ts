import { Game } from './game';
import type { ControlsState } from './types';

export class HUD {
  private lastPhase = "";
  private upgradeOpen = false;
  
  constructor() {}
  
  bindButtons(_game: Game, onDeploy: () => void) {
    document.getElementById("btn-deploy")?.addEventListener("click", () => onDeploy());
    document.getElementById("btn-redeploy")?.addEventListener("click", () => onDeploy());
    document.getElementById("btn-restart")?.addEventListener("click", () => onDeploy());
  }
  
  update(game: Game, controls: ControlsState) {
    // 1. Update Timer
    const timerVal = document.getElementById("timer-val");
    if (timerVal) {
      const mins = Math.floor(game.timer / 60);
      const secs = Math.floor(game.timer % 60);
      timerVal.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    
    // 2. Update Reinforcement Tickets
    const ticketsVal = document.getElementById("tickets-val");
    if (ticketsVal) {
      ticketsVal.textContent = game.tickets.toString();
    }
    
    // 3. Update Level and Bars
    const lvlVal = document.getElementById("level-val");
    if (lvlVal) {
      lvlVal.textContent = `LVL ${game.level}`;
    }
    
    const hpFill = document.getElementById("hp-fill");
    if (hpFill && game.playerRef) {
      // Mirrored HP of currently active mech if piloting
      const activeHp = game.mechRef ? game.mechRef.hp : game.playerRef.hp;
      const maxHp = game.mechRef ? game.mechRef.maxHp : game.playerRef.maxHp;
      const percent = Math.max(0, Math.min(100, (activeHp / maxHp) * 100));
      hpFill.style.width = `${percent}%`;
    }
    
    const xpFill = document.getElementById("xp-fill");
    if (xpFill) {
      const percent = Math.max(0, Math.min(100, (game.experience / game.nextLevelXp) * 100));
      xpFill.style.width = `${percent}%`;
    }
    
    // 4. Update Weapon & Ammo
    const weaponName = document.getElementById("weapon-name");
    const ammoVal = document.getElementById("ammo-val");
    if (weaponName && ammoVal) {
      if (game.mechRef) {
        weaponName.textContent = "MECH DUAL GATLING";
        ammoVal.textContent = "∞ / ∞";
      } else {
        weaponName.textContent = game.doubleShoot ? "SPREAD RIFLE" : "AUTO-RIFLE";
        ammoVal.textContent = `${game.ammo} / ${game.maxAmmo}`;
      }
    }
    
    // 5. Update status text
    const statusVal = document.getElementById("status-val");
    if (statusVal) {
      if (game.mechRef) {
        statusVal.textContent = "PILOTING EXO-45";
        statusVal.className = "value text-neon-blue";
      } else if (game.playerRef && !game.playerRef.active) {
        statusVal.textContent = "REDEPLOYING...";
        statusVal.className = "value text-neon-red";
      } else if (game.timer >= 180) {
        statusVal.textContent = "EXTRACT READY";
        statusVal.className = "value text-neon-green";
      } else {
        statusVal.textContent = "COMBAT ACTIVE";
        statusVal.className = "value text-neon-yellow";
      }
    }
    
    // 6. Update Abilities indicator
    const abilitySlide = document.getElementById("ability-slide");
    const abilityJump = document.getElementById("ability-jump");
    if (abilitySlide && game.playerRef) {
      if (game.playerRef.stamina! < 15) {
        abilitySlide.classList.add("cooldown");
      } else {
        abilitySlide.classList.remove("cooldown");
      }
    }
    if (abilityJump && game.playerRef) {
      if (game.playerRef.y! > 0) {
        abilityJump.classList.add("cooldown");
      } else {
        abilityJump.classList.remove("cooldown");
      }
    }
    
    // 7. Update Warning Banner (e.g. drop pod, low health, orbital strike)
    const warningBanner = document.getElementById("warning-banner");
    if (warningBanner) {
      let warnText = "";
      if (game.mechRef && game.mechRef.hp < 100) {
        warnText = "WARNING: MECH INTEGRITY CRITICAL";
      } else if (game.playerRef && game.playerRef.hp < 30 && game.playerRef.active && !game.mechRef) {
        warnText = "WARNING: CRITICAL INJURY";
      } else if (game.entities.some(e => e.type === "beacon" && e.subtype !== "extraction")) {
        warnText = "WARNING: ORBITAL SHOCKWAVE INCOMING";
      }
      
      if (warnText) {
        warningBanner.textContent = warnText;
        warningBanner.classList.remove("hidden");
      } else {
        warningBanner.classList.add("hidden");
      }
    }
    
    // 8. Update Strategem UI
    this.updateStrategemUI(game, controls);
    
    // 9. Update UI Menus transitions
    this.updateMenus(game);
  }
  
  private updateStrategemUI(game: Game, controls: ControlsState) {
    const overlay = document.getElementById("strategem-overlay");
    if (!overlay) return;
    
    // Show/hide based on hold key (Q / Ctrl)
    if (controls.strategemMenu && game.phase === "playing" && !game.mechRef) {
      overlay.classList.remove("hidden");
    } else {
      overlay.classList.add("hidden");
      return;
    }
    
    // Active combo indicator
    const activeCombo = document.getElementById("strategem-active-combo");
    if (activeCombo) {
      activeCombo.innerHTML = "";
      for (const char of game.activeComboString) {
        const arrow = document.createElement("span");
        arrow.className = "arrow active";
        if (char === "U") arrow.textContent = "↑";
        if (char === "D") arrow.textContent = "↓";
        if (char === "L") arrow.textContent = "←";
        if (char === "R") arrow.textContent = "→";
        activeCombo.appendChild(arrow);
      }
      
      // If combo matches currently typed combo error
      if (game.activeComboString.endsWith("X")) {
        // Red flashing error
        activeCombo.innerHTML = `<span class="arrow error">✕ INVALID CODE</span>`;
      }
    }
    
    // Strategem List entries
    const sList = document.getElementById("strategem-list");
    if (sList && sList.children.length === 0) {
      // Lazy populate once
      sList.innerHTML = "";
      for (const s of game.strategemsList) {
        const item = document.createElement("div");
        item.className = "strategem-item ready";
        
        const nameSpan = document.createElement("span");
        nameSpan.className = "s-name";
        nameSpan.textContent = `${s.icon} ${s.name}`;
        
        const codeSpan = document.createElement("span");
        codeSpan.className = "s-combo";
        
        // Translate code (e.g. UDRL -> ↑↓→←)
        let visualCode = "";
        for (const char of s.code) {
          if (char === "U") visualCode += "↑";
          if (char === "D") visualCode += "↓";
          if (char === "L") visualCode += "←";
          if (char === "R") visualCode += "→";
        }
        codeSpan.textContent = visualCode;
        
        item.appendChild(nameSpan);
        item.appendChild(codeSpan);
        sList.appendChild(item);
      }
    }
  }
  
  private updateMenus(game: Game) {
    const phase = game.phase;
    const isUpgrade = game.upgradeOptions.length > 0;
    
    if (phase === this.lastPhase && isUpgrade === this.upgradeOpen) return;
    this.lastPhase = phase;
    this.upgradeOpen = isUpgrade;
    
    // Hide all menus by default
    document.getElementById("menu-boot")?.classList.add("hidden");
    document.getElementById("menu-upgrade")?.classList.add("hidden");
    document.getElementById("menu-died")?.classList.add("hidden");
    document.getElementById("menu-victory")?.classList.add("hidden");
    document.getElementById("menu-paused")?.classList.add("hidden");
    
    if (phase === "boot") {
      document.getElementById("menu-boot")?.classList.remove("hidden");
      if (document.pointerLockElement) { document.exitPointerLock(); }
    } else if (isUpgrade) {
      this.populateUpgradeCards(game);
      document.getElementById("menu-upgrade")?.classList.remove("hidden");
      if (document.pointerLockElement) { document.exitPointerLock(); }
    } else if (phase === "dying" || phase === "over") {
      const statsBox = document.getElementById("died-stats");
      if (statsBox) {
        const mins = Math.floor(game.timer / 60);
        const secs = Math.floor(game.timer % 60);
        statsBox.textContent = `Bugs Purged: ${game.bugsKilled} | Time Survived: ${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
      }
      
      const redeployBtn = document.getElementById("btn-redeploy") as HTMLButtonElement;
      if (redeployBtn) {
        if (game.tickets > 0) {
          redeployBtn.textContent = `REDEPLOY NEXT HELOPOD (${game.tickets} LEFT)`;
          redeployBtn.disabled = false;
        } else {
          redeployBtn.textContent = "NO REINFORCEMENTS LEFT (GAME OVER)";
          redeployBtn.disabled = true;
        }
      }
      document.getElementById("menu-died")?.classList.remove("hidden");
      if (document.pointerLockElement) { document.exitPointerLock(); }
    } else if (phase === "victory") {
      const statsBox = document.getElementById("victory-stats");
      if (statsBox) {
        const mins = Math.floor(game.timer / 60);
        const secs = Math.floor(game.timer % 60);
        statsBox.textContent = `Bugs Purged: ${game.bugsKilled} | Time Survived: ${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')} | Level Reached: ${game.level}`;
      }
      document.getElementById("menu-victory")?.classList.remove("hidden");
      if (document.pointerLockElement) { document.exitPointerLock(); }
    } else if (phase === "paused") {
      document.getElementById("menu-paused")?.classList.remove("hidden");
      if (document.pointerLockElement) { document.exitPointerLock(); }
    }
  }
  
  private populateUpgradeCards(game: Game) {
    const container = document.getElementById("upgrade-cards");
    if (!container) return;
    container.innerHTML = "";
    
    game.upgradeOptions.forEach((opt, idx) => {
      const card = document.createElement("button");
      card.className = "upgrade-card glass-panel";
      
      const icon = document.createElement("div");
      icon.className = "card-icon";
      icon.textContent = this.getUpgradeIcon(opt.id);
      
      const title = document.createElement("div");
      title.className = "card-title";
      title.textContent = `[${idx + 1}] ${opt.name}`;
      
      const desc = document.createElement("div");
      desc.className = "card-desc";
      desc.textContent = opt.description;
      
      card.appendChild(icon);
      card.appendChild(title);
      card.appendChild(desc);
      
      // Bind click
      card.addEventListener("click", () => {
        game.selectUpgrade(idx);
      });
      
      container.appendChild(card);
    });
  }
  
  private getUpgradeIcon(id: string): string {
    switch (id) {
      case "damage": return "💥";
      case "firerate": return "🔥";
      case "stamina": return "🏃‍♂️";
      case "double": return "⚔️";
      case "tickets": return "🚁";
      case "shield": return "🛡️";
      default: return "🔋";
    }
  }
}
