import { CONFIG } from '../config';
import { angleBetween, dist, moveCircleWithCollision, normalizeAngle } from './geometry';
import { SeededRandom } from './rng';
import type {
  ActiveAdaptation,
  AdaptationId,
  MonsterState,
  NoiseEvent,
  Vec2,
} from '../types';
import type { World } from '../world/WorldMap';
import { getAdaptation } from './AdaptationManager';
import type { Perception, VisibilityResult } from './Perception';

const M = CONFIG.monster;

export interface BrainPlayerView {
  pos: Vec2;
  hidden: boolean;
  hidingSpotId: string | null;
}

export interface BrainUpdateInput {
  dt: number;
  now: number;
  night: number;
  player: BrainPlayerView;
  adaptations: ActiveAdaptation[];
  perception: Perception;
  world: World;
}

export interface FoolEvent {
  adaptation: AdaptationId;
  text: string;
}

export interface MonsterTickResult {
  state: MonsterState;
  pendingDoorOpen: string | null;
  caughtHiddenPlayer: boolean;
  hideWarning: boolean;
  fooled: FoolEvent | null;
  startedChase: boolean;
  heard: NoiseEvent | null;
  visibility: VisibilityResult;
  goal: string;
}

/** Utility / finite-state monster AI. No rendering, no network, no omniscience. */
export class MonsterBrain {
  pos: Vec2;
  yaw = 0;
  state: MonsterState = 'PATROL';
  stateTime = 0;
  lastKnownPos: Vec2 | null = null;
  lastSeenTime = -100;
  lastHeardEventId = -1;
  failedGuesses = 0;
  successfulChecks = 0;

  private readonly rng: SeededRandom;
  private path: Vec2[] = [];
  private pathIndex = 0;
  private goalPos: Vec2 | null = null;
  private goalDescription = 'patrolling';
  private searchTimer = 0;
  private cooldownTimer = 0;
  private waitTimer = 0;
  private hideCheckQueue: string[] = [];
  private hideCheckIndex = 0;
  private hideSearchTimer = 0;
  private hideDetectTimer = 0;
  private currentHideSpotId: string | null = null;
  private knownHideSpotId: string | null = null;
  private knownHideSpotTime = -100;
  private doorPauseTimer = 0;
  private exitCampTimer = 0;
  private searchAnchor: Vec2 | null = null;
  private searchArrived = false;
  private lastFooledAt = -100;
  private fooledThisCycle = false;
  private adaptationUsedAt: Partial<Record<AdaptationId, number>> = {};
  private stuckTimer = 0;
  private lastPos: Vec2;
  private goalAdaptation: AdaptationId | null = null;
  private world: World | null = null;
  private lastPlayerHidden = false;

  constructor(startPos: Vec2, seed: number) {
    this.pos = { ...startPos };
    this.lastPos = { ...startPos };
    this.rng = new SeededRandom(seed);
  }

  get currentGoal(): string {
    return this.goalDescription;
  }

  get distanceToLastKnown(): number {
    return this.lastKnownPos ? dist(this.pos, this.lastKnownPos) : 0;
  }

  private speedForState(state: MonsterState, night: number): number {
    const bonus = Math.min(CONFIG.maxNights - 1, Math.max(0, night - 1)) * M.nightSpeedBonus;
    switch (state) {
      case 'CHASE': return M.chaseSpeed + bonus;
      case 'INVESTIGATE_SOUND': return M.investigateSpeed + bonus * 0.5;
      case 'PREDICT_INTERCEPT': return M.investigateSpeed + bonus * 0.5;
      case 'SEARCH_LAST_KNOWN':
      case 'CHECK_HIDING_SPOTS': return M.searchSpeed + bonus * 0.3;
      case 'COOLDOWN_REPOSITION': return M.patrolSpeed * 0.82;
      default: return M.patrolSpeed + bonus * 0.3;
    }
  }

  private hearingMultiplier(adaptations: ActiveAdaptation[], night: number): number {
    const thorough = getAdaptation(adaptations, 'thorough_patrol') ? 0.18 : 0;
    const nightBonus = Math.min(CONFIG.maxNights - 1, Math.max(0, night - 1)) * 0.04;
    return M.hearingBase + thorough + nightBonus;
  }

