import { segmentAABBEntry } from '../core/geometry';
import type {
  AABB,
  DoorDef,
  DoorRuntime,
  HidingSpot,
  RoomDef,
  RoomId,
  Vec2,
  WallBox,
} from '../types';
import { NavGraph } from './NavGraph';

const WALL_HALF = 0.18;

interface DoorSpec {
  id: string;
  name: string;
  t: number;
  width?: number;
  startsOpen?: boolean;
  isExit?: boolean;
}

interface WallRun {
  axis: 'x' | 'z';
  /** Fixed coordinate: z for axis 'x', x for axis 'z'. */
  fixed: number;
  start: number;
  end: number;
  doors?: DoorSpec[];
}

const WALL_RUNS: WallRun[] = [
  // Outer perimeter
  { axis: 'x', fixed: -18, start: -22, end: 22 },
  { axis: 'z', fixed: 22, start: -18, end: 10 },
  { axis: 'x', fixed: 10, start: 10, end: 22 },
  { axis: 'z', fixed: 10, start: 10, end: 18 },
  { axis: 'x', fixed: 18, start: -10, end: 10, doors: [{ id: 'd_exit', name: 'Exit Bulkhead', t: 0, width: 3.0, isExit: true }] },
  { axis: 'z', fixed: -10, start: 10, end: 18 },
  { axis: 'x', fixed: 10, start: -22, end: -10 },
  { axis: 'z', fixed: -22, start: -18, end: 10 },
  // Generator / boiler exterior shoulders
  { axis: 'z', fixed: -10, start: -18, end: -14 },
  { axis: 'z', fixed: 10, start: -18, end: -14 },
  // Generator <-> west hall, boiler <-> east hall
  { axis: 'x', fixed: -6, start: -22, end: -10, doors: [{ id: 'd_gen_west', name: 'Generator West Door', t: -16 }] },
  { axis: 'x', fixed: -6, start: 10, end: 22, doors: [{ id: 'd_boil_east', name: 'Boiler East Door', t: 16 }] },
  // Generator / boiler <-> atrium
  { axis: 'z', fixed: -10, start: -10, end: -6, doors: [{ id: 'd_gen_atrium', name: 'Generator Relay Door', t: -8, width: 2.4 }] },
  { axis: 'z', fixed: 10, start: -10, end: -6, doors: [{ id: 'd_boil_atrium', name: 'Boiler Relay Door', t: -8, width: 2.4 }] },
  // Generator / boiler <-> north corridor
  { axis: 'z', fixed: -10, start: -14, end: -10, doors: [{ id: 'd_gen_north', name: 'North Generator Door', t: -12, width: 2.4 }] },
  { axis: 'z', fixed: 10, start: -14, end: -10, doors: [{ id: 'd_boil_north', name: 'North Boiler Door', t: -12, width: 2.4 }] },
  // North corridor <-> atrium
  { axis: 'x', fixed: -10, start: -10, end: 10, doors: [{ id: 'd_north_atrium', name: 'North Atrium Door', t: 0, width: 3.0, startsOpen: true }] },
  // West / east hall <-> atrium (two doors each = loop)
  {
    axis: 'z', fixed: -10, start: -6, end: 6,
    doors: [
      { id: 'd_west_atrium_n', name: 'West Hall North Door', t: -2.5, startsOpen: true },
      { id: 'd_west_atrium_s', name: 'West Hall South Door', t: 2.5 },
    ],
  },
  {
    axis: 'z', fixed: 10, start: -6, end: 6,
    doors: [
      { id: 'd_east_atrium_n', name: 'East Hall North Door', t: -2.5 },
      { id: 'd_east_atrium_s', name: 'East Hall South Door', t: 2.5, startsOpen: true },
    ],
  },
  // West / east hall <-> south corridor
  { axis: 'z', fixed: -10, start: 6, end: 10, doors: [{ id: 'd_west_south', name: 'West Service Door', t: 8 }] },
  { axis: 'z', fixed: 10, start: 6, end: 10, doors: [{ id: 'd_east_south', name: 'East Service Door', t: 8 }] },
  // Atrium <-> south corridor
  { axis: 'x', fixed: 6, start: -10, end: 10, doors: [{ id: 'd_atrium_south', name: 'Atrium South Door', t: 0, width: 3.0, startsOpen: true }] },
  // South corridor <-> exit bay (two doors)
  {
    axis: 'x', fixed: 10, start: -10, end: 10,
    doors: [
      { id: 'd_exit_w', name: 'West Exit Door', t: -5 },
      { id: 'd_exit_e', name: 'East Exit Door', t: 5 },
    ],
  },
];

