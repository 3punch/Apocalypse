import { CONFIG } from '../config';
import { chokeKey } from '../world/WorldMap';
import type {
  BehaviorProfile,
  HidingSpot,
  HidingType,
  NightRecord,
  RoomId,
  TimelineEntry,
  WeightedStat,
} from '../types';
import { makeRunId } from './rng';

const B = CONFIG.behavior;

export function capWeight(w: number): number {
  return Math.min(B.weightCap, Math.round(w * 100) / 100);
}

function emptyWeighted(): WeightedStat {
  return { count: 0, weight: 0, lastNight: 0 };
}

export function createBehaviorProfile(runId = makeRunId(), now = Date.now()): BehaviorProfile {
  return {
    version: 1,
    runId,
    createdAt: now,
    updatedAt: now,
    highestNightReached: 1,
    hiding: {},
    hidingByType: { locker: emptyWeighted(), crate: emptyWeighted(), alcove: emptyWeighted() },
    transitions: {},
    noisyTransitions: {},
    doors: {},
    exitApproaches: emptyWeighted(),
    sprintSeconds: 0,
    walkSeconds: 0,
    sprintBursts: 0,
    nights: [],
    adaptations: [],
    timeline: [],
  };
}

export function ensureNightRecord(profile: BehaviorProfile, night: number): NightRecord {
  let record = profile.nights.find((n) => n.night === night);
  if (!record) {
    record = {
      night,
      deaths: 0,
      escapes: 0,
      hidingEntries: 0,
      sprintSeconds: 0,
      walkSeconds: 0,
      doorsOpened: 0,
      adaptationsActive: [],
    };
    profile.nights.push(record);
    profile.nights.sort((a, b) => a.night - b.night);
  }
  return record;
}

function addWeighted(store: Record<string, WeightedStat>, key: string, night: number, amount = 1): void {
  const stat = store[key] ?? emptyWeighted();
  stat.count += 1;
  stat.weight = capWeight(stat.weight + amount);
  stat.lastNight = night;
  store[key] = stat;
}

export function recordHidingEntry(
  profile: BehaviorProfile,
  spot: HidingSpot,
  night: number,
): void {
  const stat = profile.hiding[spot.id] ?? { entries: 0, seconds: 0, weight: 0, lastNight: 0 };
  stat.entries += 1;
  stat.weight = capWeight(stat.weight + 1);
  stat.lastNight = night;
  profile.hiding[spot.id] = stat;

  const typeStat = profile.hidingByType[spot.type] ?? emptyWeighted();
  typeStat.count += 1;
  typeStat.weight = capWeight(typeStat.weight + 1);
  typeStat.lastNight = night;
  profile.hidingByType[spot.type] = typeStat;

  ensureNightRecord(profile, night).hidingEntries += 1;
  profile.updatedAt = Date.now();
}

export function recordHidingTime(
  profile: BehaviorProfile,
  spotId: string,
  night: number,
  seconds: number,
): void {
  const stat = profile.hiding[spotId] ?? { entries: 0, seconds: 0, weight: 0, lastNight: 0 };
  stat.seconds += Math.max(0, seconds);
  stat.lastNight = night;
  profile.hiding[spotId] = stat;
  profile.updatedAt = Date.now();
}

export function recordTransition(
  profile: BehaviorProfile,
  from: RoomId,
  to: RoomId,
  night: number,
): void {
  if (from === to) return;
  const key = chokeKey(from, to);
  addWeighted(profile.transitions, key, night);
  profile.updatedAt = Date.now();
}

export function recordSprintBurst(profile: BehaviorProfile, _night: number): void {
  profile.sprintBursts += 1;
  profile.updatedAt = Date.now();
}

/** Called when the player sprints through a room-to-room transition. */
export function recordNoisyTransition(
  profile: BehaviorProfile,
  from: RoomId,
  to: RoomId,
  night: number,
): void {
  if (from === to) return;
  addWeighted(profile.noisyTransitions, chokeKey(from, to), night);
  profile.updatedAt = Date.now();
}