  private setState(next: MonsterState, goal: string): void {
    if (this.state !== next) {
      this.state = next;
      this.stateTime = 0;
    }
    this.goalDescription = goal;
  }

  private setDestination(
    target: Vec2,
    world: World,
    extraCost?: (nodeId: string) => number,
  ): void {
    this.goalPos = { ...target };
    const result = world.nav.findPath(this.pos, target, {
      closedDoorPenalty: 4.5,
      smooth: true,
      extraCost: extraCost ? (node) => extraCost(node.id) : undefined,
    });
    if (result && result.points.length > 1) {
      this.path = result.points;
      this.pathIndex = 1;
    } else {
      this.path = [{ ...target }];
      this.pathIndex = 0;
    }
  }

  private clearPath(): void {
    this.path = [];
    this.pathIndex = 0;
  }

  private atDestination(): boolean {
    if (this.path.length === 0) return this.goalPos ? dist(this.pos, this.goalPos) < 1.05 : true;
    return this.pathIndex >= this.path.length || dist(this.pos, this.path[this.path.length - 1]) < 1.05;
  }

  /** Main simulation step. `dt` is clamped by the caller. */
  update(input: BrainUpdateInput): MonsterTickResult {
    const { dt, now, night, player, adaptations, perception, world } = input;
    this.world = world;
    this.stateTime += dt;
    perception.prune(now);

    let pendingDoorOpen: string | null = null;
    let caughtHiddenPlayer = false;
    let hideWarning = false;
    let fooled: FoolEvent | null = null;
    let startedChase = false;
    let heard: NoiseEvent | null = null;

    // 1. Legitimate perception: line of sight + FOV (hidden players are never seen).
    const visibility = perception.canSee(this.pos, this.yaw, player.pos, world, player.hidden);
    if (visibility.visible) {
      if (this.state !== 'CHASE') startedChase = true;
      this.lastKnownPos = { ...player.pos };
      this.lastSeenTime = now;
      this.knownHideSpotId = null;
      this.setState('CHASE', 'visible player');
      this.setDestination(player.pos, world);
    } else {
      // 2. Hearing: noise events carry only their origin, never the player's position.
      const candidate = perception.loudestHeard(
        this.pos,
        now,
        world,
        this.hearingMultiplier(adaptations, night),
      );
      if (candidate && candidate.id !== this.lastHeardEventId) {
        heard = candidate;
        this.lastHeardEventId = candidate.id;
        // COOLDOWN_REPOSITION deliberately ignores noise so a wrong guess truly costs time.
        if (this.state !== 'CHASE' && this.state !== 'COOLDOWN_REPOSITION') {
          this.lastKnownPos = { ...candidate.pos };
          this.setState('INVESTIGATE_SOUND', `noise: ${candidate.source}`);
          this.setDestination(candidate.pos, world);
        }
      }
    }

    // 3. State logic
    switch (this.state) {
      case 'CHASE': {
        if (now - this.lastSeenTime > M.loseSightGrace) {
          if (player.hidden && this.knownHideSpotId && now - this.knownHideSpotTime < 8) {
            this.beginHidingCheck([this.knownHideSpotId], this.knownHideSpotId, world, adaptations);
          } else {
            this.beginSearch(world);
          }
        } else if (this.lastKnownPos) {
          // Refresh path only if LOS to target changed; avoids jitter.
          if (this.atDestination() || this.stateTime % 0.5 < dt) {
            this.setDestination(this.lastKnownPos, world);
          }
        }
        break;
      }

      case 'INVESTIGATE_SOUND': {
        if (this.atDestination()) {
          if (this.lastKnownPos && dist(this.pos, this.lastKnownPos) < 8) {
            this.beginSearch(world);
          } else if (this.tryLearnedBehavior(adaptations, now, world)) {
            // moved into learned state
          } else {
            this.beginCooldown(world, 'investigation ended', 2.2);
          }
        }
        break;
      }

      case 'SEARCH_LAST_KNOWN': {
        if (!this.searchArrived && this.searchAnchor && dist(this.pos, this.searchAnchor) < 2.0) {
          this.searchArrived = true;
        }
        if (this.searchArrived) {
          this.searchTimer -= dt;
          this.rotateYaw(dt * 0.9);
        }
        // Sweep slowly around the anchor point after reaching it.
        if (this.searchArrived && this.atDestination() && this.searchAnchor) {
          const node = world.nav.nearestVisibleNode(this.searchAnchor);
          const nearby = [...world.nav.nodes.values()].filter(
            (n) => dist(n.pos, this.searchAnchor!) < 7 && dist(n.pos, this.pos) > 1.5,
          );
          const pick = nearby.length > 0 ? this.rng.pick(nearby).pos : node.pos;
          this.setDestination(pick, world);
        }
        if (this.searchTimer <= 0 || (!this.searchArrived && this.stateTime > 20)) {
          if (!this.tryLearnedBehavior(adaptations, now, world)) {
            this.beginCooldown(world, 'search ended', 3.0);
          }
        }
        break;
      }

      case 'CHECK_HIDING_SPOTS': {
        const spotId = this.hideCheckQueue[this.hideCheckIndex];
        const spot = spotId ? world.getHidingSpot(spotId) : undefined;
        if (!spot) {
          this.finishHidingCheck(adaptations, now);
          break;
        }
        if (this.currentHideSpotId !== spotId) {
          this.currentHideSpotId = spotId;
          this.hideSearchTimer = this.durationForHideCheck(spotId, adaptations);
          this.hideDetectTimer = 0;
          this.setDestination(spot.pos, world);
          this.goalDescription = `checking ${spot.name}`;
        }

        // Look toward the spot as we approach / inspect it.
        this.turnToward(spot.pos, dt, 3.5);
        if (dist(this.pos, spot.pos) < 1.75) {
          // Keep approaching until inside the actual detection radius.
          if (dist(this.pos, spot.pos) < 1.15) this.clearPath();
          this.hideSearchTimer -= dt;
          if (player.hidden && player.hidingSpotId === spotId && dist(this.pos, spot.pos) <= M.hideDetectRange) {
            hideWarning = true;
            this.hideDetectTimer += dt;
            if (this.hideDetectTimer >= M.hideDetectDelay) {
              caughtHiddenPlayer = true;
              this.successfulChecks += 1;
              this.lastKnownPos = { ...player.pos };
              this.hideDetectTimer = 0;
              this.setState('CHASE', 'found you hiding');
              break;
            }
          }
          if (this.hideSearchTimer <= 0) {
            if (this.goalAdaptation === 'favorite_hiding_spot' && !this.fooledThisCycle) {
              this.fooledThisCycle = true;
              this.failedGuesses += 1;
              fooled = {
                adaptation: 'favorite_hiding_spot',
                text: `Checked ${spot.name} because of your old habit — you were not there.`,
              };
            }
            this.hideCheckIndex += 1;
            this.currentHideSpotId = null;
            if (this.hideCheckIndex >= this.hideCheckQueue.length) {
              fooled = this.finishHidingCheck(adaptations, now) ?? fooled;
            }
          }
        }
        break;
      }

      case 'PREDICT_INTERCEPT':
      case 'COOLDOWN_REPOSITION': {
        if (this.state === 'COOLDOWN_REPOSITION') {
          this.cooldownTimer -= dt;
          if (this.cooldownTimer <= 0) {
            this.beginPatrol(adaptations, world, now);
          }
        } else if (this.atDestination()) {
          // Waiting starts only after the monster has walked to the predicted location.
          this.waitTimer -= dt;
          this.rotateYaw(dt * 0.8);
          if (this.waitTimer <= 0) {
            this.failedGuesses += 1;
            fooled = {
              adaptation: this.goalAdaptation ?? 'route_prediction',
              text: this.goalAdaptation === 'door_exit_preference'
                ? 'Watched the preferred door — you used another route.'
                : 'Waited at the predicted choke point — you took another route.',
            };
            this.beginCooldown(world, 'prediction was wrong', M.failedPredictionCooldown);
          }
        }
        break;
      }

      case 'PATROL':
      default: {
        if (this.atDestination() || this.stateTime > 22) {
          // Learned habits bias periodic patrol decisions, never spawns or teleports.
          if (adaptations.length > 0 && this.rng.next() < 0.5 &&
              this.tryLearnedBehavior(adaptations, now, world)) {
            break;
          }
          this.beginPatrol(adaptations, world, now);
        }
        break;
      }
    }

    // 4. Anti-exit-camp guard: never linger indefinitely by the exit.
    if (world.roomAt(this.pos) === 'exit_bay') {
      this.exitCampTimer += dt;
      if (this.exitCampTimer > M.maxExitCampTime && this.state !== 'CHASE') {
        this.exitCampTimer = 0;
        this.goalAdaptation = null;
        const far = this.rng.pick([world.nav.getNode('center_generator'), world.nav.getNode('center_boiler'), world.nav.getNode('center_north_corridor')]);
        if (far) {
          this.setState('COOLDOWN_REPOSITION', 'leaving exit bay');
          this.cooldownTimer = 2.0;
          this.setDestination(far.pos, world);
        }
      }
    } else {
      this.exitCampTimer = 0;
    }

    // 5. Movement along path + door opening.
    const speed = this.speedForState(this.state, night);
    if (this.doorPauseTimer > 0) {
      this.doorPauseTimer -= dt;
    } else if (this.path.length > 0 && this.pathIndex < this.path.length) {
      const waypoint = this.path[this.pathIndex];
      if (dist(this.pos, waypoint) < 0.5) {
        this.pathIndex += 1;
      } else {
        const doorId = this.findBlockingDoorAhead(this.pos, waypoint, world);
        if (doorId) {
          const door = world.getDoor(doorId)!;
          world.setDoorOpen(doorId, true);
          this.doorPauseTimer = M.doorOpenDelay;
          pendingDoorOpen = doorId;
          perception.emit({ ...door.def }, CONFIG.player.doorNoiseRadius * 0.8, now, 'monster_door', true);
          // Recompute path now that the door is open.
          if (this.goalPos) this.setDestination(this.goalPos, world);
        } else {
          const angle = angleBetween(this.pos, waypoint);
          const step = Math.min(dist(this.pos, waypoint), speed * dt);
          const delta = { x: Math.sin(angle) * step, z: Math.cos(angle) * step };
          const moved = moveCircleWithCollision(this.pos, delta, M.radius, world.getSolidBoxes());
          this.pos = moved;
          this.turnToward(waypoint, dt, 7.0);
        }
      }
    }

    // Anti-stuck detection
    if (dt > 0) {
      const moved = dist(this.pos, this.lastPos);
      if (moved < speed * dt * 0.2 && this.path.length > 0 && this.pathIndex < this.path.length) {
        this.stuckTimer += dt;
        if (this.stuckTimer > 0.9) {
          this.stuckTimer = 0;
          if (this.goalPos) this.setDestination(this.goalPos, world);
        }
      } else {
        this.stuckTimer = 0;
      }
    }
    this.lastPos = { ...this.pos };

    // If the player enters a hiding spot in direct view, that is legitimate knowledge.
    // Perception.canSee intentionally reports hidden players as invisible, so use a separate LOS check.
    if (player.hidden && !this.lastPlayerHidden && player.hidingSpotId
        && dist(this.pos, player.pos) < M.sightRange && world.hasLineOfSight(this.pos, player.pos)) {
      this.knownHideSpotId = player.hidingSpotId;
      this.knownHideSpotTime = now;
    }
    this.lastPlayerHidden = player.hidden;

    if (fooled && now - this.lastFooledAt > 2) {
      this.lastFooledAt = now;
    } else if (fooled) {
      fooled = null; // avoid duplicate fool events in quick succession
    }

    return {
      state: this.state,
      pendingDoorOpen,
      caughtHiddenPlayer,
      hideWarning,
      fooled,
      startedChase,
      heard,
      visibility,
      goal: this.goalDescription,
    };
  }

