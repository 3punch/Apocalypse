import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import {
  capWeight,
  createBehaviorProfile,
  decayForNewNight,
  getFavoriteDoor,
  getFavoriteHidingSpot,
  getSprintTendency,
  getTopChoke,
  recordDoorOpen,
  recordHidingEntry,
  recordHidingTime,
  recordMovementTime,
  recordTransition,
  totalHidingWeight,
} from '../src/core/BehaviorTracker';
import { HIDING_SPOTS } from '../src/world/WorldMap';

const locker = HIDING_SPOTS.find((s) => s.id === 'locker_west')!;
const crate = HIDING_SPOTS.find((s) => s.id === 'crate_boiler')!;

describe('BehaviorTracker aggregation and weighting', () => {
  it('aggregates hiding entries, time and type preference', () => {
    const p = createBehaviorProfile();
    for (let i = 0; i < 4; i++) recordHidingEntry(p, locker, 1);
    recordHidingTime(p, locker.id, 1, 7.5);
    recordHidingEntry(p, crate, 1);

    expect(p.hiding[locker.id].entries).toBe(4);
    expect(p.hiding[locker.id].seconds).toBe(7.5);
    expect(p.hiding[locker.id].weight).toBe(4);
    expect(p.hidingByType.locker.weight).toBe(4);
    expect(p.hidingByType.crate.weight).toBe(1);
    expect(getFavoriteHidingSpot(p, HIDING_SPOTS)?.spotId).toBe(locker.id);
  });

  it('enforces minimum evidence thresholds for a favorite hiding spot', () => {
    const p = createBehaviorProfile();
    recordHidingEntry(p, locker, 1);
    recordHidingEntry(p, locker, 1);
    expect(getFavoriteHidingSpot(p, HIDING_SPOTS)).toBeNull(); // below min entries
    recordHidingEntry(p, locker, 1);
    expect(getFavoriteHidingSpot(p, HIDING_SPOTS)?.spotId).toBe(locker.id);
    // Three evenly used spots: each has share 1/3 = 0.33 < 0.42, so no favorite is claimed.
    const alcove = HIDING_SPOTS.find((s) => s.type === 'alcove')!;
    for (let i = 0; i < 3; i++) recordHidingEntry(p, crate, 1);
    for (let i = 0; i < 3; i++) recordHidingEntry(p, alcove, 1);
    expect(getFavoriteHidingSpot(p, HIDING_SPOTS)).toBeNull();
  });

  it('applies recency decay at night boundaries without erasing raw counts', () => {
    const p = createBehaviorProfile();
    for (let i = 0; i < 4; i++) recordHidingEntry(p, locker, 1);
    for (let i = 0; i < 3; i++) recordTransition(p, 'atrium', 'west_hall', 1);
    recordDoorOpen(p, 'd_west_atrium_n', 1);
    expect(p.hiding[locker.id].weight).toBe(4);

    decayForNewNight(p, 2);
    expect(p.hiding[locker.id].entries).toBe(4); // raw history preserved
    expect(p.hiding[locker.id].weight).toBeCloseTo(4 * CONFIG.behavior.recencyDecay, 2);
    expect(p.transitions['atrium>west_hall'].count).toBe(3);
    expect(p.transitions['atrium>west_hall'].weight).toBeCloseTo(3 * CONFIG.behavior.recencyDecay, 2);
    expect(p.doors['d_west_atrium_n'].weight).toBeCloseTo(CONFIG.behavior.recencyDecay, 2);

    decayForNewNight(p, 3);
    expect(p.hiding[locker.id].weight).toBeCloseTo(4 * CONFIG.behavior.recencyDecay ** 2, 2);
    expect(totalHidingWeight(p)).toBeGreaterThan(0); // gradual decay, not immediate deletion
  });

  it('caps accumulated weights', () => {
    const p = createBehaviorProfile();
    for (let i = 0; i < 100; i++) recordHidingEntry(p, locker, 1);
    expect(p.hiding[locker.id].entries).toBe(100);
    expect(p.hiding[locker.id].weight).toBe(CONFIG.behavior.weightCap);
    expect(capWeight(9999)).toBe(CONFIG.behavior.weightCap);
  });

  it('aggregates routes, noisy routes, doors and sprint tendency', () => {
    const p = createBehaviorProfile();
    for (let i = 0; i < 5; i++) recordTransition(p, 'atrium', 'west_hall', 1);
    for (let i = 0; i < 3; i++) recordTransition(p, 'atrium', 'east_hall', 1);
    for (let i = 0; i < 3; i++) recordDoorOpen(p, 'd_west_atrium_n', 1);
    recordMovementTime(p, 1, 20, true);
    recordMovementTime(p, 1, 10, false);

    const choke = getTopChoke(p);
    expect(choke?.key).toBe('atrium>west_hall');
    expect(choke?.count).toBe(5);
    expect(choke?.meetsThreshold).toBe(true);
    expect(getFavoriteDoor(p)?.doorId).toBe('d_west_atrium_n');
    expect(getSprintTendency(p).ratio).toBeCloseTo(20 / 30, 5);
    expect(getSprintTendency(p).hasEvidence).toBe(true);
  });
});