export const ROOMS: RoomDef[] = [
  { id: 'generator', name: 'Generator Room', landmark: 'Generator Bank', bounds: { minX: -22, maxX: -10, minZ: -18, maxZ: -6 }, center: { x: -16, z: -12 }, ambientColor: 0x2a3430 },
  { id: 'north_corridor', name: 'North Conduit', landmark: 'Cooling Vents', bounds: { minX: -10, maxX: 10, minZ: -14, maxZ: -10 }, center: { x: 0, z: -12 }, ambientColor: 0x263038 },
  { id: 'boiler', name: 'Boiler Room', landmark: 'Pressure Boiler', bounds: { minX: 10, maxX: 22, minZ: -18, maxZ: -6 }, center: { x: 16, z: -12 }, ambientColor: 0x3a2b26 },
  { id: 'west_hall', name: 'West Hall', landmark: 'Maintenance Lockers', bounds: { minX: -22, maxX: -10, minZ: -6, maxZ: 10 }, center: { x: -16, z: 2 }, ambientColor: 0x2c2f38 },
  { id: 'atrium', name: 'Central Atrium', landmark: 'Relay Core', bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 6 }, center: { x: 0, z: -2 }, ambientColor: 0x2b333a },
  { id: 'east_hall', name: 'East Hall', landmark: 'Tool Lockers', bounds: { minX: 10, maxX: 22, minZ: -6, maxZ: 10 }, center: { x: 16, z: 2 }, ambientColor: 0x2d3038 },
  { id: 'south_corridor', name: 'South Conduit', landmark: 'Supply Crates', bounds: { minX: -10, maxX: 10, minZ: 6, maxZ: 10 }, center: { x: 0, z: 8 }, ambientColor: 0x2b3135 },
  { id: 'exit_bay', name: 'Exit Bay', landmark: 'Exit Bulkhead', bounds: { minX: -10, maxX: 10, minZ: 10, maxZ: 18 }, center: { x: 0, z: 14 }, ambientColor: 0x293138 },
];

export const HIDING_SPOTS: HidingSpot[] = [
  { id: 'locker_west', name: 'West Hall Locker', type: 'locker', room: 'west_hall', pos: { x: -20.9, z: 1.0 }, facing: Math.PI / 2, exitPos: { x: -19.3, z: 1.0 } },
  { id: 'locker_east', name: 'East Hall Locker', type: 'locker', room: 'east_hall', pos: { x: 20.9, z: 1.0 }, facing: -Math.PI / 2, exitPos: { x: 19.3, z: 1.0 } },
  { id: 'locker_atrium', name: 'Atrium Locker', type: 'locker', room: 'atrium', pos: { x: -6.0, z: 4.9 }, facing: Math.PI, exitPos: { x: -6.0, z: 3.3 } },
  { id: 'locker_generator', name: 'Generator Locker', type: 'locker', room: 'generator', pos: { x: -20.9, z: -14.5 }, facing: Math.PI / 2, exitPos: { x: -19.3, z: -14.5 } },
  { id: 'crate_boiler', name: 'Boiler Crate Stack', type: 'crate', room: 'boiler', pos: { x: 20.8, z: -14.5 }, facing: -Math.PI / 2, exitPos: { x: 19.2, z: -14.5 } },
  { id: 'crate_south', name: 'South Conduit Crates', type: 'crate', room: 'south_corridor', pos: { x: -8.4, z: 8.0 }, facing: Math.PI / 2, exitPos: { x: -6.8, z: 8.0 } },
  { id: 'alcove_north', name: 'North Vent Alcove', type: 'alcove', room: 'north_corridor', pos: { x: 8.4, z: -12.0 }, facing: -Math.PI / 2, exitPos: { x: 6.8, z: -12.0 } },
  { id: 'alcove_exit', name: 'Exit Bay Alcove', type: 'alcove', room: 'exit_bay', pos: { x: -8.5, z: 15.0 }, facing: Math.PI / 2, exitPos: { x: -6.9, z: 15.0 } },
];