export function recordMovementTime(
  profile: BehaviorProfile,
  night: number,
  seconds: number,
  sprinting: boolean,
): void {
  if (seconds <= 0) return;
  if (sprinting) {
    profile.sprintSeconds += seconds;
    ensureNightRecord(profile, night).sprintSeconds += seconds;
  } else {
    profile.walkSeconds += seconds;
    ensureNightRecord(profile, night).walkSeconds += seconds;
  }
  profile.updatedAt = Date.now();
}

export function recordDoorOpen(
  profile: BehaviorProfile,
  doorId: string,
  night: number,
): void {
  addWeighted(profile.doors, doorId, night);
  ensureNightRecord(profile, night).doorsOpened += 1;
  profile.updatedAt = Date.now();
}

export function recordExitApproach(profile: BehaviorProfile, night: number): void {
  profile.exitApproaches.count += 1;
  profile.exitApproaches.weight = capWeight(profile.exitApproaches.weight + 1);
  profile.exitApproaches.lastNight = night;
  profile.updatedAt = Date.now();
}

export function recordNightResult(
  profile: BehaviorProfile,
  night: number,
  kind: 'death' | 'escape',
): void {
  const record = ensureNightRecord(profile, night);
  if (kind === 'death') record.deaths += 1;
  else record.escapes += 1;
  addTimeline(profile, night, kind, kind === 'death' ? `Caught on Night ${night}.` : `Escaped Night ${night}.`);
}

export function addTimeline(
  profile: BehaviorProfile,
  night: number,
  kind: TimelineEntry['kind'],
  text: string,
): void {
  profile.timeline.push({ night, kind, text });
  if (profile.timeline.length > B.timelineCap) {
    profile.timeline = profile.timeline.slice(-B.timelineCap);
  }
  profile.updatedAt = Date.now();
}

/** Apply recency decay to every weighted statistic at a night boundary. */
export function decayForNewNight(profile: BehaviorProfile, nextNight: number): BehaviorProfile {
  const factor = B.recencyDecay;
  const decayStore = (store: Record<string, WeightedStat>): void => {
    for (const key of Object.keys(store)) {
      const stat = store[key];
      stat.weight = capWeight(stat.weight * factor);
      if (stat.weight < 0.05) delete store[key];
    }
  };
  decayStore(profile.transitions);
  decayStore(profile.noisyTransitions);
  decayStore(profile.doors);
  decayStore(profile.hidingByType);
  profile.exitApproaches.weight = capWeight(profile.exitApproaches.weight * factor);

  for (const key of Object.keys(profile.hiding)) {
    const stat = profile.hiding[key];
    stat.weight = capWeight(stat.weight * factor);
  }

  profile.highestNightReached = Math.max(profile.highestNightReached, nextNight);
  profile.updatedAt = Date.now();
  return profile;
}

export interface HidingEvidence {
  spotId: string;
  entries: number;
  seconds: number;
  weight: number;
  share: number;
  meetsThreshold: boolean;
}

export function totalHidingWeight(profile: BehaviorProfile): number {
  return Object.values(profile.hiding).reduce((sum, s) => sum + s.weight, 0);
}

export function getHidingEvidence(profile: BehaviorProfile, spotId: string): HidingEvidence {
  const stat = profile.hiding[spotId] ?? { entries: 0, seconds: 0, weight: 0, lastNight: 0 };
  const total = totalHidingWeight(profile);
  const share = total > 0 ? stat.weight / total : 0;
  return {
    spotId,
    entries: stat.entries,
    seconds: stat.seconds,
    weight: capWeight(stat.weight),
    share,
    meetsThreshold:
      stat.entries >= B.minHidingEntries &&
      stat.weight >= B.minHidingWeight &&
      share >= B.minHidingShare,
  };
}

