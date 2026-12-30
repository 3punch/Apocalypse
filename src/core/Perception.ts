import { CONFIG } from '../config';
import { angleBetween, angleDiff, dist } from './geometry';
import type { NoiseEvent, Vec2 } from '../types';
import type { World } from '../world/WorldMap';

const M = CONFIG.monster;

export interface VisibilityResult {
  visible: boolean;
  distance: number;
  inFov: boolean;
  clearLine: boolean;
  reason: string;
}

export class Perception {
  private nextId = 1;
  readonly events: NoiseEvent[] = [];

  emit(
    pos: Vec2,
    radius: number,
    time: number,
    source: NoiseEvent['source'],
    fromMonster = false,
  ): NoiseEvent {
    const event: NoiseEvent = {
      id: this.nextId++,
      pos: { x: pos.x, z: pos.z },
      radius,
      time,
      source,
      fromMonster,
    };
    this.events.push(event);
    if (this.events.length > 64) this.events.splice(0, this.events.length - 64);
    return event;
  }

  prune(now: number, maxAge = 6): void {
    while (this.events.length > 0 && now - this.events[0].time > maxAge) {
      this.events.shift();
    }
  }

  /** Newest noise event the monster can legitimately hear. Does not reveal player position. */
  loudestHeard(
    monsterPos: Vec2,
    now: number,
    world: World,
    hearingMultiplier: number = M.hearingBase,
    maxAge = 3.2,
  ): NoiseEvent | null {
    let best: NoiseEvent | null = null;
    let bestScore = -1;
    for (const ev of this.events) {
      if (ev.fromMonster) continue;
      const age = now - ev.time;
      if (age < 0 || age > maxAge) continue;
      const distance = dist(monsterPos, ev.pos);
      const muffled = !world.hasLineOfSight(monsterPos, ev.pos);
      const effectiveRadius = ev.radius * hearingMultiplier * (muffled ? M.hearingThroughWallFactor : 1);
      if (distance > effectiveRadius) continue;
      // Prefer recent and relatively loud events.
      const score = (1 - age / maxAge) * 2 + (1 - distance / Math.max(effectiveRadius, 0.1));
      if (score > bestScore) {
        bestScore = score;
        best = ev;
      }
    }
    return best;
  }

  canSee(
    monsterPos: Vec2,
    monsterYaw: number,
    targetPos: Vec2,
    world: World,
    hidden = false,
  ): VisibilityResult {
    if (hidden) {
      return { visible: false, distance: dist(monsterPos, targetPos), inFov: false, clearLine: false, reason: 'hidden' };
    }
    const distance = dist(monsterPos, targetPos);
    const clearLine = world.hasLineOfSight(monsterPos, targetPos);
    const angle = angleBetween(monsterPos, targetPos);
    const inFov = angleDiff(angle, monsterYaw) <= (M.fovDegrees * Math.PI) / 360;
    const visible = clearLine && (distance <= M.closeSightRange || (distance <= M.sightRange && inFov));
    return {
      visible,
      distance,
      inFov,
      clearLine,
      reason: !clearLine ? 'occluded' : !inFov && distance > M.closeSightRange ? 'outside_fov' : visible ? 'seen' : 'too_far',
    };
  }
}