/** Deterministic fuse spawn candidates; one fuse per chosen room. */
export const FUSE_CANDIDATES: { id: string; pos: Vec2; room: RoomId }[] = [
  { id: 'fuse_gen_1', pos: { x: -17.5, z: -15.5 }, room: 'generator' },
  { id: 'fuse_gen_2', pos: { x: -13.0, z: -8.5 }, room: 'generator' },
  { id: 'fuse_boil_1', pos: { x: 17.5, z: -15.5 }, room: 'boiler' },
  { id: 'fuse_boil_2', pos: { x: 13.0, z: -8.5 }, room: 'boiler' },
  { id: 'fuse_west_1', pos: { x: -17.5, z: -3.5 }, room: 'west_hall' },
  { id: 'fuse_west_2', pos: { x: -13.5, z: 7.0 }, room: 'west_hall' },
  { id: 'fuse_east_1', pos: { x: 17.5, z: -3.5 }, room: 'east_hall' },
  { id: 'fuse_east_2', pos: { x: 13.5, z: 7.0 }, room: 'east_hall' },
  { id: 'fuse_atrium_1', pos: { x: -5.5, z: -7.5 }, room: 'atrium' },
  { id: 'fuse_atrium_2', pos: { x: 5.5, z: 1.5 }, room: 'atrium' },
  { id: 'fuse_north_1', pos: { x: -6.0, z: -12.0 }, room: 'north_corridor' },
  { id: 'fuse_north_2', pos: { x: 6.0, z: -12.0 }, room: 'north_corridor' },
  { id: 'fuse_south_1', pos: { x: -7.5, z: 6.7 }, room: 'south_corridor' },
  { id: 'fuse_south_2', pos: { x: 7.5, z: 6.7 }, room: 'south_corridor' },
];

export const PLAYER_SPAWN: Vec2 = { x: 0, z: 13.5 };
export const MONSTER_SPAWNS: Vec2[] = [
  { x: -16, z: -12 },
  { x: 16, z: -12 },
  { x: -16, z: 2 },
  { x: 16, z: 2 },
];

export function chokeKey(a: RoomId, b: RoomId): string {
  return a < b ? `${a}>${b}` : `${b}>${a}`;
}

function buildDoorBox(def: DoorDef): WallBox {
  const half = def.width / 2;
  if (def.axis === 'x') {
    return {
      minX: def.x - half, maxX: def.x + half,
      minZ: def.z - WALL_HALF, maxZ: def.z + WALL_HALF,
      structural: false, doorId: def.id,
    };
  }
  return {
    minX: def.x - WALL_HALF, maxX: def.x + WALL_HALF,
    minZ: def.z - half, maxZ: def.z + half,
    structural: false, doorId: def.id,
  };
}

function roomAtPoint(p: Vec2, margin = 0): RoomId | null {
  for (const r of ROOMS) {
    const b = r.bounds;
    if (p.x >= b.minX - margin && p.x <= b.maxX + margin && p.z >= b.minZ - margin && p.z <= b.maxZ + margin) {
      return r.id;
    }
  }
  return null;
}

export class World {
  readonly rooms = ROOMS;
  readonly hidingSpots = HIDING_SPOTS;
  readonly structuralWalls: WallBox[] = [];
  readonly doors = new Map<string, DoorRuntime>();
  readonly nav: NavGraph;

  constructor() {
    this.buildWalls();
    this.nav = new NavGraph(this);
  }

