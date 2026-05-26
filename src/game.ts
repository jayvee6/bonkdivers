import type { Phase, Entity, Sprite, ControlsState, UpgradeOption, Strategem } from './types';

// ─── Terrain Height (mirrors WGSL get_terrain_height) ───────────────────────
// Must be kept in sync with the WGSL version in renderer.ts
function getCraterHeight(px: number, pz: number, cx: number, cz: number, r: number, depth: number): number {
  const dx = px - cx;
  const dz = pz - cz;
  const d = Math.sqrt(dx * dx + dz * dz);
  const x = d / r;
  if (x > 1.5) return 0;
  if (x < 1.0) {
    const bowl = -depth * (1.0 - x * x);
    const rim  = depth * 0.25 * Math.pow(x, 4.0);
    return bowl + rim;
  }
  const t = (x - 1.0) / 0.5;
  return depth * 0.25 * (1.0 - t) * (1.0 - t) * (2.0 * t + 1.0);
}

export function getTerrainHeight(px: number, pz: number): number {
  const s1 = 0.025, s2 = 0.065, s3 = 0.15;
  let h = Math.sin(px * s1) * Math.cos(pz * s1) * 4.5
        + Math.sin(px * s2 + 1.2) * Math.cos(pz * s2 - 0.8) * 1.8
        + Math.sin(px * s3 - pz * s3) * 0.5;
  h += getCraterHeight(px, pz,   0.0,   0.0, 18.0, 5.0);
  h += getCraterHeight(px, pz,  40.0,  30.0, 22.0, 6.0);
  h += getCraterHeight(px, pz, -50.0, -20.0, 25.0, 7.0);
  h += getCraterHeight(px, pz, -30.0,  60.0, 16.0, 4.5);
  h += getCraterHeight(px, pz,  60.0, -40.0, 20.0, 5.5);
  h += getCraterHeight(px, pz, -60.0, -60.0, 18.0, 5.0);
  h += getCraterHeight(px, pz,  20.0, -50.0, 15.0, 4.0);
  h += getCraterHeight(px, pz,  80.0,  80.0, 30.0, 9.0);
  return h;
}
// ────────────────────────────────────────────────────────────────────────────

export class Game {
  phase: Phase = "boot";
  entities: Entity[] = [];
  sprites: Sprite[] = [];
  
  // Game metrics
  timer = 0;                  // Game elapsed playing time in seconds
  bugsKilled = 0;
  level = 1;
  experience = 0;
  nextLevelXp = 100;
  ammo = 60;
  maxAmmo = 180;
  tickets = 5;                // Redeploy tickets (Helldivers reinforcements)
  
  // Upgrade state
  upgradeOptions: UpgradeOption[] = [];
  activeUpgrades: string[] = [];
  
  // Upgraded stats
  playerSpeed = 9.0;
  playerMaxHp = 100;
  weaponDamage = 15;
  fireRateScale = 1.0;        // 1.0 = normal, higher is faster
  doubleShoot = false;
  orbCooldownScale = 1.0;
  hasTeslaShield = false;
  
  // Time controllers
  timeScale = 1.0;
  hitStopTimer = 0;           // Frozen frame duration in seconds
  
  // Spawn variables
  lastBugSpawn = 0;
  bugSpawnInterval = 1.5;     // Seconds between spawn waves
  playerRef: Entity | null = null;
  mechRef: Entity | null = null; // Mech currently being piloted
  
  // Strategem combo state
  activeComboString = "";
  strategemsList: Strategem[] = [];
  lastStrategemTriggered: string | null = null;
  
  constructor() {
    this.initStrategems();
  }
  
  private initStrategems() {
    this.strategemsList = [
      {
        id: "orbital",
        name: "Orbital Precision Strike",
        code: "UDRL", // W S D A / Up Down Right Left
        deployTime: 1.5,
        icon: "☄️",
        action: (_game, x, z) => this.spawnOrbitalStrike(x, z)
      },
      {
        id: "sentry",
        name: "A/MG-11 Sentry Turret",
        code: "DDUU", // S S W W
        deployTime: 3.0,
        icon: "🤖",
        action: (_game, x, z) => this.spawnTurret(x, z, "sentry")
      },
      {
        id: "tesla",
        name: "E/TS-5 Tesla Tower",
        code: "RLRL", // D A D A
        deployTime: 3.0,
        icon: "⚡",
        action: (_game, x, z) => this.spawnTurret(x, z, "tesla")
      },
      {
        id: "supply",
        name: "Resupply Capsule",
        code: "DDD", // S S S
        deployTime: 4.0,
        icon: "📦",
        action: (_game, x, z) => this.spawnResupply(x, z)
      },
      {
        id: "mech",
        name: "EXO-45 Patriot Mech Suit",
        code: "ULDRU", // W A S D W
        deployTime: 5.0,
        icon: "🦾",
        action: (_game, x, z) => this.spawnMech(x, z)
      }
    ];
  }
  
  start() {
    this.entities = [];
    this.timer = 0;
    this.bugsKilled = 0;
    this.level = 1;
    this.experience = 0;
    this.nextLevelXp = 100;
    this.ammo = 60;
    this.maxAmmo = 180;
    this.tickets = 5;
    this.timeScale = 1.0;
    this.hitStopTimer = 0;
    this.activeUpgrades = [];
    
    // Stats reset
    this.playerSpeed = 9.0;
    this.playerMaxHp = 100;
    this.weaponDamage = 15;
    this.fireRateScale = 1.0;
    this.doubleShoot = false;
    this.orbCooldownScale = 1.0;
    this.hasTeslaShield = false;
    
    // Create Player Entity
    const player: Entity = {
      id: "player",
      type: "player",
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: 1.0,
      hp: this.playerMaxHp,
      maxHp: this.playerMaxHp,
      color: [0, 0.94, 1.0], // Neon Blue
      emission: [0, 0.47, 0.5],
      active: true,
      shootCooldown: 0,
      stamina: 100,
      rotation: 0,
      experience: 0
    };
    
    this.entities.push(player);
    this.playerRef = player;
    this.mechRef = null;
    this.phase = "playing";
    this.lastBugSpawn = 0;
    this.bugSpawnInterval = 1.5;
    
    // Spawn surrounding decorations/particles or initial bugs
    for (let i = 0; i < 5; i++) {
      this.spawnBugAtDistance(25);
    }
  }
  
