import './ui/styles.css';
import { GameState } from './core/GameState';
import { SaveManager } from './core/SaveManager';
import { Perception } from './core/Perception';
import { MonsterBrain, type MonsterTickResult } from './core/MonsterBrain';
import { deriveSeed } from './core/rng';
import { dist } from './core/geometry';
import { formatChokeName } from './core/BehaviorTracker';
import { AudioManager } from './game/AudioManager';
import { GameRenderer, type RenderSnapshot } from './game/GameRenderer';
import { InputController } from './game/InputController';
import { PlayerController } from './game/PlayerController';
import { UIController, type ScreenName } from './ui/UIController';
import type { GameSettings } from './types';
import { World } from './world/WorldMap';

class Game {
  private readonly world = new World();
  private readonly state: GameState;
  private readonly input: InputController;
  private readonly player: PlayerController;
  private readonly renderer: GameRenderer;
  private readonly audio = new AudioManager();
  private readonly ui: UIController;
  private perception = new Perception();
  private brain: MonsterBrain;
  private screen: ScreenName = 'title';
  private dashboardReturn: ScreenName = 'title';
  private eraseReturn: ScreenName = 'title';
  private nightTime = 0;
  private visualTime = 0;
  private lastFrame = 0;
  private hadPointerLock = false;
  private lastPauseAt = 0;
  private cueCooldown = 0;
  private saveTimer = 0;

  constructor(canvas: HTMLCanvasElement, root: HTMLElement) {
    this.state = new GameState(this.world, new SaveManager());
    this.input = new InputController(canvas, this.state.settings.sensitivity, this.state.settings.invertY);
    this.player = new PlayerController(this.world);
    this.brain = new MonsterBrain(this.state.monsterSpawn, deriveSeed(this.state.progress.seed, 'monster', this.state.night, this.state.progress.attempt));
    this.renderer = new GameRenderer(canvas, this.world);
    this.renderer.syncFuses(this.state.fuses);
    this.audio.setVolume(this.state.settings.volume);
    this.ui = new UIController(root, {
      newRun: () => this.newRun(),
      continueRun: () => this.continueRun(),
      resume: () => this.resume(),
      retry: () => this.retry(),
      nextNight: () => this.nextNight(),
      toTitle: () => this.toTitle(),
      openDashboard: (returnTo) => this.openDashboard(returnTo),
      closeDashboard: () => this.closeDashboard(),
      erase: () => this.requestErase(),
      eraseConfirmed: () => this.confirmErase(),
      cancelErase: () => this.cancelErase(),
      settings: (partial) => this.updateSettings(partial),
    });
    this.input.setPointerLockListener((locked) => {
      if (locked) {
        this.hadPointerLock = true;
      } else {
        const wasLocked = this.hadPointerLock;
        this.hadPointerLock = false;
        if (wasLocked && this.screen === 'playing') this.pause();
      }
    });
    canvas.addEventListener('click', () => {
      if (this.screen === 'playing') {
        void this.audio.ensure();
        this.input.requestLock();
      }
    });
    window.addEventListener('blur', () => {
      if (this.screen === 'playing') this.pause();
    });
    window.addEventListener('beforeunload', () => {
      if (this.screen === 'playing' || this.screen === 'paused') this.state.persist();
    });
    this.ui.showTitle(this.state);
    requestAnimationFrame(this.frame);
  }

  private newRun(): void {
    void this.audio.ensure();
    this.state.startNewRun(true);
    this.prepareNight();
    this.setPlaying();
  }

  private continueRun(): void {
    void this.audio.ensure();
    if (!this.state.hasSavedRun) {
      this.newRun();
      return;
    }
    this.state.continueRun();
    if (this.state.stage === 'victory') {
      this.screen = 'victory';
      this.input.releaseLock();
      this.ui.showVictory(this.state);
    } else if (this.state.stage === 'night_complete') {
      this.screen = 'night_complete';
      this.input.releaseLock();
      this.ui.showNightComplete(this.state, this.state.activeAdaptations);
    } else {
      this.prepareNight();
      this.setPlaying();
    }
  }

