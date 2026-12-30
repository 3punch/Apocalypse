import { CONFIG } from '../config';
import type { ActiveAdaptation, AdaptationId, BehaviorProfile, HidingSpot } from '../types';
import type { World } from '../world/WorldMap';
import {
  formatChokeName,
  getFavoriteDoor,
  getFavoriteHidingSpot,
  getSprintTendency,
  getTopChoke,
  getTopNoisyChoke,
} from './BehaviorTracker';

export interface AdaptationCandidate {
  adaptation: ActiveAdaptation;
  priority: number;
}

/**
 * Pure, evidence-gated selection of adaptations for the upcoming night.
 * Never invents a habit: when no threshold is met, returns the mild
 * `thorough_patrol` improvement with no targeted prediction.
 */
export function selectAdaptations(
  profile: BehaviorProfile,
  world: World,
  nextNight: number,
): ActiveAdaptation[] {
  const candidates: AdaptationCandidate[] = [];

  const favHide = getFavoriteHidingSpot(profile, world.hidingSpots);
  if (favHide) {
    const spot = world.getHidingSpot(favHide.spotId)!;
    candidates.push({
      priority: 100 + favHide.weight * 10,
      adaptation: {
        id: 'favorite_hiding_spot',
        title: `Checks ${spot.name} first`,
        reason: `You used ${spot.name} ${favHide.entries} times (${Math.round(favHide.share * 100)}% of your hiding, ${Math.round(favHide.seconds)}s total). It now checks that spot early and lingers there.`,
        activatedOnNight: nextNight,
        targetId: spot.id,
        evidence: { entries: favHide.entries, weight: favHide.weight, share: favHide.share, seconds: favHide.seconds },
        duration: CONFIG.monster.baseHideCheckDuration + CONFIG.monster.favoriteHideCheckBonus,
      },
    });
  }

  const choke = getTopChoke(profile);
  if (choke) {
    const sprint = getSprintTendency(profile);
    const noisy = getTopNoisyChoke(profile);
    const noiseNote = noisy?.key === choke.key && sprint.hasEvidence
      ? ` Part of that route was noisy (${Math.round(sprint.ratio * 100)}% sprinting).`
      : '';
    candidates.push({
      priority: 80 + choke.weight * 10,
      adaptation: {
        id: 'route_prediction',
        title: `Intercepts ${formatChokeName(choke.key)}`,
        reason: `You crossed ${formatChokeName(choke.key)} ${choke.count} times (${Math.round(choke.share * 100)}% of your movement). It walks to that choke point to cut you off — it never teleports.${noiseNote}`,
        activatedOnNight: nextNight,
        targetId: choke.key,
        evidence: { count: choke.count, weight: choke.weight, share: choke.share, noisyWeight: choke.noisyWeight },
        duration: CONFIG.monster.interceptWaitDuration,
      },
    });
  }

  const door = getFavoriteDoor(profile);
  if (door) {
    const def = world.getDoor(door.doorId)?.def;
    candidates.push({
      priority: 60 + door.weight * 10,
      adaptation: {
        id: 'door_exit_preference',
        title: `Watches ${def?.name ?? door.doorId}`,
        reason: `You opened ${def?.name ?? door.doorId} ${door.count} times. It periodically investigates that door, then moves on.`,
        activatedOnNight: nextNight,
        targetId: door.doorId,
        evidence: { count: door.count, weight: door.weight },
        duration: CONFIG.monster.preferredDoorVisitDuration,
      },
    });
  } else if (profile.exitApproaches.count >= CONFIG.behavior.minExitApproaches) {
    candidates.push({
      priority: 55 + profile.exitApproaches.weight * 10,
      adaptation: {
        id: 'door_exit_preference',
        title: 'Watches the exit approach',
        reason: `You approached the exit bay ${profile.exitApproaches.count} times. It periodically checks that approach, then leaves.`,
        activatedOnNight: nextNight,
        targetId: 'approach_center_exit_bay',
        evidence: { count: profile.exitApproaches.count, weight: profile.exitApproaches.weight },
        duration: CONFIG.monster.preferredDoorVisitDuration,
      },
    });
  }

  if (candidates.length === 0) {
    // Mild, non-predictive improvement: no invented player habits.
    return [{
      id: 'thorough_patrol',
      title: 'Wider patrol sweep',
      reason: 'Not enough evidence of a habit yet. It simply patrols more thoroughly and listens a little closer.',
      activatedOnNight: nextNight,
      evidence: {},
      duration: 0,
    }];
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates
    .slice(0, CONFIG.behavior.maxAdaptationsPerNight)
    .map((c) => c.adaptation);
}

export function hasAdaptation(adaptations: readonly ActiveAdaptation[], id: AdaptationId): boolean {
  return adaptations.some((a) => a.id === id);
}

export function getAdaptation(
  adaptations: readonly ActiveAdaptation[],
  id: AdaptationId,
): ActiveAdaptation | undefined {
  return adaptations.find((a) => a.id === id);
}

/** Human-readable summary used by HUD/debug and the dashboard. */
export function describeAdaptation(ad: ActiveAdaptation, world: World): string {
  switch (ad.id) {
    case 'favorite_hiding_spot': {
      const spot: HidingSpot | undefined = world.getHidingSpot(ad.targetId ?? '');
      return `Prioritizes ${spot?.name ?? ad.targetId} (checks first, searches +${CONFIG.monster.favoriteHideCheckBonus.toFixed(1)}s)`;
    }
    case 'route_prediction':
      return `Walks to ${formatChokeName(ad.targetId ?? '')} to intercept (never teleports)`;
    case 'door_exit_preference':
      return `Investigates ${world.getDoor(ad.targetId ?? '')?.def.name ?? 'exit approach'} for a limited time`;
    case 'thorough_patrol':
      return 'Broader patrol + slightly better hearing (no player-specific prediction)';
  }
}