  private turnToward(target: Vec2, dt: number, rate: number): void {
    const desired = angleBetween(this.pos, target);
    const diff = normalizeAngle(desired - this.yaw);
    this.yaw = normalizeAngle(this.yaw + Math.max(-rate * dt, Math.min(rate * dt, diff)));
  }

  private rotateYaw(amount: number): void {
    this.yaw = normalizeAngle(this.yaw + amount);
  }

  private findBlockingDoorAhead(pos: Vec2, waypoint: Vec2, world: World): string | null {
    const dirX = waypoint.x - pos.x;
    const dirZ = waypoint.z - pos.z;
    const len = Math.hypot(dirX, dirZ) || 1;
    for (const door of world.doors.values()) {
      if (door.open || door.def.isExit) continue;
      const d = dist(pos, door.def);
      if (d > 1.55) continue;
      const dot = ((door.def.x - pos.x) * dirX + (door.def.z - pos.z) * dirZ) / (len * d || 1);
      if (dot > 0.25) return door.def.id;
    }
    return null;
  }

  private beginSearch(world: World): void {
    const anchor = this.lastKnownPos ? { ...this.lastKnownPos } : { ...this.pos };
    this.searchAnchor = anchor;
    this.searchArrived = false;
    this.searchTimer = M.searchDuration;
    this.goalAdaptation = null;
    this.setState('SEARCH_LAST_KNOWN', 'searching last known location');
    this.setDestination(anchor, world);
  }

