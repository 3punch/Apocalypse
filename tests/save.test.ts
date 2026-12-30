import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import {
  createBehaviorProfile,
  recordDoorOpen,
  recordHidingEntry,
  recordNightResult,
  recordTransition,
} from '../src/core/BehaviorTracker';
import { DEFAULT_SETTINGS, SaveManager } from '../src/core/SaveManager';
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

describe('SaveManager (versioned localStorage)', () => {
  it('persists and reloads learned statistics, progress and settings', () => {
    const storage = mockStorage();
    const save = new SaveManager(storage);
    const profile = createBehaviorProfile('test-run');
    recordHidingEntry(profile, new World().getHidingSpot('locker_west')!, 1);
    recordTransition(profile, 'atrium', 'west_hall', 1);
    recordDoorOpen(profile, 'd_west_atrium_n', 1);
    recordNightResult(profile, 1, 'escape');
    save.saveProfile(profile);
    save.saveProgress({
      version: 1, runId: 'test-run', night: 2, attempt: 1,
      seed: 12345, stage: 'playing', activeAdaptations: [], fuseIds: [], collectedFuses: [],
    });
    save.updateSettings({ sensitivity: 1.4, debug: true });

    // Simulate reload with a fresh SaveManager over the same storage.
    const reloaded = new SaveManager(storage);
    const p = reloaded.loadProfile()!;
    expect(p.runId).toBe('test-run');
    expect(p.hiding['locker_west'].entries).toBe(1);
    expect(p.transitions['atrium>west_hall'].count).toBe(1);
    expect(p.doors['d_west_atrium_n'].count).toBe(1);
    expect(p.nights[0].escapes).toBe(1);
    expect(reloaded.loadProgress()?.night).toBe(2);
    expect(reloaded.loadSettings().sensitivity).toBe(1.4);
    expect(reloaded.loadSettings().debug).toBe(true);
  });

  it('uses versioned keys and rejects mismatched versions', () => {
    const storage = mockStorage();
    storage.setItem(`${CONFIG.storagePrefix}profile`, JSON.stringify({ version: 99, runId: 'old' }));
    const save = new SaveManager(storage);
    expect(save.loadProfile()).toBeNull();
    expect(save.loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('erases learned behavior and progress but keeps settings', () => {
    const storage = mockStorage();
    const save = new SaveManager(storage);
    save.saveProfile(createBehaviorProfile());
    save.saveProgress({
      version: 1, runId: 'x', night: 3, attempt: 2, seed: 1,
      stage: 'playing', activeAdaptations: [], fuseIds: [], collectedFuses: [],
    });
    save.updateSettings({ volume: 0.3 });

    save.eraseLearnedBehavior();
    expect(save.loadProfile()).toBeNull();
    expect(save.loadProgress()).toBeNull();
    expect(save.loadSettings().volume).toBe(0.3);
  });
});
