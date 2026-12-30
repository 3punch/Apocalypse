import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { GameState } from '../src/core/GameState';
import { recordHidingEntry } from '../src/core/BehaviorTracker';
import { SaveManager } from '../src/core/SaveManager';
import { World } from '../src/world/WorldMap';

function mockStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, v); },
  };
}

describe('GameState night progression', () => {
  it('completes three nights, activates evidence-based adaptations, and reaches victory', () => {
    const storage = mockStorage();
    const world = new World();
    const state = new GameState(world, new SaveManager(storage));
    state.startNewRun();

    expect(state.night).toBe(1);
    expect(state.fuses).toHaveLength(3);
    expect(state.activeAdaptations).toHaveLength(0);

    // Night 1: teach a strong locker habit, then escape.
    const locker = world.getHidingSpot('locker_west')!;
    for (let i = 0; i < 5; i++) recordHidingEntry(state.profile, locker, 1);
    for (const fuse of state.fuses) expect(state.collectFuse(fuse.id)).toBe(true);
    expect(state.allFusesCollected).toBe(true);
    const first = state.completeNight();
    expect(first.kind).toBe('escape');
    expect(first.victory).toBe(false);
    expect(state.stage).toBe('night_complete');
    expect(state.activeAdaptations.some((a) => a.id === 'favorite_hiding_spot')).toBe(true);
    expect(first.adaptationsActivated?.[0].targetId).toBe('locker_west');

    state.advanceToNextNight();
    expect(state.night).toBe(2);
    expect(state.stage).toBe('playing');
    expect(state.fuses).toHaveLength(3);
    expect(state.fuses.every((f) => !f.collected)).toBe(true);
    const frozen = state.activeAdaptations;

    // A death on Night 2 preserves profile, keeps adaptations, does not inflate difficulty.
    state.restartNightAfterDeath();
    expect(state.night).toBe(2);
    expect(state.profile.nights.find((n) => n.night === 2)?.deaths).toBe(1);
    expect(state.activeAdaptations).toEqual(frozen);
    expect(state.fuses).toHaveLength(3);

    state.completeNight();
    state.advanceToNextNight();
    expect(state.night).toBe(3);
    state.completeNight();
    expect(state.stage).toBe('victory');
    expect(state.profile.nights.find((n) => n.night === 3)?.escapes).toBe(1);
  });

  it('survives a reload at night granularity and can erase all learned behavior', () => {
    const storage = mockStorage();
    const world = new World();
    const state = new GameState(world, new SaveManager(storage));
    state.startNewRun();
    state.completeNight();
    state.advanceToNextNight();

    const reloaded = new GameState(world, new SaveManager(storage));
    expect(reloaded.night).toBe(2);
    expect(reloaded.profile.adaptations.length).toBeGreaterThan(0);
    expect(reloaded.hasSavedRun).toBe(true);

    reloaded.eraseLearnedBehavior();
    expect(reloaded.profile.hiding).toEqual({});
    expect(reloaded.profile.timeline).toEqual([]);
    expect(reloaded.hasSavedRun).toBe(false);
    expect(reloaded.night).toBe(1);
  });

  it('starts a fresh run timeline without erasing weighted learned preferences', () => {
    const storage = mockStorage();
    const world = new World();
    const state = new GameState(world, new SaveManager(storage));
    state.startNewRun();
    const locker = world.getHidingSpot('locker_west')!;
    recordHidingEntry(state.profile, locker, 1);
    state.completeNight();
    state.advanceToNextNight();
    expect(state.profile.nights.length).toBeGreaterThan(0);

    state.startNewRun(true);
    expect(state.night).toBe(1);
    expect(state.profile.nights).toEqual([]);
    expect(state.profile.adaptations).toEqual([]);
    expect(state.profile.timeline).toEqual([]);
    expect(state.profile.hiding[locker.id].entries).toBe(1);
  });

  it('restores collected fuses when a saved night is resumed', () => {
    const storage = mockStorage();
    const world = new World();
    const state = new GameState(world, new SaveManager(storage));
    state.startNewRun();
    const fuseId = state.fuses[0].id;
    expect(state.collectFuse(fuseId)).toBe(true);

    const reloaded = new GameState(world, new SaveManager(storage));
    reloaded.continueRun();
    expect(reloaded.fuses.find((f) => f.id === fuseId)?.collected).toBe(true);
    expect(reloaded.fusesCollected).toBe(1);
  });

  it('never places fuses or the monster unfairly close to the player spawn', () => {
    const world = new World();
    const state = new GameState(world, new SaveManager(mockStorage()));
    state.startNewRun();
    for (let attempt = 0; attempt < 12; attempt++) {
      state.progress.attempt = attempt + 1;
      state.placeNightObjects();
      expect(state.fuses).toHaveLength(3);
      expect(new Set(state.fuses.map((f) => f.room)).size).toBe(3);
      expect(state.fuses.every((f) => Math.hypot(f.pos.x, f.pos.z - 13.5) >= 9)).toBe(true);
      expect(Math.hypot(state.monsterSpawn.x, state.monsterSpawn.z - 13.5)).toBeGreaterThanOrEqual(CONFIG.monster.minSpawnEuclidean);
    }
  });
});
