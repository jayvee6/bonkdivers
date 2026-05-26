export type Phase = "boot" | "playing" | "paused" | "dying" | "over" | "victory";

export type EntityType = 
  | "player" 
  | "bug" 
  | "projectile" 
  | "pickup" 
  | "beacon" 
  | "turret" 
  | "mech" 
  | "explosion"
  | "particle";

export interface Entity {
  id: string;
  type: EntityType;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  hp: number;
  maxHp: number;
  color: [number, number, number];
  emission: [number, number, number];
  active: boolean;
  subtype?: string;        // e.g. "melee", "spitter", "xp", "ammo", "orbital", "supply", "sentry", "tesla"
  timer?: number;          // cooldown, lifetime, or arrival timer
  shootCooldown?: number;
  targetId?: string;
  scale?: [number, number, number];
  rotation?: number;       // Y-rotation (heading)
  animFrame?: number;
  stamina?: number;        // for player slide/dash
  experience?: number;     // for player
}

export interface Sprite {
  type: number;            // 0=player, 1=bug-melee, 2=bug-spitter, 3=projectile, 4=pickup-xp, 5=pickup-ammo, 6=beacon, 7=turret, 8=mech, 9=explosion, 10=particle, 11=shadow/ring
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotY: number;
  r: number;
  g: number;
  b: number;
  er: number;
  eg: number;
  eb: number;
  animFrame: number;
}

export interface ControlsState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  slide: boolean;
  jump: boolean;
  shoot: boolean;
  aimX: number;            // World X pointing
  aimZ: number;            // World Z pointing
  strategemMenu: boolean;  // Holding Q or Ctrl
}

export interface UpgradeOption {
  id: string;
  name: string;
  description: string;
  apply: (game: any) => void;
}

export interface Strategem {
  id: string;
  name: string;
  code: string;            // Directions string: U=Up, D=Down, L=Left, R=Right (corresponds to WASD / Arrows)
  deployTime: number;      // Seconds before pod lands
  icon: string;
  action: (game: any, x: number, z: number) => void;
}