  private beginCooldown(world: World, reason: string, duration: number): void {
    this.goalAdaptation = null;
    this.cooldownTimer = duration;
    this.setState('COOLDOWN_REPOSITION', reason);
    const candidates = [...world.nav.nodes.values()].filter((n) => dist(n.pos, this.pos) > 13);
    const dest = candidates.length > 0 ? this.rng.pick(candidates).pos : world.rooms[0].center;
    this.setDestination(dest, world);
  }

  private durationForHideCheck(spotId: string, adaptations: ActiveAdaptation[]): number {
    const fav = getAdaptation(adaptations, 'favorite_hiding_spot');
    const thorough = getAdaptation(adaptations, 'thorough_patrol') ? 0.4 : 0;
    return M.baseHideCheckDuration + thorough + (fav?.targetId === spotId ? M.favoriteHideCheckBonus : 0);
  }

  private beginHidingCheck(
    queue: string[],
    _knownSpot: string,
    world: World,
    adaptations: ActiveAdaptation[],
  ): void {
    this.hideCheckQueue = queue;
    this.hideCheckIndex = 0;
    this.currentHideSpotId = null;
    this.goalAdaptation = getAdaptation(adaptations, 'favorite_hiding_spot') ? 'favorite_hiding_spot' : null;
    this.fooledThisCycle = false;
    this.setState('CHECK_HIDING_SPOTS', 'checking hiding spots');
    this.setDestination(world.getHidingSpot(queue[0])?.pos ?? this.pos, world);
  }