  private prepareNight(): void {
    this.world.resetDoors();
    this.player.reset();
    this.perception = new Perception();
    this.brain = new MonsterBrain(
      this.state.monsterSpawn,
      deriveSeed(this.state.progress.seed, 'monster', this.state.night, this.state.progress.attempt),
    );
    this.renderer.syncFuses(this.state.fuses);
    this.nightTime = 0;
    this.cueCooldown = 0;
    this.state.progress.stage = 'playing';
    this.state.persist();
  }

  private setPlaying(): void {
    this.screen = 'playing';
    this.input.clear();
    this.ui.showPlaying(this.state);
    void this.audio.ensure();
    this.input.requestLock();
  }

  private pause(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.lastPauseAt = performance.now();
    this.state.persist();
    this.input.releaseLock();
    this.input.clear();
    this.ui.showPause(this.state);
  }

  private resume(): void {
    if (this.screen !== 'paused') return;
    this.setPlaying();
  }

  private retry(): void {
    // The death transition already recorded the death and prepared a fresh attempt.
    this.prepareNight();
    this.setPlaying();
  }

  private nextNight(): void {
    this.state.advanceToNextNight();
    this.prepareNight();
    this.setPlaying();
  }

  private toTitle(): void {
    if (this.screen === 'playing' || this.screen === 'paused') this.state.persist();
    this.screen = 'title';
    this.input.releaseLock();
    this.input.clear();
    this.ui.showTitle(this.state);
  }

  private openDashboard(returnTo: ScreenName): void {
    this.dashboardReturn = returnTo;
    this.screen = 'dashboard';
    this.input.releaseLock();
    this.ui.showDashboard(this.state, this.world, returnTo);
  }

  private closeDashboard(): void {
    const returnTo = this.dashboardReturn;
    if (returnTo === 'paused') {
      this.screen = 'paused';
      this.ui.showPause(this.state);
    } else if (returnTo === 'night_complete') {
      this.screen = 'night_complete';
      this.ui.showNightComplete(this.state, this.state.activeAdaptations);
    } else if (returnTo === 'victory') {
      this.screen = 'victory';
      this.ui.showVictory(this.state);
    } else {
      this.toTitle();
    }
  }

  private requestErase(): void {
    const returnTo = this.screen;
    this.eraseReturn = returnTo;
    this.screen = 'erase_confirm';
    this.input.releaseLock();
    this.ui.showEraseConfirm(returnTo);
  }

  private cancelErase(): void {
    const returnTo = this.eraseReturn;
    if (returnTo === 'paused') {
      this.screen = 'paused';
      this.ui.showPause(this.state);
    } else if (returnTo === 'dashboard') {
      this.openDashboard(this.dashboardReturn);
    } else {
      this.toTitle();
    }
  }

  private confirmErase(): void {
    this.state.eraseLearnedBehavior();
    this.state.placeNightObjects();
    this.world.resetDoors();
    this.player.reset();
    this.perception = new Perception();
    this.brain = new MonsterBrain(this.state.monsterSpawn, deriveSeed(this.state.progress.seed, 'monster', 1, 1));
    this.renderer.syncFuses(this.state.fuses);
    this.input.sensitivity = this.state.settings.sensitivity;
    this.input.invertY = this.state.settings.invertY;
    this.audio.setVolume(this.state.settings.volume);
    this.screen = 'title';
    this.ui.showTitle(this.state);
  }

  private updateSettings(partial: Partial<GameSettings>): void {
    this.state.updateSettings(partial);
    this.input.sensitivity = this.state.settings.sensitivity;
    this.input.invertY = this.state.settings.invertY;
    this.audio.setVolume(this.state.settings.volume);
  }

  private die(): void {
    if (this.screen !== 'playing') return;
    // Record once and prepare the retry now; this also makes reload/title safe.
    this.state.restartNightAfterDeath();
    this.screen = 'dead';
    this.input.releaseLock();
    this.input.clear();
    this.audio.death();
    this.ui.showDeath(this.state);
  }

