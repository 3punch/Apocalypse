import { dist, segmentAABBEntry } from '../core/geometry';
import type { NavEdge, NavNode, RoomId, Vec2 } from '../types';
import { ROOMS, type World } from './WorldMap';

export interface PathOptions {
  /** Extra cost added to edges with closed doors (monster can open them). */
  closedDoorPenalty?: number;
  /** Optional per-node/edge bias used by adaptations. Lower = more attractive. */
  extraCost?: (node: NavNode, edge?: NavEdge) => number;
  /** If true, string-pull the path around structural walls; doors remain dynamic. */
  smooth?: boolean;
}

export interface NavPath {
  nodes: string[];
  points: Vec2[];
  cost: number;
}

interface DoorApproachMeta {
  doorId: string;
  side: 0 | 1;
}

function pointInRoom(p: Vec2, room: RoomId, margin = 0): boolean {
  const r = ROOMS.find((x) => x.id === room);
  if (!r) return false;
  const b = r.bounds;
  return p.x >= b.minX + margin && p.x <= b.maxX - margin && p.z >= b.minZ + margin && p.z <= b.maxZ - margin;
}

function roomContaining(p: Vec2): RoomId | null {
  for (const r of ROOMS) {
    if (pointInRoom(p, r.id, 0.05)) return r.id;
  }
  return null;
}

export class NavGraph {
  readonly nodes = new Map<string, NavNode>();
  readonly edges = new Map<string, NavEdge[]>();
  private readonly approachMeta = new Map<string, DoorApproachMeta>();
  private readonly world: World;

  constructor(world: World) {
    this.world = world;
    this.build();
  }

  private addNode(node: NavNode, meta?: DoorApproachMeta): void {
    this.nodes.set(node.id, node);
    this.edges.set(node.id, []);
    if (meta) this.approachMeta.set(node.id, meta);
  }

  private addEdge(a: string, b: string, doorId?: string): void {
    const na = this.nodes.get(a);
    const nb = this.nodes.get(b);
    if (!na || !nb) return;
    const cost = dist(na.pos, nb.pos);
    this.edges.get(a)!.push({ from: a, to: b, cost, doorId });
    this.edges.get(b)!.push({ from: b, to: a, cost, doorId });
  }

  private clearStructuralLOS(a: Vec2, b: Vec2): boolean {
    for (const box of this.world.structuralWalls) {
      const t = segmentAABBEntry(a, b, box);
      if (t !== null && t > 0.001 && t < 0.999) return false;
    }
    return true;
  }

  private build(): void {
    // Room centers
    for (const room of ROOMS) {
      this.addNode({
        id: `center_${room.id}`,
        pos: { ...room.center },
        room: room.id,
        kind: 'center',
      });
    }

    // Door approach nodes on both sides of every door
    for (const door of this.world.doors.values()) {
      const d = door.def;
      const offset = Math.max(1.45, d.width / 2 + 0.8);
      const sides: Vec2[] = d.axis === 'x'
        ? [{ x: d.x, z: d.z - offset }, { x: d.x, z: d.z + offset }]
        : [{ x: d.x - offset, z: d.z }, { x: d.x + offset, z: d.z }];

      const created: { id: string; room: RoomId }[] = [];
      for (let i = 0; i < 2; i++) {
        const room = roomContaining(sides[i]);
        if (!room) continue; // exterior of the exit bulkhead
        const id = `approach_${d.id}_${i}`;
        this.addNode(
          { id, pos: sides[i], room, kind: 'doorApproach' },
          { doorId: d.id, side: i as 0 | 1 },
        );
        created.push({ id, room });
      }
      if (created.length === 2) {
        this.addEdge(created[0].id, created[1].id, d.id);
      }
    }

    // Connect centers to approaches in the same room, and nearby approaches to each other
    for (const room of ROOMS) {
      const centerId = `center_${room.id}`;
      const local = [...this.nodes.values()].filter((n) => n.room === room.id && n.id !== centerId);
      for (const node of local) {
        if (this.clearStructuralLOS(ROOMS.find((r) => r.id === room.id)!.center, node.pos)) {
          this.addEdge(centerId, node.id);
        }
      }
      for (let i = 0; i < local.length; i++) {
        for (let j = i + 1; j < local.length; j++) {
          const a = local[i];
          const b = local[j];
          const ma = this.approachMeta.get(a.id);
          const mb = this.approachMeta.get(b.id);
          if (ma && mb && ma.doorId === mb.doorId && ma.side !== mb.side) continue;
          if (dist(a.pos, b.pos) > 22) continue;
          if (this.clearStructuralLOS(a.pos, b.pos)) {
            this.addEdge(a.id, b.id);
          }
        }
      }
    }
  }