  private finishHidingCheck(adaptations: ActiveAdaptation[], now: number): FoolEvent | null {
    this.currentHideSpotId = null;
    const fav = getAdaptation(adaptations, 'favorite_hiding_spot');
    let result: FoolEvent | null = null;
    if (this.goalAdaptation === 'favorite_hiding_spot' && !this.fooledThisCycle) {
      this.fooledThisCycle = true;
      this.failedGuesses += 1;
      const spot = fav?.targetId
        ? (this.world?.getHidingSpot(fav.targetId)?.name ?? fav.targetId)
        : 'your favorite hiding spot';
      result = {
        adaptation: 'favorite_hiding_spot',
        text: `Checked ${spot} first because of your old habit — you were not there.`,
      };
    }
    if (this.world) this.beginCooldown(this.world, 'hide check ended', M.failedPredictionCooldown);
    void now;
    return result;
  }

  /** Try one evidence-based behavior. Returns true if a new state was entered. */
  private tryLearnedBehavior(adaptations: ActiveAdaptation[], now: number, world: World): boolean {
    const cooldown = 22; // prevents spamming the same prediction back-to-back
    const fav = getAdaptation(adaptations, 'favorite_hiding_spot');
    if (fav?.targetId && (this.adaptationUsedAt[fav.id] ?? -100) + cooldown <= now) {
      this.adaptationUsedAt[fav.id] = now;
      const queue = this.buildHideCheckQueue(fav.targetId, world);
      this.beginHidingCheck(queue, fav.targetId, world, adaptations);
      return true;
    }
    const route = getAdaptation(adaptations, 'route_prediction');
    if (route?.targetId && (this.adaptationUsedAt[route.id] ?? -100) + cooldown <= now) {
      this.adaptationUsedAt[route.id] = now;
      const target = this.chokeTarget(route.targetId, world);
      if (target) {
        this.goalAdaptation = 'route_prediction';
        this.waitTimer = M.interceptWaitDuration;
        this.setState('PREDICT_INTERCEPT', `intercepting ${route.targetId}`);
        this.setDestination(target, world);
        return true;
      }
    }
    const door = getAdaptation(adaptations, 'door_exit_preference');
    if (door?.targetId && (this.adaptationUsedAt[door.id] ?? -100) + cooldown <= now) {
      this.adaptationUsedAt[door.id] = now;
      const target = this.doorTarget(door.targetId, world);
      if (target) {
        this.goalAdaptation = 'door_exit_preference';
        this.waitTimer = M.preferredDoorVisitDuration;
        this.setState('PREDICT_INTERCEPT', `watching ${door.targetId}`);
        this.setDestination(target, world);
        return true;
      }
    }
    return false;
  }