  update(rawDt: number, controls: ControlsState) {
    // Clamp delta to avoid huge physics updates (e.g. on focus pause)
    const dtMax = 0.06;
    let delta = Math.min(rawDt, dtMax);
    
    if (this.phase !== "playing") {
      // Still update particles or menus
      this.updateOnlyAnimations(delta);
      return;
    }
    
    // Handle Hit-Stop effect (visual juice)
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= delta;
      this.updateOnlyAnimations(delta);
      return;
    }
    
    const scaledDt = delta * this.timeScale;
    this.timer += scaledDt;
    
    // 1. Spawning bugs over time
    this.updateSpawning(scaledDt);
    
    // 2. Physics & Logic update for all entities
    this.updateEntities(scaledDt, controls);
    
    // 3. Collision Detection & Resolution
    this.handleCollisions(scaledDt);
    
    // 4. Clean inactive entities & compile render list
    this.cleanupAndBuildSprites();
  }
  
  private updateOnlyAnimations(delta: number) {
    // Keep animations, beacon counters, and particles moving during pause/hit-stop
    for (const e of this.entities) {
      if (e.type === "particle" || e.type === "explosion") {
        e.x += e.vx * delta;
        e.y += e.vy * delta;
        e.z += e.vz * delta;
        if (e.timer !== undefined) {
          e.timer -= delta;
          if (e.timer <= 0) e.active = false;
        }
      }
    }
    this.cleanupAndBuildSprites();
  }
  
  private updateSpawning(dt: number) {
    this.lastBugSpawn += dt;
    // Gradually ramp up difficulty: spawn interval drops over time
    this.bugSpawnInterval = Math.max(0.4, 1.8 - (this.timer / 120));
    
    if (this.lastBugSpawn >= this.bugSpawnInterval) {
      this.lastBugSpawn = 0;
      // Spawn batch based on time elapsed
      const spawnCount = Math.min(8, 1 + Math.floor(this.timer / 30));
      for (let i = 0; i < spawnCount; i++) {
        this.spawnBugAtDistance(25 + Math.random() * 10);
      }
    }
    
    // Spawn extraction pod if survived 3 mins
    if (this.timer >= 180 && !this.entities.some(e => e.subtype === "extraction")) {
      this.spawnExtractionPod();
    }
  }
  
  private spawnBugAtDistance(dist: number) {
    const angle = Math.random() * Math.PI * 2;
    const px = this.playerRef ? this.playerRef.x : 0;
    const pz = this.playerRef ? this.playerRef.z : 0;
    const bx = px + Math.cos(angle) * dist;
    const bz = pz + Math.sin(angle) * dist;
    
    // Decide bug type: 75% melee, 25% spitter (ranged)
    const isSpitter = Math.random() < 0.25;
    
    const bug: Entity = {
      id: "bug_" + Math.random().toString(36).substr(2, 9),
      type: "bug",
      x: bx,
      y: 0,   // terrain-relative: 0 = on ground
      z: bz,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: isSpitter ? 0.9 : 0.8,
      hp: isSpitter ? 25 : 35,
      maxHp: isSpitter ? 25 : 35,
      color: isSpitter ? [1.0, 0.5, 0] : [0.7, 0.1, 0.8], // Spitter: Neon Orange, Melee: Purple
      emission: isSpitter ? [0.5, 0.2, 0] : [0.35, 0.05, 0.4],
      active: true,
      subtype: isSpitter ? "spitter" : "melee",
      rotation: Math.random() * Math.PI * 2,
      shootCooldown: Math.random() * 2.0,
      animFrame: Math.random() * 10
    };
    
    this.entities.push(bug);
  }
  
  private spawnExtractionPod() {
    const pod: Entity = {
      id: "extraction_pod",
      type: "beacon",
      x: 0,
      y: 0,  // terrain-relative: 0 = on ground
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: 2.0,
      hp: 1,
      maxHp: 1,
      color: [0, 1.0, 0], // Green
      emission: [0, 0.5, 0],
      active: true,
      subtype: "extraction",
      timer: 0 // instantly active
    };
    this.entities.push(pod);
  }
  
  private updateEntities(dt: number, controls: ControlsState) {
    const player = this.playerRef;
    
    // Check if player is dead and respawning
    if (player && !player.active && this.tickets > 0) {
      if (player.timer !== undefined) {
        player.timer -= dt;
        if (player.timer <= 0) {
          this.redeployPlayer();
        }
      }
    }
    
    for (const e of this.entities) {
      if (!e.active) continue;
      
      switch (e.type) {
        case "player":
          this.updatePlayerLogic(e, dt, controls);
          break;
          
        case "bug":
          this.updateBugLogic(e, dt);
          break;
          
        case "projectile":
          e.x += e.vx * dt;
          e.y += e.vy * dt;
          e.z += e.vz * dt;
          if (e.timer !== undefined) {
            e.timer -= dt;
            if (e.timer <= 0) e.active = false;
          }
          break;
          
        case "beacon":
          // Strategem arrival countdown
          if (e.timer !== undefined && e.subtype !== "extraction") {
            e.timer -= dt;
            if (e.timer <= 0) {
              // Pod arrives! Call actions
              const targetStr = this.strategemsList.find(s => s.id === e.subtype);
              if (targetStr) {
                targetStr.action(this, e.x, e.z);
                this.spawnSupportPodLanding(e.x, e.z);
              }
              e.active = false;
            }
          }
          break;
          
        case "turret":
          this.updateTurretLogic(e, dt);
          break;
          
        case "mech":
          this.updateMechLogic(e, dt);
          break;
          
        case "particle":
        case "explosion":
          e.x += e.vx * dt;
          e.y += e.vy * dt;
          e.z += e.vz * dt;
          if (e.timer !== undefined) {
            e.timer -= dt;
            if (e.timer <= 0) e.active = false;
          }
          break;
      }
    }
  }
  
  private updatePlayerLogic(p: Entity, dt: number, controls: ControlsState) {
    // If player is piloting a mech, hide player logic (player is inside mech)
    if (this.mechRef) {
      this.updateMechMovement(this.mechRef, dt, controls);
      p.x = this.mechRef.x;
      p.y = this.mechRef.y;
      p.z = this.mechRef.z;
      p.vx = 0;
      p.vz = 0;
      p.hp = this.mechRef.hp; // mirror HP for HUD
      return;
    }
    
    // Jump mechanics (Vertical Y axis — 0 = on terrain surface, renderer adds terrain height)
    const onGround = p.y <= 0.01;
    if (controls.jump && onGround) {
      p.vy = 12.0; // Jump impulse
    }
    if (!onGround || p.vy > 0) {
      p.vy -= 16.0 * dt; // Gravity (reduced for floaty moon jumps)
      p.y += p.vy * dt;
      if (p.y <= 0) {
        p.y = 0;
        p.vy = 0;
      }
    } else {
      p.y = 0;
    }
    
    // Sliding/Dashing
    let speed = this.playerSpeed;
    
    if (controls.slide && p.stamina! > 10 && (controls.forward || controls.backward || controls.left || controls.right)) {
      speed *= 1.6; // Slide speed boost
      p.stamina! = Math.max(0, p.stamina! - 40 * dt); // drain stamina
    } else {
      // Regenerate stamina
      p.stamina! = Math.min(100, p.stamina! + 20 * dt);
    }
    
    // Move on X/Z planar axes
    let dx = 0;
    let dz = 0;
    if (controls.forward) dz -= 1;
    if (controls.backward) dz += 1;
    if (controls.left) dx -= 1;
    if (controls.right) dx += 1;
    
    // Normalize movement vector
    if (dx !== 0 || dz !== 0) {
      const len = Math.sqrt(dx * dx + dz * dz);
      p.vx = (dx / len) * speed;
      p.vz = (dz / len) * speed;
      
      // Animate frame walk
      p.animFrame = (p.animFrame! + dt * 10) % 100;
    } else {
      p.vx = 0;
      p.vz = 0;
      p.animFrame = 0;
    }
    
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    
    // Heading rotation based on mouse aiming
    const aimDx = controls.aimX - p.x;
    const aimDz = controls.aimZ - p.z;
    p.rotation = Math.atan2(aimDx, aimDz);
    
    // Weapon fire
    if (p.shootCooldown !== undefined && p.shootCooldown > 0) {
      p.shootCooldown -= dt;
    }
    
    // Auto-fire at closest bug if ammo > 0 and cooldown <= 0
    if (this.ammo > 0 && p.shootCooldown! <= 0) {
      // Find closest bug
      let closestBug: Entity | null = null;
      let minDist = 18.0; // weapon auto range
      for (const e of this.entities) {
        if (e.type === "bug" && e.active) {
          const dist = Math.sqrt((e.x - p.x) ** 2 + (e.z - p.z) ** 2);
          if (dist < minDist) {
            minDist = dist;
            closestBug = e;
          }
        }
      }
      
      if (closestBug) {
        this.fireWeapon(p, closestBug.x, closestBug.z);
      }
    }
  }
  
  private fireWeapon(shooter: Entity, tx: number, tz: number) {
    const p = this.playerRef!;
    p.shootCooldown = 0.22 / this.fireRateScale; // recoil duration
    this.ammo = Math.max(0, this.ammo - 1);
    this.lastStrategemTriggered = "shoot"; // Trigger sound queue in main.ts
    
    // Spawn projectile
    const dx = tx - shooter.x;
    const dz = tz - shooter.z;
    const len = Math.sqrt(dx * dx + dz * dz);
    
    const vx = (dx / len) * 28.0;
    const vz = (dz / len) * 28.0;
    
    this.entities.push({
      id: "bullet_" + Math.random().toString(36).substr(2, 9),
      type: "projectile",
      x: shooter.x,
      y: shooter.y + 0.6, // Fire from waist/weapon height
      z: shooter.z,
      vx,
      vy: 0,
      vz,
      radius: 0.25,
      hp: 1,
      maxHp: 1,
      color: [1.0, 0.9, 0], // Yellow tracer
      emission: [0.8, 0.6, 0],
      active: true,
      timer: 1.5 // lifetime
    });
    
    if (this.doubleShoot) {
      // Double shot: slightly angled bullet
      const angle = Math.atan2(vx, vz) + 0.15;
      this.entities.push({
        id: "bullet_" + Math.random().toString(36).substr(2, 9),
        type: "projectile",
        x: shooter.x,
        y: shooter.y + 0.6,
        z: shooter.z,
        vx: Math.sin(angle) * 28.0,
        vy: 0,
        vz: Math.cos(angle) * 28.0,
        radius: 0.25,
        hp: 1,
        maxHp: 1,
        color: [1.0, 0.9, 0],
        emission: [0.8, 0.6, 0],
        active: true,
        timer: 1.5
      });
    }
  }
  
  private updateBugLogic(b: Entity, dt: number) {
    const p = this.playerRef;
    if (!p) return;
    
    const targetX = p.x;
    const targetZ = p.z;
    
    const dx = targetX - b.x;
    const dz = targetZ - b.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    
    // Face player
    b.rotation = Math.atan2(dx, dz);
    b.animFrame = (b.animFrame! + dt * 8) % 100;
    
    const bugSpeed = b.subtype === "spitter" ? 4.5 : 6.0;
    
    if (b.subtype === "spitter" && dist < 12.0) {
      // Ranged bug: back away or hold position, then shoot acid spits
      b.vx = 0;
      b.vz = 0;
      
      if (b.shootCooldown !== undefined) {
        b.shootCooldown -= dt;
        if (b.shootCooldown <= 0) {
          b.shootCooldown = 2.0 + Math.random() * 1.5;
          this.fireAcidSpit(b, targetX, targetZ);
        }
      }
    } else {
      // Melee bug: rush towards player
      if (dist > 0.1) {
        b.vx = (dx / dist) * bugSpeed;
        b.vz = (dz / dist) * bugSpeed;
      }
    }
    
    b.x += b.vx * dt;
    b.z += b.vz * dt;
    // Bugs are always on the terrain surface (relative y=0)
    b.y = 0;
  }
  
  private fireAcidSpit(b: Entity, tx: number, tz: number) {
    const dx = tx - b.x;
    const dz = tz - b.z;
    const len = Math.sqrt(dx * dx + dz * dz);
    const vx = (dx / len) * 15.0;
    const vz = (dz / len) * 15.0;
    
    this.entities.push({
      id: "acid_" + Math.random().toString(36).substr(2, 9),
      type: "projectile",
      x: b.x,
      y: 0.5,
      z: b.z,
      vx,
      vy: 0,
      vz,
      radius: 0.35,
      hp: 1,
      maxHp: 1,
      color: [0.2, 0.9, 0.1], // Acid Green
      emission: [0.1, 0.45, 0.05],
      active: true,
      subtype: "acid",
      timer: 2.0
    });
  }
  
  private updateTurretLogic(t: Entity, dt: number) {
    // Find closest bug
    let closestBug: Entity | null = null;
    let minDist = 18.0;
    for (const e of this.entities) {
      if (e.type === "bug" && e.active) {
        const dist = Math.sqrt((e.x - t.x) ** 2 + (e.z - t.z) ** 2);
        if (dist < minDist) {
          minDist = dist;
          closestBug = e;
        }
      }
    }
    
    if (closestBug) {
      // Rotate towards target
      const dx = closestBug.x - t.x;
      const dz = closestBug.z - t.z;
      t.rotation = Math.atan2(dx, dz);
      
      if (t.shootCooldown !== undefined) {
        t.shootCooldown -= dt;
        if (t.shootCooldown <= 0) {
          if (t.subtype === "sentry") {
            t.shootCooldown = 0.15; // fast fire
            this.fireTurretBullet(t, closestBug.x, closestBug.z);
          } else if (t.subtype === "tesla") {
            t.shootCooldown = 1.6; // slow electric pulse
            this.triggerTeslaArc(t);
          }
        }
      }
    }
  }
  
  private fireTurretBullet(t: Entity, tx: number, tz: number) {
    const dx = tx - t.x;
    const dz = tz - t.z;
    const len = Math.sqrt(dx * dx + dz * dz);
    const vx = (dx / len) * 26.0;
    const vz = (dz / len) * 26.0;
    
    this.lastStrategemTriggered = "shoot"; // plays sound
    
    this.entities.push({
      id: "bullet_" + Math.random().toString(36).substr(2, 9),
      type: "projectile",
      x: t.x,
      y: 0.8,
      z: t.z,
      vx,
      vy: 0,
      vz,
      radius: 0.25,
      hp: 1,
      maxHp: 1,
      color: [1.0, 0.9, 0],
      emission: [0.8, 0.6, 0],
      active: true,
      timer: 1.5
    });
  }
  
  private triggerTeslaArc(t: Entity) {
    // Tesla coil zaps closest 3 targets
    this.lastStrategemTriggered = "zap"; // plays sound
    
    let targets: Entity[] = [];
    const maxZapRange = 10.0;
    for (const e of this.entities) {
      if (e.type === "bug" && e.active) {
        const dist = Math.sqrt((e.x - t.x) ** 2 + (e.z - t.z) ** 2);
        if (dist <= maxZapRange) {
          targets.push(e);
        }
      }
    }
    
    // Sort by distance and keep closest 3
    targets.sort((a, b) => {
      const distA = (a.x - t.x) ** 2 + (a.z - t.z) ** 2;
      const distB = (b.x - t.x) ** 2 + (b.z - t.z) ** 2;
      return distA - distB;
    });
    targets = targets.slice(0, 3);
    
    for (const target of targets) {
      target.hp -= 20; // high lightning damage
      if (target.hp <= 0) {
        target.active = false;
        this.onBugKilled(target);
      }
      
      // Spawn lightning tracer particles
      this.spawnLightningTracer(t.x, 1.2, t.z, target.x, 0.4, target.z);
    }
  }
  
  private spawnLightningTracer(sx: number, sy: number, sz: number, tx: number, ty: number, tz: number) {
    // Generate segment nodes for lightning
    const segments = 4;
    let prevX = sx;
    let prevY = sy;
    let prevZ = sz;
    
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      let nextX = sx + (tx - sx) * t;
      let nextY = sy + (ty - sy) * t;
      let nextZ = sz + (tz - sz) * t;
      
      if (i < segments) {
        // Add random jagged offsets
        nextX += (Math.random() - 0.5) * 0.8;
        nextY += (Math.random() - 0.5) * 0.8;
        nextZ += (Math.random() - 0.5) * 0.8;
      }
      
      this.entities.push({
        id: "lightning_" + Math.random().toString(36).substr(2, 9),
        type: "particle",
        x: (prevX + nextX) * 0.5,
        y: (prevY + nextY) * 0.5,
        z: (prevZ + nextZ) * 0.5,
        vx: 0,
        vy: 0,
        vz: 0,
        radius: 0.15,
        hp: 1,
        maxHp: 1,
        color: [0, 0.94, 1.0], // Blue-white lightning
        emission: [0.8, 0.95, 1.0],
        active: true,
        timer: 0.15, // ephemeral
        scale: [Math.abs(nextX - prevX) + 0.1, 0.2, Math.abs(nextZ - prevZ) + 0.1]
      });
      
      prevX = nextX;
      prevY = nextY;
      prevZ = nextZ;
    }
  }
  
  private updateMechLogic(m: Entity, _dt: number) {
    // Pilot entry check: player walks close to unmanned mech
    if (!this.mechRef && this.playerRef && this.playerRef.active) {
      const dist = Math.sqrt((this.playerRef.x - m.x) ** 2 + (this.playerRef.z - m.z) ** 2);
      if (dist < 1.8 && this.playerRef.y <= 0.15) {
        // Enter Mech!
        this.mechRef = m;
        m.color = [0, 1.0, 0.8]; // Active color shift
        m.emission = [0, 0.5, 0.4];
      }
    }
  }
  
  private updateMechMovement(m: Entity, dt: number, controls: ControlsState) {
    // Mech moves slower than player
    const mechSpeed = 5.0;
    let dx = 0;
    let dz = 0;
    if (controls.forward) dz -= 1;
    if (controls.backward) dz += 1;
    if (controls.left) dx -= 1;
    if (controls.right) dx += 1;
    
    if (dx !== 0 || dz !== 0) {
      const len = Math.sqrt(dx * dx + dz * dz);
      m.vx = (dx / len) * mechSpeed;
      m.vz = (dz / len) * mechSpeed;
      m.animFrame = (m.animFrame! + dt * 5) % 100;
    } else {
      m.vx = 0;
      m.vz = 0;
    }
    
    m.x += m.vx * dt;
    m.z += m.vz * dt;
    // Mech stays on terrain surface (relative y=0)
    m.y = 0;
    
    // Face aim direction
    const aimDx = controls.aimX - m.x;
    const aimDz = controls.aimZ - m.z;
    m.rotation = Math.atan2(aimDx, aimDz);
    
    // Rapid Mech Dual Miniguns
    if (m.shootCooldown !== undefined && m.shootCooldown > 0) {
      m.shootCooldown -= dt;
    }
    
    if (m.shootCooldown! <= 0) {
      m.shootCooldown = 0.07; // ultra-fast
      // Alternate left/right arm barrels
      const side = Math.random() < 0.5 ? -1.0 : 1.0;
      const perpAngle = m.rotation! + Math.PI / 2;
      const bx = m.x + Math.sin(perpAngle) * (1.1 * side);
      const bz = m.z + Math.cos(perpAngle) * (1.1 * side);
      
      // Fire in the mech's aim direction (not barrel-to-target, which diverges per barrel)
      this.fireMechBullet(bx, bz, m.rotation!);
    }
  }
  
  private fireMechBullet(sx: number, sz: number, aimAngle: number) {
    // Small per-bullet spread for natural-feeling suppression fire
    const spread = 0.06 * (Math.random() - 0.5);
    const angle = aimAngle + spread;
    const vx = Math.sin(angle) * 32.0;
    const vz = Math.cos(angle) * 32.0;
    
    this.lastStrategemTriggered = "shoot";
    
    this.entities.push({
      id: "bullet_" + Math.random().toString(36).substr(2, 9),
      type: "projectile",
      x: sx,
      y: 1.2,
      z: sz,
      vx,
      vy: 0,
      vz,
      radius: 0.28,
      hp: 1,
      maxHp: 1,
      color: [1.0, 0.8, 0.1], // Hot yellow-orange
      emission: [0.9, 0.55, 0.05],
      active: true,
      timer: 1.5
    });
  }
  
  private handleCollisions(dt: number) {
    
    // Single loop entity interactions
    for (let i = 0; i < this.entities.length; i++) {
      const e1 = this.entities[i];
      if (!e1.active) continue;
      
      // Update custom piloted mech movement here
      if (e1.type === "mech" && this.mechRef === e1) {
        // Read controls directly
        // Note: controls are passed to updateEntities -> updatePlayerLogic, but we hijack mech movement
      }
      
      for (let j = i + 1; j < this.entities.length; j++) {
        const e2 = this.entities[j];
        if (!e2.active) continue;
        
        const dx = e2.x - e1.x;
        const dz = e2.z - e1.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        const minDist = e1.radius + e2.radius;
        
        if (dist < minDist) {
          // Collision occurred!
          this.resolveCollision(e1, e2, dx, dz, dist, minDist, dt);
        }
      }
    }
  }
  
  private getEntityRank(type: string): number {
    switch (type) {
      case "player": return 0;
      case "mech": return 1;
      case "projectile": return 2;
      case "pickup": return 3;
      case "beacon": return 4;
      case "bug": return 5;
      default: return 6;
    }
  }

  private resolveCollision(e1: Entity, e2: Entity, dx: number, dz: number, dist: number, minDist: number, dt: number) {
    let first = e1;
    let second = e2;
    let sign = 1.0;
    if (this.getEntityRank(e1.type) > this.getEntityRank(e2.type)) {
      first = e2;
      second = e1;
      sign = -1.0;
    }

    const overlap = minDist - dist;
    const nx = (dist > 0.001 ? dx / dist : 1.0) * sign;
    const nz = (dist > 0.001 ? dz / dist : 0) * sign;
    
    // Bug-Bug collision (Push apart)
    if (first.type === "bug" && second.type === "bug") {
      first.x -= nx * overlap * 0.5;
      first.z -= nz * overlap * 0.5;
      second.x += nx * overlap * 0.5;
      second.z += nz * overlap * 0.5;
    }
    
    // Player-Bug collision (Damage player, push away bug)
    if ((first.type === "player" || first.type === "mech") && second.type === "bug") {
      const hitTarget = this.mechRef ? this.mechRef : first;
      
      // Player only takes damage on ground (Y = 0)
      if (first.type === "player" && first.y! > 0.4) {
        // Jumps over bug!
      } else {
        hitTarget.hp -= 15 * dt * (this.hasTeslaShield ? 0.5 : 1.0); // Shield dampens damage
        if (hitTarget.hp <= 0) {
          this.killPlayer();
        }
        
        // Push bug away
        second.x += nx * overlap;
        second.z += nz * overlap;
      }
    }
    
    // Bullet-Bug collision (Deal damage, deactivate bullet)
    if (first.type === "projectile" && second.type === "bug" && first.subtype !== "acid") {
      first.active = false;
      second.hp -= this.weaponDamage;
      
      // Trigger particles
      this.spawnImpactParticles(first.x, first.z, [0.8, 0.1, 1.0]);
      
      if (second.hp <= 0) {
        second.active = false;
        this.onBugKilled(second);
      }
    }
    
    // Bullet-Player collision (Acid spit deals damage to player/mech)
    if (first.type === "player" && second.type === "projectile" && second.subtype === "acid") {
      const hitTarget = this.mechRef ? this.mechRef : first;
      
      if (first.type === "player" && first.y! > 0.5) {
        // Dodge acid spit by jumping!
      } else {
        second.active = false;
        hitTarget.hp -= 10;
        if (hitTarget.hp <= 0) {
          this.killPlayer();
        }
      }
    }
    
    // Player-Pickup collision
    if (first.type === "player" && second.type === "pickup" && !this.mechRef) {
      second.active = false;
      if (second.subtype === "xp") {
        this.collectXp(12);
      } else if (second.subtype === "ammo") {
        this.ammo = Math.min(this.maxAmmo, this.ammo + 60);
        this.lastStrategemTriggered = "reload"; // trigger sound
      } else if (second.subtype === "health") {
        first.hp = Math.min(first.maxHp, first.hp + 40);
        this.lastStrategemTriggered = "reload";
      }
    }
    
    // Mech-Pickup collision (Pilot collects it)
    if (first.type === "mech" && this.mechRef === first && second.type === "pickup") {
      second.active = false;
      if (second.subtype === "xp") {
        this.collectXp(12);
      } else if (second.subtype === "ammo") {
        this.ammo = Math.min(this.maxAmmo, this.ammo + 60);
        this.lastStrategemTriggered = "reload";
      } else if (second.subtype === "health") {
        first.hp = Math.min(first.maxHp, first.hp + 50); // heals mech!
        this.lastStrategemTriggered = "reload";
      }
    }
    
    // Player-Extraction Pod collision (Trigger Victory!)
    if (first.type === "player" && second.type === "beacon" && second.subtype === "extraction") {
      this.phase = "victory";
      this.lastStrategemTriggered = "victory"; // plays sound
    }
    if (first.type === "mech" && this.mechRef === first && second.type === "beacon" && second.subtype === "extraction") {
      this.phase = "victory";
      this.lastStrategemTriggered = "victory";
    }
  }
  
  private killPlayer() {
    const p = this.playerRef!;
    p.active = false;
    this.mechRef = null; // eject pilot/destroy mech
    
    this.tickets--;
    this.lastStrategemTriggered = "died"; // plays sound
    
    this.spawnExplosion(p.x, p.z, 2.0); // bloody splat explosion
    
    if (this.tickets > 0) {
      this.phase = "playing"; // Keep playing, but show redeploy countdown
      p.timer = 3.0; // 3 seconds redeploy time
    } else {
      this.phase = "over";
    }
  }
  
  private redeployPlayer() {
    const p = this.playerRef!;
    p.x = 0;
    p.z = 0;
    p.y = 18.0; // deploy from drop-pod 18 units above terrain (terrain-relative)
    p.vy = -22.0;
    p.hp = this.playerMaxHp;
    p.active = true;
    
    // Push back into entities list if filtered out on death
    if (!this.entities.includes(p)) {
      this.entities.push(p);
    }
    
    // Spawn drop pod landing beacon or effect
    this.spawnSupportPodLanding(0, 0);
  }
  
  private onBugKilled(bug: Entity) {
    this.bugsKilled++;
    
    // Spawn XP pickup (80% chance) or ammo (10% chance) or health (10% chance)
    const roll = Math.random();
    let subtype = "xp";
    let color: [number, number, number] = [0, 0.9, 1.0]; // XP Blue
    let emission: [number, number, number] = [0, 0.45, 0.5];
    
    if (roll > 0.8) {
      subtype = "ammo";
      color = [1.0, 0.8, 0]; // Ammo Yellow
      emission = [0.5, 0.4, 0];
    } else if (roll > 0.7) {
      subtype = "health";
      color = [1.0, 0.1, 0.3]; // Health Red
      emission = [0.5, 0.05, 0.15];
    }
    
    this.entities.push({
      id: "pickup_" + Math.random().toString(36).substr(2, 9),
      type: "pickup",
      x: bug.x,
      y: 0,
      z: bug.z,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: 0.6,
      hp: 1,
      maxHp: 1,
      color,
      emission,
      active: true,
      subtype
    });
    
    // Trigger visual hit-stop for elite bugs (orange splitters)
    if (bug.subtype === "spitter") {
      this.hitStopTimer = 0.07; // 70ms freeze
    }
  }
  
  private collectXp(amount: number) {
    this.experience += amount;
    if (this.experience >= this.nextLevelXp) {
      this.levelUp();
    }
  }
  
  private levelUp() {
    this.level++;
    this.experience = 0;
    this.nextLevelXp = Math.floor(this.nextLevelXp * 1.35);
    
    this.lastStrategemTriggered = "levelup"; // sound
    
    // Generate 3 upgrade options randomly
    const optionsPool: UpgradeOption[] = [
      {
        id: "damage",
        name: "High-Caliber Ammo",
        description: "+25% Weapon Damage",
        apply: (g) => { g.weaponDamage += 5; }
      },
      {
        id: "firerate",
        name: "Rapid Fire Receiver",
        description: "+30% Fire Rate",
        apply: (g) => { g.fireRateScale += 0.3; }
      },
      {
        id: "stamina",
        name: "Stamina Injector",
        description: "+20% Base Movement Speed",
        apply: (g) => { g.playerSpeed += 1.8; }
      },
      {
        id: "double",
        name: "Spread Barrel Attachment",
        description: "Fires double shots at slight angle",
        apply: (g) => { g.doubleShoot = true; }
      },
      {
        id: "tickets",
        name: "Emergency Reinforcements",
        description: "+2 Redeploy Tickets",
        apply: (g) => { g.tickets += 2; }
      },
      {
        id: "shield",
        name: "Tesla Static Shield",
        description: "Absorbs 50% damage from alien bugs",
        apply: (g) => { g.hasTeslaShield = true; }
      }
    ];
    
    // Shuffle and pick 3
    const shuffled = [...optionsPool].sort(() => 0.5 - Math.random());
    this.upgradeOptions = shuffled.slice(0, 3);
    
    // Pause state for upgrade screen
    // Note: main loop checks upgradeOptions.length > 0 to render menu
  }
  
  selectUpgrade(index: number) {
    if (index >= 0 && index < this.upgradeOptions.length) {
      const selected = this.upgradeOptions[index];
      selected.apply(this);
      this.activeUpgrades.push(selected.name);
      this.upgradeOptions = []; // clear options, resumes game
    }
  }
  
  triggerStrategem(id: string) {
    const player = this.playerRef;
    if (!player || !player.active || this.mechRef) return;
    
    const strat = this.strategemsList.find(s => s.id === id);
    if (!strat) return;
    
    this.lastStrategemTriggered = "beacon"; // plays sound
    
    // Spawn beacon at player coordinates (aim location)
    this.entities.push({
      id: "beacon_" + Math.random().toString(36).substr(2, 9),
      type: "beacon",
      x: player.x,
      y: 0,
      z: player.z,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: 0.5,
      hp: 1,
      maxHp: 1,
      color: [1.0, 0, 0], // Red beacon
      emission: [1.0, 0, 0],
      active: true,
      subtype: strat.id,
      timer: strat.deployTime * this.orbCooldownScale
    });
  }
  
  private spawnOrbitalStrike(x: number, z: number) {
    this.lastStrategemTriggered = "strike"; // trigger sound
    
    // Spawn multiple explosion circles centered around (x, z)
    const strikes = 5;
    for (let i = 0; i < strikes; i++) {
      const r = Math.random() * 4.0;
      const angle = Math.random() * Math.PI * 2;
      const sx = x + Math.cos(angle) * r;
      const sz = z + Math.sin(angle) * r;
      
      // Delay explosions slightly
      this.entities.push({
        id: "orbital_strike_" + Math.random().toString(36).substr(2, 9),
        type: "explosion",
        x: sx,
        y: 0,
        z: sz,
        vx: 0,
        vy: 0,
        vz: 0,
        radius: 3.5, // large blast
        hp: 1,
        maxHp: 1,
        color: [1.0, 0.2, 0], // Fire orange
        emission: [1.0, 0.1, 0],
        active: true,
        timer: 0.2 + i * 0.15 // delayed blast
      });
    }
  }
  
  private spawnTurret(x: number, z: number, subtype: "sentry" | "tesla") {
    this.entities.push({
      id: "turret_" + Math.random().toString(36).substr(2, 9),
      type: "turret",
      x,
      y: 0,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: 0.9,
      hp: 150,
      maxHp: 150,
      color: subtype === "sentry" ? [0.6, 0.6, 0.7] : [0, 0.8, 1.0], // sentry: metal, tesla: blue-white
      emission: subtype === "sentry" ? [0.1, 0.1, 0.1] : [0, 0.4, 0.5],
      active: true,
      subtype,
      shootCooldown: 0,
      rotation: 0
    });
  }
  
  private spawnResupply(x: number, z: number) {
    // Spawns 2 HP and 2 Ammo crates around landing site
    const offsets = [
      [-1.0, -1.0],
      [1.0, -1.0],
      [-1.0, 1.0],
      [1.0, 1.0]
    ];
    
    offsets.forEach((offset, idx) => {
      const isHp = idx % 2 === 0;
      this.entities.push({
        id: "pickup_supply_" + Math.random().toString(36).substr(2, 9),
        type: "pickup",
        x: x + offset[0],
        y: 0,
        z: z + offset[1],
        vx: 0,
        vy: 0,
        vz: 0,
        radius: 0.6,
        hp: 1,
        maxHp: 1,
        color: isHp ? [1.0, 0.1, 0.3] : [1.0, 0.8, 0],
        emission: isHp ? [0.5, 0.05, 0.15] : [0.5, 0.4, 0],
        active: true,
        subtype: isHp ? "health" : "ammo"
      });
    });
  }
  
  private spawnMech(x: number, z: number) {
    this.entities.push({
      id: "mech_" + Math.random().toString(36).substr(2, 9),
      type: "mech",
      x,
      y: 0,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: 1.4,
      hp: 400, // extremely tanky
      maxHp: 400,
      color: [0.3, 0.4, 0.3], // Military green
      emission: [0.05, 0.1, 0.05],
      active: true,
      shootCooldown: 0,
      rotation: 0
    });
  }
  
  private spawnSupportPodLanding(x: number, z: number) {
    // Drop trail particles
    for (let i = 0; i < 15; i++) {
      this.entities.push({
        id: "trail_" + Math.random().toString(36).substr(2, 9),
        type: "particle",
        x: x + (Math.random() - 0.5) * 0.8,
        y: 1.0 + Math.random() * 8.0,
        z: z + (Math.random() - 0.5) * 0.8,
        vx: 0,
        vy: -15.0 - Math.random() * 5.0,
        vz: 0,
        radius: 0.15,
        hp: 1,
        maxHp: 1,
        color: [1.0, 0.8, 0.1],
        emission: [0.8, 0.4, 0],
        active: true,
        timer: 0.4 + Math.random() * 0.3
      });
    }
  }
  
  private spawnImpactParticles(x: number, z: number, color: [number, number, number]) {
    // Small sparks
    const count = 4;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.0 + Math.random() * 4.0;
      this.entities.push({
        id: "spark_" + Math.random().toString(36).substr(2, 9),
        type: "particle",
        x,
        y: 0.4,
        z,
        vx: Math.cos(angle) * speed,
        vy: 1.0 + Math.random() * 3.0,
        vz: Math.sin(angle) * speed,
        radius: 0.1,
        hp: 1,
        maxHp: 1,
        color,
        emission: [color[0] * 0.8, color[1] * 0.8, color[2] * 0.8],
        active: true,
        timer: 0.2 + Math.random() * 0.15
      });
    }
  }
  
  private spawnExplosion(x: number, z: number, radius: number) {
    // Generate fire particles
    const count = 25;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = Math.random() * radius;
      const px = x + Math.cos(angle) * dist;
      const pz = z + Math.sin(angle) * dist;
      
      const vx = Math.cos(angle) * (2.0 + Math.random() * 8.0);
      const vy = 4.0 + Math.random() * 8.0;
      const vz = Math.sin(angle) * (2.0 + Math.random() * 8.0);
      
      const fireColor: [number, number, number] = Math.random() < 0.2 ? [1.0, 0.9, 0.4] : [1.0, 0.2, 0];
      
      this.entities.push({
        id: "fire_" + Math.random().toString(36).substr(2, 9),
        type: "particle",
        x: px,
        y: 0.2,
        z: pz,
        vx,
        vy,
        vz,
        radius: 0.2 + Math.random() * 0.4,
        hp: 1,
        maxHp: 1,
        color: fireColor,
        emission: [fireColor[0] * 0.9, fireColor[1] * 0.6, fireColor[2] * 0.3],
        active: true,
        timer: 0.4 + Math.random() * 0.4
      });
    }
  }
  
  private cleanupAndBuildSprites() {
    // 1. Process explosions damage directly on their active timer tick, and remove dead entities
    for (const e of this.entities) {
      if (e.type === "explosion" && e.active && e.timer !== undefined && e.timer > 0) {
        // Trigger blast damage to nearby bugs, and players! (friendly fire)
        const radiusSq = e.radius * e.radius;
        for (const target of this.entities) {
          if (!target.active) continue;
          if (target.type === "bug" || target.type === "player" || target.type === "turret" || target.type === "mech") {
            const distSq = (target.x - e.x) ** 2 + (target.z - e.z) ** 2;
            if (distSq <= radiusSq) {
              const damage = 120; // instantly lethal to standard bugs, heavy to player
              
              if (target.type === "player" || target.type === "mech") {
                const hitTarget = this.mechRef ? this.mechRef : target;
                if (target.type === "player" && target.y! > 1.0) {
                  // jumped over the blast wave!
                } else {
                  hitTarget.hp -= damage * 0.3; // slightly mitigated blast for player
                  if (hitTarget.hp <= 0) this.killPlayer();
                }
              } else {
                target.hp -= damage;
                if (target.hp <= 0) {
                  target.active = false;
                  this.onBugKilled(target);
                }
              }
            }
          }
        }
        
        // Explosion sparks
        this.spawnImpactParticles(e.x, e.z, [1.0, 0.4, 0.0]);
        e.active = false; // single tick explosion
      }
    }
    
    // Filter out inactive entities
    this.entities = this.entities.filter(e => e.active);
    
    // 2. Build sprites for renderer
    const spriteList: Sprite[] = [];
    
    // Draw rings/shadows first for all ground entities (so they render below them)
    for (const e of this.entities) {
      if (e.type === "projectile" || e.type === "particle" || e.type === "explosion") continue;
      
      let rType = 11; // Ring indicator / shadow
      let r = 0;
      let g = 0;
      let b = 0;
      let er = 0;
      let eg = 0;
      let eb = 0;
      
      if (e.type === "beacon") {
        // strategem drop zone ring
        r = 1.0;
        er = 0.5;
      }
      
      spriteList.push({
        type: rType,
        x: e.x,
        y: 0.01, // barely above ground to avoid z-fighting
        z: e.z,
        scaleX: e.radius,
        scaleY: 1.0,
        scaleZ: e.radius,
        rotY: 0,
        r, g, b, er, eg, eb,
        animFrame: 0
      });
    }
    
    // Draw primary meshes
    for (const e of this.entities) {
      let typeNum = 10; // particle
      
      switch (e.type) {
        case "player":
          typeNum = 0;
          break;
        case "bug":
          typeNum = e.subtype === "spitter" ? 2 : 1;
          break;
        case "projectile":
          typeNum = 3;
          break;
        case "pickup":
          typeNum = e.subtype === "xp" ? 4 : 5;
          break;
        case "beacon":
          typeNum = 6;
          break;
        case "turret":
          typeNum = 7;
          break;
        case "mech":
          typeNum = 8;
          break;
        case "explosion":
          typeNum = 9;
          break;
      }
      
      const sc = e.scale || [e.radius, e.type === "player" ? 1.8 : e.radius, e.radius];
      
      spriteList.push({
        type: typeNum,
        x: e.x,
        y: e.y,
        z: e.z,
        scaleX: sc[0],
        scaleY: sc[1],
        scaleZ: sc[2],
        rotY: e.rotation || 0,
        r: e.color[0],
        g: e.color[1],
        b: e.color[2],
        er: e.emission[0],
        eg: e.emission[1],
        eb: e.emission[2],
        animFrame: e.animFrame || 0
      });
    }
    
    this.sprites = spriteList;
  }
}
