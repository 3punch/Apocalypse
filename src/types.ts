// Shared pure data types. Nothing in this file depends on Three.js or the DOM.

export interface Vec2 {
  x: number;
  z: number;
}

export interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface WallBox extends AABB {
  /** Structural wall (true) or a door panel (false). */
  structural: boolean;
  doorId?: string;
}

export type RoomId =
  | 'generator'
  | 'north_corridor'
  | 'boiler'
  | 'west_hall'
  | 'atrium'
  | 'east_hall'
  | 'south_corridor'
  | 'exit_bay';

export interface RoomDef {
  id: RoomId;
  name: string;
  landmark: string;
  bounds: AABB;
  center: Vec2;
  ambientColor: number;
}

export interface DoorDef {
  id: string;
  name: string;
  /** Center of the door opening. */
  x: number;
  z: number;
  /** 'x' means the wall runs along X (door normal is Z); 'z' means wall runs along Z (normal is X). */
  axis: 'x' | 'z';
  width: number;
  /** Room on the negative side of the normal / first room. */
  roomA: RoomId;
  roomB: RoomId;
  startsOpen: boolean;
  isExit?: boolean;
}

export interface DoorRuntime {
  def: DoorDef;
  open: boolean;
  /** 0 = closed, 1 = fully open (authoritative for collision and LOS). */
  openAmount: number;
  /** Visual-only swing interpolation used by the renderer. */
  visualOpenAmount: number;
  box: WallBox;
}

export type HidingType = 'locker' | 'crate' | 'alcove';

export interface HidingSpot {
  id: string;
  name: string;
  type: HidingType;
  room: RoomId;
  pos: Vec2;
  /** Yaw (radians) facing out into the room, used for orientation and exit direction. */
  facing: number;
  /** Where the player steps when leaving the spot. */
  exitPos: Vec2;
}

export interface NavNode {
  id: string;
  pos: Vec2;
  room: RoomId;
  kind: 'center' | 'doorApproach' | 'landmark';
  hidingSpotId?: string;
}

export interface NavEdge {
  from: string;
  to: string;
  cost: number;
  /** Present when crossing a door opening. */
  doorId?: string;
}

export interface NoiseEvent {
  id: number;
  pos: Vec2;
  radius: number;
  time: number;
  source: 'walk' | 'sprint' | 'door' | 'hide' | 'fuse' | 'monster_door' | 'exit';
  /** True if created by the monster (ignored by the monster). */
  fromMonster: boolean;
}

export type MonsterState =
  | 'PATROL'
  | 'INVESTIGATE_SOUND'
  | 'CHASE'
  | 'SEARCH_LAST_KNOWN'
  | 'CHECK_HIDING_SPOTS'
  | 'PREDICT_INTERCEPT'
  | 'COOLDOWN_REPOSITION';

export type AdaptationId = 'favorite_hiding_spot' | 'route_prediction' | 'door_exit_preference' | 'thorough_patrol';

export interface ActiveAdaptation {
  id: AdaptationId;
  title: string;
  reason: string;
  /** Night this adaptation became active. */
  activatedOnNight: number;
  /** Evidence values at selection time (for the dashboard). */
  evidence: Record<string, number>;
  /** Optional target id: hiding spot / choke key / door id. */
  targetId?: string;
  /** Finite lifetime in seconds of active game time; once expired the monster moves on. */
  duration: number;
}

export interface HidingStat {
  entries: number;
  seconds: number;
  weight: number;
  lastNight: number;
}

export interface WeightedStat {
  count: number;
  weight: number;
  lastNight: number;
}

export interface NightRecord {
  night: number;
  deaths: number;
  escapes: number;
  hidingEntries: number;
  sprintSeconds: number;
  walkSeconds: number;
  doorsOpened: number;
  adaptationsActive: AdaptationId[];
}

export interface TimelineEntry {
  night: number;
  kind: 'adaptation' | 'fooled' | 'death' | 'escape' | 'reset';
  text: string;
}

export interface BehaviorProfile {
  version: 1;
  runId: string;
  createdAt: number;
  updatedAt: number;
  /** Total nights completed/escaped so far. */
  highestNightReached: number;
  hiding: Record<string, HidingStat>;
  hidingByType: Record<HidingType, WeightedStat>;
  /** Undirected room-to-room transitions, key "roomA>roomB" (sorted alphabetically). */
  transitions: Record<string, WeightedStat>;
  /** Noisy (sprinting) transitions on the same choke keys. */
  noisyTransitions: Record<string, WeightedStat>;
  doors: Record<string, WeightedStat>;
  exitApproaches: WeightedStat;
  sprintSeconds: number;
  walkSeconds: number;
  sprintBursts: number;
  nights: NightRecord[];
  adaptations: ActiveAdaptation[];
  timeline: TimelineEntry[];
}

export interface RunProgress {
  version: 1;
  runId: string;
  night: number;
  attempt: number;
  seed: number;
  stage: 'title' | 'playing' | 'night_complete' | 'victory';
  activeAdaptations: ActiveAdaptation[];
  fuseIds: string[];
  collectedFuses: string[];
}

export interface GameSettings {
  version: 1;
  sensitivity: number;
  volume: number;
  debug: boolean;
  invertY: boolean;
}

export interface FuseItem {
  id: string;
  pos: Vec2;
  room: RoomId;
  collected: boolean;
}

export interface GameNightResult {
  kind: 'death' | 'escape';
  night: number;
  reason?: string;
  adaptationsActivated?: ActiveAdaptation[];
  victory?: boolean;
}
