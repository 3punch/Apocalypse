/**
 * Central tunable configuration. All learning, perception and movement numbers
 * live here so the behavior system stays legible and easy to tune.
 */
export const CONFIG = {
  storagePrefix: 'dont-let-it-learn:v1:',
  maxNights: 3,

  player: {
    walkSpeed: 3.15,
    sprintSpeed: 5.35,
    radius: 0.36,
    eyeHeight: 1.62,
    mouseSensitivityBase: 0.0022,
    interactRange: 2.35,
    hideRange: 2.0,
    walkNoiseRadius: 2.6,
    sprintNoiseRadius: 8.0,
    doorNoiseRadius: 7.0,
    hideNoiseRadius: 3.2,
    fuseNoiseRadius: 5.0,
    noiseIntervalWalk: 0.62,
    noiseIntervalSprint: 0.34,
    staminaDrain: 0.28,
    staminaRecover: 0.19,
    staminaMinToSprint: 0.12,
  },

  monster: {
    radius: 0.44,
    height: 2.15,
    patrolSpeed: 2.05,
    investigateSpeed: 2.8,
    chaseSpeed: 4.55,
    searchSpeed: 2.2,
    /** Small, capped per-night speed increase so difficulty never grows without limit. */
    nightSpeedBonus: 0.14,
    sightRange: 14.5,
    /** Close proximity awareness regardless of FOV, still requires LOS. */
    closeSightRange: 2.6,
    fovDegrees: 105,
    hearingBase: 1.0,
    hearingThroughWallFactor: 0.78,
    doorOpenDelay: 0.7,
    /** Time spent looking around the last known player position. */
    searchDuration: 6.5,
    /** Time spent checking a single hiding spot when no specific evidence exists. */
    baseHideCheckDuration: 1.6,
    /** Extra search time at the learned favorite hiding spot. */
    favoriteHideCheckBonus: 2.6,
    /** Time wasted after an adaptation-driven guess fails. */
    failedPredictionCooldown: 5.5,
    /** Time waiting at a predicted choke point / preferred door. */
    interceptWaitDuration: 4.5,
    preferredDoorVisitDuration: 6.0,
    /** Maximum uninterrupted time in the exit bay before it leaves. */
    maxExitCampTime: 7.0,
    /** Distance at which it can detect a hidden player during an active spot check. */
    hideDetectRange: 1.35,
    /** How long it inspects a hiding spot before discovering an occupant. */
    hideDetectDelay: 1.35,
    /** Loses sight after this long without LOS during a chase. */
    loseSightGrace: 1.25,
    minSpawnPathDistance: 28,
    minSpawnEuclidean: 20,
  },

  behavior: {
    /** Each night boundary multiplies all evidence weights by this factor. */
    recencyDecay: 0.72,
    /** Hard cap on any single accumulated weight so nothing dominates forever. */
    weightCap: 12,
    /** Minimum samples/weight needed to claim evidence of a habit. */
    minHidingEntries: 3,
    minHidingWeight: 2.0,
    minHidingShare: 0.42,
    minChokeWeight: 3.0,
    minChokeCount: 3,
    minChokeShare: 0.28,
    minDoorWeight: 2.0,
    minDoorCount: 2,
    minExitApproaches: 2,
    /** Maximum adaptations active in a single night. */
    maxAdaptationsPerNight: 2,
    timelineCap: 60,
  },

  audio: {
    heartbeatDistance: 11,
  },
} as const;
