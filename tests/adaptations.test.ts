import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { selectAdaptations } from '../src/core/AdaptationManager';
import {
  createBehaviorProfile,
  decayForNewNight,
  recordDoorOpen,
  recordHidingEntry,
  recordTransition,
} from '../src/core/BehaviorTracker';
import { World } from '../src/world/WorldMap';

const world = new World();

describe('AdaptationManager', () => {
  it('returns the mild non-predictive fallback when evidence is insufficient', () => {
    const p = createBehaviorProfile();
    recordHidingEntry(p, world.hidingSpots[0], 1);
    recordHidingEntry(p, world.hidingSpots[0], 1);
    const selected = selectAdaptations(p, world, 2);
    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe('thorough_patrol');
    expect(selected[0].targetId).toBeUndefined();
  });

  it('selects evidence-based adaptations with real supporting numbers', () => {
    const p = createBehaviorProfile();
    const locker = world.getHidingSpot('locker_west')!;
    for (let i = 0; i < 5; i++) recordHidingEntry(p, locker, 1);
    for (let i = 0; i < 5; i++) recordTransition(p, 'atrium', 'west_hall', 1);
    for (let i = 0; i < 3; i++) recordDoorOpen(p, 'd_west_atrium_n', 1);
    decayForNewNight(p, 2);

    const selected = selectAdaptations(p, world, 2);
    expect(selected.length).toBeGreaterThanOrEqual(2);
    expect(selected.length).toBeLessThanOrEqual(CONFIG.behavior.maxAdaptationsPerNight);
    expect(selected.map((a) => a.id)).toContain('favorite_hiding_spot');
    expect(selected.find((a) => a.id === 'favorite_hiding_spot')?.targetId).toBe('locker_west');
    expect(selected.find((a) => a.id === 'favorite_hiding_spot')?.evidence.entries).toBe(5);
    expect(selected.map((a) => a.id)).toContain('route_prediction');
    expect(selected.find((a) => a.id === 'route_prediction')?.targetId).toBe('atrium>west_hall');
  });

  it('chooses door/exit preference from door evidence alone', () => {
    const p = createBehaviorProfile();
    for (let i = 0; i < 3; i++) recordDoorOpen(p, 'd_exit_e', 1);
    const selected = selectAdaptations(p, world, 2);
    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe('door_exit_preference');
    expect(selected[0].targetId).toBe('d_exit_e');
    expect(selected[0].reason).toContain('3 times');
  });

  it('never selects a favorite hiding spot that fell below the share threshold', () => {
    const p = createBehaviorProfile();
    for (let i = 0; i < 3; i++) recordHidingEntry(p, world.getHidingSpot('locker_west')!, 1);
    for (let i = 0; i < 6; i++) recordHidingEntry(p, world.getHidingSpot('crate_boiler')!, 1);
    const selected = selectAdaptations(p, world, 2);
    expect(selected.find((a) => a.id === 'favorite_hiding_spot')?.targetId).toBe('crate_boiler');
  });
});
