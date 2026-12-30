import { CONFIG } from '../config';
import { dist } from './geometry';
import type {
  ActiveAdaptation,
  BehaviorProfile,
  FuseItem,
  GameNightResult,
  GameSettings,
  RunProgress,
  Vec2,
} from '../types';
import { FUSE_CANDIDATES, MONSTER_SPAWNS, PLAYER_SPAWN } from '../world/WorldMap';
import type { World } from '../world/WorldMap';
import { selectAdaptations } from './AdaptationManager';
import {
  addTimeline,
  createBehaviorProfile,
  decayForNewNight,
  ensureNightRecord,
  recordNightResult,
} from './BehaviorTracker';
import { DEFAULT_SETTINGS, SaveManager } from './SaveManager';
import { deriveSeed, makeRunId, SeededRandom } from './rng';
import type { FoolEvent } from './MonsterBrain';

const P = CONFIG.player;
const M = CONFIG.monster;

export class GameState {
  readonly world: World;
  readonly save: SaveManager;
  profile: BehaviorProfile;
  progress: RunProgress;
  settings: GameSettings;
  fuses: FuseItem[] = [];
  monsterSpawn: Vec2 = MONSTER_SPAWNS[0];

  constructor(world: World, save = new SaveManager()) {
    this.world = world;
    this.save = save;
    this.settings = save.loadSettings() ?? { ...DEFAULT_SETTINGS };
    this.profile = save.loadProfile() ?? createBehaviorProfile();
    this.progress = save.loadProgress() ?? this.freshProgress(this.profile.runId);
    this.placeNightObjects();
  }

  private freshProgress(runId: string): RunProgress {
    return {
      version: 1,
      runId,
      night: 1,
      attempt: 1,
      seed: Math.floor(Math.random() * 0xffffffff),
      stage: 'title',
      activeAdaptations: [],
      fuseIds: [],
      collectedFuses: [],
    };
  }

  get night(): number {
    return this.progress.night;
  }

  get stage(): RunProgress['stage'] {
    return this.progress.stage;
  }

  get activeAdaptations(): ActiveAdaptation[] {
    return this.progress.activeAdaptations;
  }

  get fusesCollected(): number {
    return this.fuses.filter((f) => f.collected).length;
  }

  get allFusesCollected(): boolean {
    return this.fuses.length > 0 && this.fusesCollected >= this.fuses.length;
  }

  get hasSavedRun(): boolean {
    const p = this.save.loadProgress();
    return !!p && (p.stage === 'playing' || p.stage === 'night_complete' || p.stage === 'victory');
  }

  persist(): void {
    this.save.saveProfile(this.profile);
    this.save.saveProgress(this.progress);
    this.save.saveSettings(this.settings);
  }

  /** Start a brand-new 3-night run. Learned profile is kept unless explicitly erased. */
  startNewRun(keepMemory = true): void {
    const seed = Math.floor(Math.random() * 0xffffffff);
    if (keepMemory) {
      // Weighted preferences survive, but night records and the adaptation timeline
      // belong to the new run rather than being mixed with the previous run.
      this.profile.highestNightReached = 1;
      this.profile.nights = [];
      this.profile.adaptations = [];
      this.profile.timeline = [];
      this.profile.updatedAt = Date.now();
    } else {
      this.eraseLearnedBehavior();
    }
    this.progress = this.freshProgress(this.profile.runId);
    this.progress.seed = seed;
    this.progress.stage = 'playing';
    this.placeNightObjects();
    this.persist();
  }

  continueRun(): void {
    const p = this.save.loadProgress();
    if (p) this.progress = p;
    if (this.progress.stage === 'title') this.progress.stage = 'playing';
    const previouslyCollected = new Set(this.progress.collectedFuses);
    this.placeNightObjects();
    if (this.progress.stage === 'playing') {
      for (const fuse of this.fuses) fuse.collected = previouslyCollected.has(fuse.id);
      this.progress.collectedFuses = this.fuses.filter((f) => f.collected).map((f) => f.id);
    }
    this.persist();
  }

