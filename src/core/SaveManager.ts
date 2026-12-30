import { CONFIG } from '../config';
import type { BehaviorProfile, GameSettings, RunProgress } from '../types';
import { createBehaviorProfile } from './BehaviorTracker';

export const DEFAULT_SETTINGS: GameSettings = {
  version: 1,
  sensitivity: 1.0,
  volume: 0.7,
  debug: false,
  invertY: false,
};

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => { data.delete(k); },
    setItem: (k, v) => { data.set(k, v); },
  };
}

function getDefaultStorage(): Storage {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Storage blocked (private mode / sandbox): fall back to in-memory.
  }
  return memoryStorage();
}

export class SaveManager {
  private readonly storage: Storage;
  private readonly prefix = CONFIG.storagePrefix;

  constructor(storage?: Storage) {
    this.storage = storage ?? getDefaultStorage();
  }

  private key(name: string): string {
    return `${this.prefix}${name}`;
  }

  private read<T extends { version: number }>(name: string, expectedVersion: number): T | null {
    try {
      const raw = this.storage.getItem(this.key(name));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as T;
      if (!parsed || typeof parsed !== 'object' || parsed.version !== expectedVersion) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private write(name: string, value: unknown): boolean {
    try {
      this.storage.setItem(this.key(name), JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  loadProfile(): BehaviorProfile | null {
    const p = this.read<BehaviorProfile>('profile', 1);
    if (!p || typeof p.runId !== 'string' || !p.hiding || !p.transitions || !p.doors) return null;
    // Fill any missing optional fields from older v1 saves defensively.
    const base = createBehaviorProfile(p.runId, p.createdAt);
    return {
      ...base,
      ...p,
      hidingByType: { ...base.hidingByType, ...(p.hidingByType ?? {}) },
      nights: Array.isArray(p.nights) ? p.nights : [],
      adaptations: Array.isArray(p.adaptations) ? p.adaptations : [],
      timeline: Array.isArray(p.timeline) ? p.timeline : [],
    };
  }

  saveProfile(profile: BehaviorProfile): boolean {
    return this.write('profile', profile);
  }

  loadProgress(): RunProgress | null {
    const p = this.read<RunProgress>('progress', 1);
    if (!p || typeof p.runId !== 'string' || typeof p.night !== 'number') return null;
    if (p.night < 1 || p.night > CONFIG.maxNights) return null;
    return p;
  }

  saveProgress(progress: RunProgress): boolean {
    return this.write('progress', progress);
  }

  loadSettings(): GameSettings {
    return { ...DEFAULT_SETTINGS, ...(this.read<GameSettings>('settings', 1) ?? {}) };
  }

  saveSettings(settings: GameSettings): boolean {
    return this.write('settings', settings);
  }

  updateSettings(partial: Partial<GameSettings>): GameSettings {
    const next: GameSettings = { ...this.loadSettings(), ...partial, version: 1 };
    this.saveSettings(next);
    return next;
  }

  /** Erases all learned behavior and run progress, preserving user settings. */
  eraseLearnedBehavior(): void {
    this.storage.removeItem(this.key('profile'));
    this.storage.removeItem(this.key('progress'));
  }
}