  getNode(id: string): NavNode | undefined {
    return this.nodes.get(id);
  }

  getDoorApproaches(doorId: string): NavNode[] {
    return [...this.nodes.values()].filter((n) => this.approachMeta.get(n.id)?.doorId === doorId);
  }

  /** Nearest node reachable in a straight structural line from pos. */
  nearestVisibleNode(pos: Vec2, roomHint?: RoomId): NavNode {
    let best: NavNode | null = null;
    let bestScore = Infinity;
    for (const node of this.nodes.values()) {
      const d = dist(pos, node.pos);
      const roomBonus = roomHint && node.room === roomHint ? 0 : 4;
      const score = d + roomBonus;
      if (score < bestScore && this.clearStructuralLOS(pos, node.pos)) {
        bestScore = score;
        best = node;
      }
    }
    if (best) return best;
    for (const node of this.nodes.values()) {
      const d = dist(pos, node.pos);
      if (d < bestScore) {
        bestScore = d;
        best = node;
      }
    }
    return best!;
  }

  nodeCost(node: NavNode, edge: NavEdge | undefined, opts: PathOptions): number {
    let cost = edge ? edge.cost : 0;
    if (edge?.doorId) {
      const door = this.world.getDoor(edge.doorId);
      if (door && !door.open) cost += opts.closedDoorPenalty ?? 0;
    }
    if (opts.extraCost) cost += opts.extraCost(node, edge);
    return Math.max(0.01, cost);
  }

  /** A* between two node ids. Returns null if no path exists. */
  findPathNodes(startId: string, goalId: string, opts: PathOptions = {}): NavPath | null {
    if (!this.nodes.has(startId) || !this.nodes.has(goalId)) return null;
    if (startId === goalId) {
      return { nodes: [startId], points: [this.nodes.get(startId)!.pos], cost: 0 };
    }

    const goal = this.nodes.get(goalId)!;
    const heuristic = (id: string): number => dist(this.nodes.get(id)!.pos, goal.pos);
    const open = new Set<string>([startId]);
    const cameFrom = new Map<string, string>();
    const gScore = new Map<string, number>([[startId, 0]]);
    const fScore = new Map<string, number>([[startId, heuristic(startId)]]);

    while (open.size > 0) {
      let current: string | null = null;
      let bestF = Infinity;
      for (const id of open) {
        const f = fScore.get(id) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          current = id;
        }
      }
      if (!current) break;
      if (current === goalId) {
        const nodes: string[] = [current];
        while (cameFrom.has(current)) {
          current = cameFrom.get(current)!;
          nodes.unshift(current);
        }
        return {
          nodes,
          points: nodes.map((id) => ({ ...this.nodes.get(id)!.pos })),
          cost: gScore.get(goalId) ?? 0,
        };
      }
      open.delete(current);
      for (const edge of this.edges.get(current) ?? []) {
        const neighbor = this.nodes.get(edge.to)!;
        const tentative = (gScore.get(current) ?? Infinity) + this.nodeCost(neighbor, edge, opts);
        if (tentative < (gScore.get(edge.to) ?? Infinity)) {
          cameFrom.set(edge.to, current);
          gScore.set(edge.to, tentative);
          fScore.set(edge.to, tentative + heuristic(edge.to));
          open.add(edge.to);
        }
      }
    }
    return null;
  }

  /** Path between two world positions, with optional LOS string-pulling. */
  findPath(from: Vec2, to: Vec2, opts: PathOptions = {}): NavPath | null {
    const fromRoom = roomContaining(from) ?? undefined;
    const toRoom = roomContaining(to) ?? undefined;
    const start = this.nearestVisibleNode(from, fromRoom);
    const goal = this.nearestVisibleNode(to, toRoom);
    const result = this.findPathNodes(start.id, goal.id, opts);
    if (!result) return null;

    const points = [from, ...result.points, to];
    if (opts.smooth === false) return { ...result, points };
    return { ...result, points: this.smoothPoints(points) };
  }

  /**
   * Remove intermediate nodes when a direct segment is unobstructed by structural walls.
   * Closed doors are handled dynamically by the monster (it walks up and opens them),
   * so they must not create backwards waypoints here.
   */
  private smoothPoints(points: Vec2[]): Vec2[] {
    if (points.length <= 2) return points;
    const out: Vec2[] = [points[0]];
    let i = 0;
    while (i < points.length - 1) {
      let furthest = i + 1;
      for (let j = points.length - 1; j > i + 1; j--) {
        if (this.world.hasLineOfSight(points[i], points[j], false, 0.55)) {
          furthest = j;
          break;
        }
      }
      out.push(points[furthest]);
      i = furthest;
    }
    return out;
  }
}