  private escape(): void {
    if (this.screen !== 'playing') return;
    const result = this.state.completeNight();
    this.input.releaseLock();
    this.input.clear();
    this.audio.escape();
    if (result.victory) {
      this.screen = 'victory';
      this.ui.showVictory(this.state);
    } else {
      this.screen = 'night_complete';
      this.ui.showNightComplete(this.state, result.adaptationsActivated ?? []);
    }
  }

  private frame = (time: number): void => {
    const dt = this.lastFrame === 0 ? 0 : Math.min(0.05, Math.max(0, (time - this.lastFrame) / 1000));
    this.lastFrame = time;
    this.visualTime += dt;
    this.cueCooldown = Math.max(0, this.cueCooldown - dt);

    if (this.input.consumePause() && this.screen === 'playing' && performance.now() - this.lastPauseAt > 250) {
      this.pause();
    }
    if (this.input.consumeDebug()) {
      this.updateSettings({ debug: !this.state.settings.debug });
      if (this.screen === 'playing') this.ui.showCue(this.state.settings.debug ? 'DEBUG OVERLAY ON' : 'DEBUG OVERLAY OFF');
    }
    if (this.screen === 'playing') this.updatePlaying(dt);

    const snapshot: RenderSnapshot = {
      playerPos: this.player.pos,
      playerYaw: this.player.yaw,
      playerPitch: this.player.pitch,
      hidden: this.player.hidden,
      hidingSpotId: this.player.hidingSpotId,
      bobOffset: this.player.bobOffset,
      monsterPos: this.brain.pos,
      monsterYaw: this.brain.yaw,
      monsterState: this.brain.state,
      fuses: this.state.fuses,
      elapsed: this.visualTime,
    };
    this.renderer.update(snapshot);
    requestAnimationFrame(this.frame);
  };

  private updatePlaying(dt: number): void {
    this.nightTime += dt;
    this.saveTimer += dt;
    if (this.saveTimer >= 5) {
      this.saveTimer = 0;
      this.state.persist();
    }
    const input = this.input.takeSnapshot();
    const events = this.player.update(
      dt,
      input,
      this.world,
      this.perception,
      this.state.profile,
      this.state.night,
      this.state.fuses,
      this.nightTime,
      (fuse) => {
        if (this.state.collectFuse(fuse.id)) {
          this.audio.fuse();
          this.ui.showCue(this.state.allFusesCollected
            ? 'ALL FUSES RECOVERED — RETURN TO THE EXIT BULKHEAD'
            : `FUSE RECOVERED — ${this.state.fusesCollected}/3`);
        }
      },
    );

    if (events.footstep) this.audio.footstep(events.footstep === 'sprint');
    if (events.doorToggled) this.audio.door();
    if (events.hidIn || events.leftHide) {
      this.audio.hide();
      this.ui.showCue(events.hidIn ? `HIDDEN IN ${events.hidIn.name.toUpperCase()} — STAY QUIET` : 'LEFT HIDING PLACE');
    }
    if (events.lockedExitHint && this.cueCooldown <= 0) {
      this.ui.showCue(`THE BULKHEAD IS LOCKED — ${this.state.fusesCollected}/3 FUSES RECOVERED`);
      this.cueCooldown = 2;
    }
    if (events.escapeRequested) {
      this.escape();
      return;
    }

    const monsterResult: MonsterTickResult = this.brain.update({
      dt,
      now: this.nightTime,
      night: this.state.night,
      player: { pos: this.player.pos, hidden: this.player.hidden, hidingSpotId: this.player.hidingSpotId },
      adaptations: this.state.activeAdaptations,
      perception: this.perception,
      world: this.world,
    });

    if (monsterResult.pendingDoorOpen) this.audio.door();
    if (monsterResult.startedChase) this.ui.showCue('IT SEES YOU — BREAK LINE OF SIGHT');
    if (monsterResult.hideWarning && this.cueCooldown <= 0) {
      this.audio.hideWarning();
      this.ui.showCue('SOMETHING IS INSPECTING YOUR HIDING PLACE…');
      this.cueCooldown = 2;
    }
    if (monsterResult.fooled) {
      this.state.recordFooled(monsterResult.fooled, this.state.night);
      this.ui.showCue(`IT WAS WRONG: ${monsterResult.fooled.text}`);
    }

    this.audio.update(dt, this.player.pos, this.brain.pos, this.player.yaw, this.brain.state, this.player.hidden);

    const closeAndVisible = !this.player.hidden
      && dist(this.player.pos, this.brain.pos) < 1.05
      && this.world.hasLineOfSight(this.player.pos, this.brain.pos);
    if (monsterResult.caughtHiddenPlayer || closeAndVisible) {
      this.die();
      return;
    }

    this.updateHUD(monsterResult);
  }

