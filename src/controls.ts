import type { ControlsState, Strategem } from './types';

export class Controls {
  private activeKeys = new Set<string>();
  private canvas: HTMLCanvasElement;
  
  // Mouse coordinates (normalized screen space -1 to 1)
  mouseX = 0;
  mouseY = 0;
  mouseLeftPressed = false;
  
  // Pointer lock state
  isLocked = false;
  
  // Strategem combo tracking
  strategemCombo = "";
  onStrategemComboChange: ((combo: string) => void) | null = null;
  onStrategemTriggered: ((stratId: string) => void) | null = null;
  onComboError: (() => void) | null = null;
  
  private strategemsList: Strategem[];

  constructor(canvas: HTMLCanvasElement, strategemsList: Strategem[]) {
    this.canvas = canvas;
    this.strategemsList = strategemsList;
    this.setupListeners();
  }
  
  private setupListeners() {
    // Keyboard listeners
    window.addEventListener('keydown', (e) => this.handleKeyDown(e));
    window.addEventListener('keyup', (e) => this.handleKeyUp(e));
    
    // Mouse movement
    window.addEventListener('mousemove', (e) => this.handleMouseMove(e));
    window.addEventListener('mousedown', (e) => this.handleMouseDown(e));
    window.addEventListener('mouseup', (e) => this.handleMouseUp(e));
    
    // Pointer lock events
    document.addEventListener('pointerlockchange', () => this.handlePointerLockChange());
    window.addEventListener('blur', () => this.resetKeys());
  }
  
  private handlePointerLockChange() {
    this.isLocked = document.pointerLockElement === this.canvas;
    this.resetKeys();
  }
  
  private resetKeys() {
    this.activeKeys.clear();
    this.mouseLeftPressed = false;
    this.strategemCombo = "";
    if (this.onStrategemComboChange) this.onStrategemComboChange("");
  }
  
  requestLock() {
    const isUpgradeOpen = !document.getElementById("menu-upgrade")?.classList.contains("hidden");
    const isBootOpen = !document.getElementById("menu-boot")?.classList.contains("hidden");
    const isDiedOpen = !document.getElementById("menu-died")?.classList.contains("hidden");
    const isVictoryOpen = !document.getElementById("menu-victory")?.classList.contains("hidden");
    const isPausedOpen = !document.getElementById("menu-paused")?.classList.contains("hidden");
    
    if (isUpgradeOpen || isBootOpen || isDiedOpen || isVictoryOpen || isPausedOpen) {
      return;
    }
    
    if (!this.isLocked) {
      this.canvas.requestPointerLock().catch(() => {});
    }
  }
  
  private handleKeyDown(e: KeyboardEvent) {
    // Let Esc / P handle pause without interfering
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      return;
    }
    
    // Prevent default scrolling for game keys
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
    }
    
    const key = e.code;
    
    // Check if we are typing a Strategem combo
    const isComboMenuOpen = this.activeKeys.has('KeyQ') || this.activeKeys.has('ControlLeft') || this.activeKeys.has('ControlRight');
    
    if (isComboMenuOpen) {
      let directionPressed = "";
      if (key === 'KeyW' || key === 'ArrowUp') directionPressed = "U";
      if (key === 'KeyS' || key === 'ArrowDown') directionPressed = "D";
      if (key === 'KeyA' || key === 'ArrowLeft') directionPressed = "L";
      if (key === 'KeyD' || key === 'ArrowRight') directionPressed = "R";
      
      if (directionPressed) {
        this.addComboDirection(directionPressed);
        return; // Intercept key so player doesn't move during combo input
      }
    }
    
    this.activeKeys.add(key);
  }
  
  private handleKeyUp(e: KeyboardEvent) {
    const key = e.code;
    this.activeKeys.delete(key);
    
    // Clear combo when menu is closed
    if (key === 'KeyQ' || key === 'ControlLeft' || key === 'ControlRight') {
      this.strategemCombo = "";
      if (this.onStrategemComboChange) this.onStrategemComboChange("");
    }
  }
  
  private addComboDirection(dir: string) {
    this.strategemCombo += dir;
    if (this.onStrategemComboChange) this.onStrategemComboChange(this.strategemCombo);
    
    // Check match
    const match = this.strategemsList.find(s => s.code === this.strategemCombo);
    if (match) {
      // Triggered!
      if (this.onStrategemTriggered) this.onStrategemTriggered(match.id);
      this.strategemCombo = "";
      if (this.onStrategemComboChange) this.onStrategemComboChange("");
      return;
    }
    
    // Check prefix compatibility
    const hasValidPrefix = this.strategemsList.some(s => s.code.startsWith(this.strategemCombo));
    if (!hasValidPrefix) {
      // Error: code is invalid!
      if (this.onComboError) this.onComboError();
      this.strategemCombo = "";
      // Debounce combo clear
      setTimeout(() => {
        if (this.onStrategemComboChange) this.onStrategemComboChange("");
      }, 200);
    }
  }
  
  private handleMouseMove(e: MouseEvent) {
    if (this.isLocked) {
      // Direct mouse delta accumulators
      this.mouseX = Math.min(1.0, Math.max(-1.0, this.mouseX + e.movementX * 0.005));
      this.mouseY = Math.min(1.0, Math.max(-1.0, this.mouseY + e.movementY * 0.005));
    } else {
      // Absolute mouse tracking relative to canvas center
      const rect = this.canvas.getBoundingClientRect();
      const clientX = e.clientX - rect.left;
      const clientY = e.clientY - rect.top;
      
      this.mouseX = (clientX / rect.width) * 2 - 1;
      this.mouseY = (clientY / rect.height) * 2 - 1;
    }
  }
  
  private handleMouseDown(e: MouseEvent) {
    if (e.button === 0) { // Left click
      this.mouseLeftPressed = true;
      this.requestLock();
    }
  }
  
  private handleMouseUp(e: MouseEvent) {
    if (e.button === 0) {
      this.mouseLeftPressed = false;
    }
  }
  
  getControlsState(playerX: number, playerZ: number, aspect: number): ControlsState {
    const isComboMenuOpen = this.activeKeys.has('KeyQ') || this.activeKeys.has('ControlLeft') || this.activeKeys.has('ControlRight');
    
    // Project mouse screen coords (-1 to 1) into world coordinate plane (y = 0)
    // For a fixed orthographic or perspective camera looking down at 45 degrees:
    // We can estimate the aim spot relative to the player
    const scaleFactor = 15.0; // scales mouse position to world units
    
    // Screen X corresponds to world X, screen Y corresponds to world Z (since top-down)
    const aimX = playerX + this.mouseX * scaleFactor * aspect;
    const aimZ = playerZ + this.mouseY * scaleFactor;
    
    return {
      forward: !isComboMenuOpen && (this.activeKeys.has('KeyW') || this.activeKeys.has('ArrowUp')),
      backward: !isComboMenuOpen && (this.activeKeys.has('KeyS') || this.activeKeys.has('ArrowDown')),
      left: !isComboMenuOpen && (this.activeKeys.has('KeyA') || this.activeKeys.has('ArrowLeft')),
      right: !isComboMenuOpen && (this.activeKeys.has('KeyD') || this.activeKeys.has('ArrowRight')),
      slide: this.activeKeys.has('ShiftLeft') || this.activeKeys.has('ShiftRight'),
      jump: this.activeKeys.has('Space'),
      shoot: this.mouseLeftPressed,
      aimX,
      aimZ,
      strategemMenu: isComboMenuOpen
    };
  }
}