  /** Deterministically place 3 fuses in distinct rooms and choose a fair monster spawn. */
  placeNightObjects(): void {
    const { seed, night, attempt } = this.progress;
    const rng = new SeededRandom(deriveSeed(seed, 'fuses', night, attempt));
    const rooms = rng.shuffle([...new Set(FUSE_CANDIDATES.map((c) => c.room))]);
    const chosen = rooms.slice(0, 3).map((room) => {
      const options = FUSE_CANDIDATES.filter(
        (c) => c.room === room && dist(c.pos, PLAYER_SPAWN) > 9,
      );
      const pool = options.length > 0 ? options : FUSE_CANDIDATES.filter((c) => c.room === room);
      return rng.pick(pool);
    });
    this.fuses = chosen.map((c) => ({ id: c.id, pos: { ...c.pos }, room: c.room, collected: false }));
    this.progress.fuseIds = this.fuses.map((f) => f.id);
    this.progress.collectedFuses = [];

    const spawnRng = new SeededRandom(deriveSeed(seed, 'spawn', night, attempt));
    const valid = MONSTER_SPAWNS.filter((spawn) => {
      if (dist(spawn, PLAYER_SPAWN) < M.minSpawnEuclidean) return false;
      const path = this.world.nav.findPath(spawn, PLAYER_SPAWN, { smooth: false });
      return !!path && path.cost >= M.minSpawnPathDistance;
    });
    const pool = valid.length > 0 ? valid : MONSTER_SPAWNS;
    this.monsterSpawn = { ...spawnRng.pick(pool) };
  }

  collectFuse(id: string): boolean {
    const fuse = this.fuses.find((f) => f.id === id);
    if (!fuse || fuse.collected) return false;
    fuse.collected = true;
    this.progress.collectedFuses = this.fuses.filter((f) => f.collected).map((f) => f.id);
    this.persist();
    return true;
  }

  /** Called on death: keeps learned statistics, restarts the same night with new object placement. */
  restartNightAfterDeath(reason = 'It found you.'): void {
    const night = this.progress.night;
    recordNightResult(this.profile, night, 'death');
    this.progress.attempt += 1;
    this.progress.stage = 'playing';
    this.placeNightObjects();
    this.persist();
    void reason;
  }

  /** Called when the bulkhead is unlocked and the player escapes. */
  completeNight(): GameNightResult {
    const night = this.progress.night;
    recordNightResult(this.profile, night, 'escape');

    if (night >= CONFIG.maxNights) {
      this.progress.stage = 'victory';
      this.persist();
      return { kind: 'escape', night, victory: true };
    }

    const nextNight = night + 1;
    decayForNewNight(this.profile, nextNight);
    const selected = selectAdaptations(this.profile, this.world, nextNight);
    this.progress.activeAdaptations = selected;
    this.progress.stage = 'night_complete';
    ensureNightRecord(this.profile, nextNight).adaptationsActive = selected.map((a) => a.id);
    this.profile.adaptations.push(...selected);
    for (const ad of selected) {
      addTimeline(this.profile, nextNight, 'adaptation', `Night ${nextNight}: ${ad.title}. ${ad.reason}`);
    }
    this.persist();
    return { kind: 'escape', night, adaptationsActivated: selected, victory: false };
  }

  /** Leave the night transition screen and begin the next night. */
  advanceToNextNight(): void {
    if (this.progress.stage !== 'night_complete') return;
    this.progress.night = Math.min(CONFIG.maxNights, this.progress.night + 1);
    this.progress.attempt = 1;
    this.progress.stage = 'playing';
    this.placeNightObjects();
    this.persist();
  }

  /** Called whenever an outdated prediction fails — real evidence for the dashboard. */
  recordFooled(event: FoolEvent, night: number): void {
    const label = event.adaptation === 'favorite_hiding_spot'
      ? 'Outdated hiding habit'
      : event.adaptation === 'route_prediction'
        ? 'Wrong route prediction'
        : 'Wrong door prediction';
    addTimeline(this.profile, night, 'fooled', `${label}: ${event.text} It backed off to reposition.`);
    this.persist();
  }

  /** Completely wipes learned behavior and progress; settings stay intact. */
  eraseLearnedBehavior(): void {
    this.save.eraseLearnedBehavior();
    this.profile = createBehaviorProfile();
    this.progress = this.freshProgress(this.profile.runId);
    this.settings = this.save.loadSettings() ?? { ...DEFAULT_SETTINGS };
  }

  updateSettings(partial: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...partial, version: 1 };
    this.save.saveSettings(this.settings);
  }

  /** Expose player eye settings if needed by the controller. */
  get playerInteractRange(): number {
    return P.interactRange;
  }
}

export function createRunId(): string {
  return makeRunId();
}