  private buildWalls(): void {
    for (const run of WALL_RUNS) {
      const specs = (run.doors ?? []).slice().sort((a, b) => a.t - b.t);
      let cursor = run.start;
      const addSolid = (from: number, to: number): void => {
        if (to - from < 0.02) return;
        if (run.axis === 'x') {
          this.structuralWalls.push({
            minX: from, maxX: to,
            minZ: run.fixed - WALL_HALF, maxZ: run.fixed + WALL_HALF,
            structural: true,
          });
        } else {
          this.structuralWalls.push({
            minX: run.fixed - WALL_HALF, maxX: run.fixed + WALL_HALF,
            minZ: from, maxZ: to,
            structural: true,
          });
        }
      };

      for (const spec of specs) {
        const width = spec.width ?? 2.6;
        const gapStart = spec.t - width / 2;
        const gapEnd = spec.t + width / 2;
        addSolid(cursor, gapStart);
        cursor = gapEnd;

        const def: DoorDef = {
          id: spec.id,
          name: spec.name,
          x: run.axis === 'x' ? spec.t : run.fixed,
          z: run.axis === 'x' ? run.fixed : spec.t,
          axis: run.axis,
          width,
          roomA: 'atrium', // filled below via side probing
          roomB: 'atrium',
          startsOpen: spec.startsOpen ?? false,
          isExit: spec.isExit ?? false,
        };
        const probe = 0.9;
        const a: Vec2 = run.axis === 'x'
          ? { x: def.x, z: def.z - probe }
          : { x: def.x - probe, z: def.z };
        const b: Vec2 = run.axis === 'x'
          ? { x: def.x, z: def.z + probe }
          : { x: def.x + probe, z: def.z };
        def.roomA = roomAtPoint(a) ?? 'atrium';
        def.roomB = roomAtPoint(b) ?? 'atrium';

        this.doors.set(def.id, {
          def,
          open: def.startsOpen,
          openAmount: def.startsOpen ? 1 : 0,
          visualOpenAmount: def.startsOpen ? 1 : 0,
          box: buildDoorBox(def),
        });
      }
      addSolid(cursor, run.end);
    }
  }

  /** Reset all doors to their initial state (called at night start). */
  resetDoors(): void {
    for (const door of this.doors.values()) {
      door.open = door.def.startsOpen;
      door.openAmount = door.open ? 1 : 0;
      door.visualOpenAmount = door.openAmount;
    }
  }

  /** Solid boxes for movement collision: structural walls plus door panels that are mostly shut. */
  getSolidBoxes(): AABB[] {
    const boxes: AABB[] = [...this.structuralWalls];
    for (const door of this.doors.values()) {
      if (door.openAmount < 0.75) boxes.push(door.box);
    }
    return boxes;
  }

  /** Line of sight check against structural walls and closed doors. */
  hasLineOfSight(a: Vec2, b: Vec2, includeDoors = true, padding = 0): boolean {
    const boxes: AABB[] = [...this.structuralWalls];
    if (includeDoors) {
      for (const door of this.doors.values()) {
        if (door.openAmount < 0.6) boxes.push(door.box);
      }
    }
    for (const box of boxes) {
      const t = segmentAABBEntry(a, b, box, padding);
      if (t !== null && t > 0.001 && t < 0.999) return false;
    }
    return true;
  }

  /** Returns true if the straight segment passes through a closed door panel. */
  blocksOnClosedDoor(a: Vec2, b: Vec2): boolean {
    for (const door of this.doors.values()) {
      if (door.openAmount >= 0.6) continue;
      const t = segmentAABBEntry(a, b, door.box);
      if (t !== null && t > 0.001 && t < 0.999) return true;
    }
    return false;
  }

  getDoor(id: string): DoorRuntime | undefined {
    return this.doors.get(id);
  }

  setDoorOpen(id: string, open: boolean): boolean {
    const door = this.doors.get(id);
    if (!door || door.open === open) return false;
    door.open = open;
    door.openAmount = open ? 1 : 0;
    return true;
  }

  roomAt(pos: Vec2): RoomId {
    return roomAtPoint(pos) ?? roomAtPoint(pos, 0.6) ?? 'atrium';
  }

  getHidingSpot(id: string): HidingSpot | undefined {
    return this.hidingSpots.find((h) => h.id === id);
  }
}
