import { describe, it, expect } from 'vitest';
import { Game } from '../src/game';
import { ControlsState } from '../src/types';

describe('Game Logic Engine', () => {
  const mockControls = (overrides: Partial<ControlsState> = {}): ControlsState => {
    return {
      forward: false,
      backward: false,
      left: false,
      right: false,
      slide: false,
      jump: false,
      shoot: false,
      aimX: 0,
      aimZ: 0,
      strategemMenu: false,
      ...overrides
    };
  };

  it('should initialize and boot with correct default state', () => {
    const game = new Game();
    expect(game.phase).toBe('boot');
    expect(game.entities.length).toBe(0);
  });

  it('should start game and spawn player and initial bugs', () => {
    const game = new Game();
    game.start();
    expect(game.phase).toBe('playing');
    
    // Player should exist at index 0
    const player = game.playerRef;
    expect(player).toBeDefined();
    expect(player?.type).toBe('player');
    expect(player?.hp).toBe(100);
    
    // Initial bugs should be spawned
    expect(game.entities.some(e => e.type === 'bug')).toBe(true);
  });

  it('should move player correctly based on keyboard controls', () => {
    const game = new Game();
    game.start();
    
    const player = game.playerRef!;
    player.x = 0;
    player.z = 0;
    
    // Move Forward (reduces Z in this coordinate space)
    game.update(0.1, mockControls({ forward: true }));
    expect(player.z).toBeLessThan(0);
    expect(player.x).toBe(0);
    
    // Move Right (increases X)
    const prevZ = player.z;
    game.update(0.1, mockControls({ right: true }));
    expect(player.x).toBeGreaterThan(0);
    expect(player.z).toBe(prevZ); // Z shouldn't change
  });

  it('should slide/dash and drain stamina properly', () => {
    const game = new Game();
    game.start();
    
    const player = game.playerRef!;
    player.x = 0;
    player.z = 0;
    player.stamina = 100;
    
    // Slide requires movement direction + Shift
    game.update(0.1, mockControls({ forward: true, slide: true }));
    expect(player.stamina).toBeLessThan(100);
  });

  it('should resolve bullet-to-bug collisions and deal damage', () => {
    const game = new Game();
    game.start();
    
    // Clear all bugs to start clean
    game.entities = game.entities.filter(e => e.type === 'player');
    
    // Spawn bug at x=0, z=5
    const bugId = 'test_bug';
    game.entities.push({
      id: bugId,
      type: 'bug',
      x: 0,
      y: 0,
      z: 5,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: 1.0,
      hp: 100,
      maxHp: 100,
      color: [1, 0, 0],
      emission: [0, 0, 0],
      active: true,
      subtype: 'melee'
    });
    
    // Spawn projectile moving towards bug at x=0, z=4.8
    game.entities.push({
      id: 'test_bullet',
      type: 'projectile',
      x: 0,
      y: 0,
      z: 4.8,
      vx: 0,
      vy: 0,
      vz: 10,
      radius: 0.25,
      hp: 1,
      maxHp: 1,
      color: [1, 1, 0],
      emission: [0, 0, 0],
      active: true
    });
    
    // Tick engine to resolve collision
    game.update(0.016, mockControls());
    
    const bug = game.entities.find(e => e.id === bugId);
    expect(bug).toBeDefined();
    // Bug should have taken damage (base damage is 15)
    expect(bug?.hp).toBeLessThan(100);
    
    // Projectile should be deactivated/cleaned
    const bullet = game.entities.find(e => e.id === 'test_bullet');
    expect(bullet).toBeUndefined(); // filter removes inactive ones on tick end
  });

  it('should trigger level-up upgrades when experience limit reached', () => {
    const game = new Game();
    game.start();
    
    expect(game.level).toBe(1);
    expect(game.upgradeOptions.length).toBe(0);
    
    // Add XP to trigger level up
    // XP collection logic is executed inside resolveCollision or in our custom method:
    // Here we can directly execute levelUp
    game['collectXp'](game.nextLevelXp); // invoke private method
    
    expect(game.level).toBe(2);
    expect(game.upgradeOptions.length).toBe(3);
    
    // Selecting an upgrade should apply it and resume (clear options list)
    game.selectUpgrade(0);
    expect(game.upgradeOptions.length).toBe(0);
    expect(game.activeUpgrades.length).toBe(1);
  });
});