/** Strongest hiding habit meeting all evidence thresholds, or null. */
export function getFavoriteHidingSpot(
  profile: BehaviorProfile,
  spots: readonly HidingSpot[],
): HidingEvidence | null {
  let best: HidingEvidence | null = null;
  for (const spot of spots) {
    const ev = getHidingEvidence(profile, spot.id);
    if (!ev.meetsThreshold) continue;
    if (!best || ev.weight > best.weight || (ev.weight === best.weight && ev.entries > best.entries)) {
      best = ev;
    }
  }
  return best;
}

export interface ChokeEvidence {
  key: string;
  count: number;
  weight: number;
  share: number;
  meetsThreshold: boolean;
  noisyWeight: number;
}

export function getTopChoke(profile: BehaviorProfile): ChokeEvidence | null {
  const entries = Object.entries(profile.transitions);
  const total = entries.reduce((s, [, v]) => s + v.weight, 0);
  let best: ChokeEvidence | null = null;
  for (const [key, stat] of entries) {
    const share = total > 0 ? stat.weight / total : 0;
    const ev: ChokeEvidence = {
      key,
      count: stat.count,
      weight: capWeight(stat.weight),
      share,
      noisyWeight: profile.noisyTransitions[key]?.weight ?? 0,
      meetsThreshold:
        stat.count >= B.minChokeCount &&
        stat.weight >= B.minChokeWeight &&
        share >= B.minChokeShare,
    };
    if (!ev.meetsThreshold) continue;
    if (!best || ev.weight > best.weight) best = ev;
  }
  return best;
}

export interface DoorEvidence {
  doorId: string;
  count: number;
  weight: number;
  meetsThreshold: boolean;
}

export function getFavoriteDoor(profile: BehaviorProfile): DoorEvidence | null {
  let best: DoorEvidence | null = null;
  for (const [doorId, stat] of Object.entries(profile.doors)) {
    const ev: DoorEvidence = {
      doorId,
      count: stat.count,
      weight: capWeight(stat.weight),
      meetsThreshold: stat.count >= B.minDoorCount && stat.weight >= B.minDoorWeight,
    };
    if (!ev.meetsThreshold) continue;
    if (!best || ev.weight > best.weight) best = ev;
  }
  return best;
}

export function getSprintTendency(profile: BehaviorProfile): {
  ratio: number;
  sprintSeconds: number;
  walkSeconds: number;
  bursts: number;
  hasEvidence: boolean;
} {
  const total = profile.sprintSeconds + profile.walkSeconds;
  return {
    ratio: total > 0 ? profile.sprintSeconds / total : 0,
    sprintSeconds: profile.sprintSeconds,
    walkSeconds: profile.walkSeconds,
    bursts: profile.sprintBursts,
    hasEvidence: total >= 8,
  };
}

export function getTopNoisyChoke(profile: BehaviorProfile): ChokeEvidence | null {
  const entries = Object.entries(profile.noisyTransitions);
  if (entries.length === 0) return null;
  const total = entries.reduce((s, [, v]) => s + v.weight, 0);
  let bestKey = '';
  let bestWeight = 0;
  for (const [key, stat] of entries) {
    if (stat.weight > bestWeight) {
      bestWeight = stat.weight;
      bestKey = key;
    }
  }
  const base = profile.transitions[bestKey] ?? emptyWeighted();
  return {
    key: bestKey,
    count: base.count,
    weight: capWeight(bestWeight),
    share: total > 0 ? bestWeight / total : 0,
    noisyWeight: capWeight(bestWeight),
    meetsThreshold: bestWeight >= 1,
  };
}

export function formatChokeName(key: string): string {
  return key.split('>').map((s) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())).join(' ↔ ');
}

export function getHidingTypePreference(profile: BehaviorProfile): HidingType | null {
  let best: HidingType | null = null;
  let bestWeight = 0;
  for (const type of ['locker', 'crate', 'alcove'] as HidingType[]) {
    const w = profile.hidingByType[type]?.weight ?? 0;
    if (w > bestWeight) {
      bestWeight = w;
      best = type;
    }
  }
  return bestWeight >= 2 ? best : null;
}