  private buildHideCheckQueue(favoriteId: string, world: World): string[] {
    const others = world.hidingSpots
      .filter((s) => s.id !== favoriteId)
      .sort((a, b) => dist(this.pos, a.pos) - dist(this.pos, b.pos))
      .slice(0, 2)
      .map((s) => s.id);
    return [favoriteId, ...others];
  }

  private chokeTarget(key: string, world: World): Vec2 | null {
    const [a, b] = key.split('>');
    if (!a || !b) return null;
    const doors = [...world.doors.values()].filter(
      (d) => (d.def.roomA === a && d.def.roomB === b) || (d.def.roomA === b && d.def.roomB === a),
    );
    if (doors.length > 0) {
      doors.sort((x, y) => dist(this.pos, x.def) - dist(this.pos, y.def));
      const approaches = world.nav.getDoorApproaches(doors[0].def.id);
      if (approaches.length > 0) {
        approaches.sort((x, y) => dist(this.pos, x.pos) - dist(this.pos, y.pos));
        return approaches[0].pos;
      }
      return { ...doors[0].def };
    }
    const ra = world.rooms.find((r) => r.id === a);
    const rb = world.rooms.find((r) => r.id === b);
    if (!ra || !rb) return null;
    return { x: (ra.center.x + rb.center.x) / 2, z: (ra.center.z + rb.center.z) / 2 };
  }

  private doorTarget(targetId: string, world: World): Vec2 | null {
    if (targetId === 'approach_center_exit_bay') {
      return { ...world.nav.getNode('center_exit_bay')!.pos };
    }
    const approaches = world.nav.getDoorApproaches(targetId);
    if (approaches.length > 0) {
      approaches.sort((x, y) => dist(this.pos, x.pos) - dist(this.pos, y.pos));
      return approaches[0].pos;
    }
    const door = world.getDoor(targetId);
    return door ? { ...door.def } : null;
  }

  private beginPatrol(adaptations: ActiveAdaptation[], world: World, now: number): void {
    const fav = getAdaptation(adaptations, 'favorite_hiding_spot');
    const door = getAdaptation(adaptations, 'door_exit_preference');
    const pool = [...world.nav.nodes.values()].filter(
      (n) => n.kind === 'center' || n.kind === 'doorApproach',
    );

    let target: Vec2 | null = null;
    // Learned biases influence where patrol goes — but only with finite visits and never spawn-camping.
    if (fav?.targetId && this.rng.next() < 0.45) {
      const spot = world.getHidingSpot(fav.targetId);
      if (spot) target = spot.pos;
    } else if (door?.targetId && this.rng.next() < 0.3) {
      target = this.doorTarget(door.targetId, world);
    }

    if (!target || dist(this.pos, target) < 2.5) {
      let candidates = pool.filter((n) => dist(n.pos, this.pos) > 8);
      if (candidates.length === 0) candidates = pool;
      // Slight bias toward unexplored rooms during thorough_patrol.
      target = this.rng.pick(candidates).pos;
    }

    this.goalAdaptation = null;
    this.setState('PATROL', 'patrolling');
    this.setDestination(target, world);
    this.stateTime = 0;
    void now;
  }
}