  private updateHUD(result: MonsterTickResult): void {
    const room = this.world.rooms.find((r) => r.id === this.player.currentRoom);
    const prompt = this.player.getInteractionPrompt(this.world, this.state.fuses);
    const hidingSpot = this.player.activeHideSpot;
    const topHiding = Object.entries(this.state.profile.hiding).sort((a, b) => b[1].weight - a[1].weight)[0];
    const topRoute = Object.entries(this.state.profile.transitions).sort((a, b) => b[1].weight - a[1].weight)[0];
    const adaptations = this.state.activeAdaptations.length > 0
      ? this.state.activeAdaptations.map((a) => `${a.id}${a.targetId ? `(${a.targetId})` : ''}`).join(', ')
      : 'none';
    const debug = [
      `STATE: ${result.state}`,
      `GOAL: ${result.goal}`,
      `MONSTER: ${this.brain.pos.x.toFixed(1)}, ${this.brain.pos.z.toFixed(1)}`,
      `LAST KNOWN: ${this.brain.lastKnownPos ? `${this.brain.lastKnownPos.x.toFixed(1)}, ${this.brain.lastKnownPos.z.toFixed(1)}` : 'none'}`,
      `SIGHT: ${result.visibility.reason} (${result.visibility.distance.toFixed(1)}m)`,
      `HEARD: ${result.heard ? `${result.heard.source} @ ${result.heard.pos.x.toFixed(1)}, ${result.heard.pos.z.toFixed(1)}` : 'nothing'}`,
      `ADAPTATIONS: ${adaptations}`,
      `TOP HIDING: ${topHiding ? `${topHiding[0]} ${topHiding[1].weight.toFixed(1)}` : 'none'}`,
      `TOP ROUTE: ${topRoute ? formatChokeName(topRoute[0]) : 'none'}`,
      `NOISE EVENTS: ${this.perception.events.length}`,
      `F3: toggle debug · settings.debug=${this.state.settings.debug}`,
    ].join('\n');
    this.ui.updateHUD({
      roomName: room?.name ?? this.player.currentRoom,
      prompt: prompt.text,
      promptAvailable: prompt.available,
      fusesCollected: this.state.fusesCollected,
      totalFuses: this.state.fuses.length,
      stamina: this.player.stamina,
      night: this.state.night,
      attempt: this.state.progress.attempt,
      hidden: this.player.hidden,
      hidingSpotName: hidingSpot?.name ?? '',
      sprinting: this.player.sprinting,
      debug,
      debugVisible: this.state.settings.debug,
      clickHint: !this.input.isLocked,
    });
  }
}

const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
const root = document.querySelector<HTMLElement>('#ui-root');
if (!canvas || !root) throw new Error('Game canvas or UI root is missing.');
try {
  new Game(canvas, root);
} catch (error) {
  root.innerHTML = `<section class="screen"><h1>UNABLE TO START</h1><p>${error instanceof Error ? error.message : 'WebGL could not be initialized.'}</p></section>`;
  console.error(error);
}
