import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Perception } from '../src/core/Perception';
import { World } from '../src/world/WorldMap';

const world = new World();

describe('Perception (no omniscience)', () => {
  it('requires line of sight and respects FOV', () => {
    const p = new Perception();
    const monster = { x: 0, z: 2 };
    // Facing +z (toward exit bay)
    expect(p.canSee(monster, 0, { x: 0, z: 8 }, world).visible).toBe(true);
    // Behind the monster, far beyond close-sight range
    expect(p.canSee(monster, 0, { x: 0, z: -8 }, world).visible).toBe(false);
    // Occluded by a wall even when in FOV
    expect(p.canSee(monster, 0, { x: -16, z: 2 }, world).visible).toBe(false);
    // Hidden player is never seen by sight alone
    expect(p.canSee(monster, 0, { x: 0, z: 3 }, world, true).visible).toBe(false);
  });

  it('hears noise events at their origin, muffled through closed doors', () => {
    const p = new Perception();
    const loud = p.emit({ x: -16, z: 2 }, 10, 10, 'sprint');
    // Monster in atrium: closed door/wall between them muffles the noise.
    const heard = p.loudestHeard({ x: -8.5, z: 2 }, 10.2, world);
    expect(heard?.id).toBe(loud.id);
    expect(heard?.pos).toEqual({ x: -16, z: 2 }); // only the noise origin, not player position
    // Out of range event is ignored
    expect(p.loudestHeard({ x: 16, z: -12 }, 10.2, world)).toBeNull();
    // Monster's own noise is ignored
    p.emit({ x: 0, z: 2 }, 20, 10.3, 'monster_door', true);
    expect(p.loudestHeard({ x: 0, z: 2 }, 10.4, world)).toBeNull();
  });

  it('prunes expired noise events', () => {
    const p = new Perception();
    p.emit({ x: 0, z: 0 }, 5, 1, 'walk');
    p.emit({ x: 0, z: 1 }, 5, 12, 'walk');
    p.prune(13, 6);
    expect(p.events).toHaveLength(1);
    expect(p.events[0].time).toBe(12);
    expect(CONFIG.monster.hearingBase).toBeGreaterThan(0);
  });
});
