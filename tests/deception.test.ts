import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { createBehaviorProfile, decayForNewNight, recordHidingEntry, recordHidingTime, recordTransition } from '../src/core/BehaviorTracker';
import { selectAdaptations } from '../src/core/AdaptationManager';
import { MonsterBrain } from '../src/core/MonsterBrain';
import { Perception } from '../src/core/Perception';
import { dist } from '../src/core/geometry';
import { World } from '../src/world/WorldMap';
import type { BrainPlayerView } from '../src/core/MonsterBrain';

const world = new World();
const locker = world.getHidingSpot('locker_west')!;
const safePlayer: BrainPlayerView = { pos: { x: 0, z: 14 }, hidden: false, hidingSpotId: null };

interface SimResult {
  brain: MonsterBrain;
  fooledCount: number;
  visitsToFavorite: number;
  timeNearFavorite: number;
  cooldownSeconds: number;
  maxStep: number;
  statesVisited: Set<string>;
}

function simulate(adaptations: ReturnType<typeof selectAdaptations>, duration = 110, seed = 4242): SimResult {
  const brain = new MonsterBrain({ x: -16, z: -12 }, seed);
  const perception = new Perception();
  const dt = 0.1;
  let now = 0;
  let fooledCount = 0;
  let visitsToFavorite = 0;
  let timeNearFavorite = 0;
  let cooldownSeconds = 0;
  let maxStep = 0;
  let wasNear = false;
  const statesVisited = new Set<string>();

  for (let i = 0; i < duration / dt; i++) {
    const prev = { ...brain.pos };
    const tick = brain.update({ dt, now, night: 2, player: safePlayer, adaptations, perception, world });
    now += dt;
    maxStep = Math.max(maxStep, dist(prev, brain.pos));
    statesVisited.add(tick.state);
    if (tick.fooled) fooledCount += 1;
    if (tick.state === 'COOLDOWN_REPOSITION') cooldownSeconds += dt;
    const near = dist(brain.pos, locker.pos) < 2.5;
    if (near && !wasNear) visitsToFavorite += 1;
    if (near) timeNearFavorite += dt;
    wasNear = near;
  }
  return { brain, fooledCount, visitsToFavorite, timeNearFavorite, cooldownSeconds, maxStep, statesVisited };
}

describe('Deliberate deception and outdated assumptions', () => {
  it('learns a locker habit, acts on it next night, and loses time when the player avoids it', () => {
    // Night 1: player always uses locker_west.
    const profile = createBehaviorProfile();
    for (let i = 0; i < 5; i++) {
      recordHidingEntry(profile, locker, 1);
      recordHidingTime(profile, locker.id, 1, 6);
    }

    decayForNewNight(profile, 2);
    const adaptations = selectAdaptations(profile, world, 2);
    expect(adaptations.some((a) => a.id === 'favorite_hiding_spot' && a.targetId === locker.id)).toBe(true);

    // Night 2: player never uses it. Control run has no learned adaptations.
    const learned = simulate(adaptations);
    const control = simulate([]);

    expect(learned.statesVisited.has('CHECK_HIDING_SPOTS')).toBe(true);
    expect(learned.visitsToFavorite).toBeGreaterThan(0);
    expect(learned.fooledCount).toBeGreaterThan(0);
    expect(learned.cooldownSeconds).toBeGreaterThan(CONFIG.monster.failedPredictionCooldown * 0.8);
    expect(learned.timeNearFavorite).toBeGreaterThan(control.timeNearFavorite + 2);

    // No teleporting: every step respects the fastest possible speed.
    expect(learned.maxStep).toBeLessThanOrEqual(CONFIG.monster.chaseSpeed * 0.1 + 0.02);
  });

  it('actually catches a player who keeps using the favored hiding spot', () => {
    const profile = createBehaviorProfile();
    for (let i = 0; i < 5; i++) recordHidingEntry(profile, locker, 1);
    const adaptations = selectAdaptations(profile, world, 2);

    const brain = new MonsterBrain({ x: -16, z: -12 }, 999);
    const perception = new Perception();
    const hidingPlayer: BrainPlayerView = {
      pos: { ...locker.pos }, hidden: true, hidingSpotId: locker.id,
    };
    let caught = false;
    let warning = false;
    for (let i = 0; i < 1200; i++) {
      const tick = brain.update({
        dt: 0.1, now: i * 0.1, night: 2, player: hidingPlayer, adaptations, perception, world,
      });
      if (tick.hideWarning) warning = true;
      if (tick.caughtHiddenPlayer) { caught = true; break; }
    }
    expect(warning).toBe(true); // readable warning before discovery
    expect(caught).toBe(true);
  });

  it('never teleports to a predicted choke point', () => {
    const profile = createBehaviorProfile();
    for (let i = 0; i < 6; i++) recordTransition(profile, 'atrium', 'west_hall', 1);
    const adaptations = selectAdaptations(profile, world, 2);
    const brain = new MonsterBrain({ x: -16, z: -12 }, 77);
    const perception = new Perception();
    let maxStep = 0;
    for (let i = 0; i < 300; i++) {
      const prev = { ...brain.pos };
      brain.update({ dt: 0.1, now: i * 0.1, night: 2, player: safePlayer, adaptations, perception, world });
      maxStep = Math.max(maxStep, dist(prev, brain.pos));
    }
    expect(maxStep).toBeLessThanOrEqual(CONFIG.monster.chaseSpeed * 0.1 + 0.02);
  });
});
