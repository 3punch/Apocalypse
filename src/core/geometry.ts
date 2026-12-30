import type { AABB, Vec2 } from '../types';

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function distSq(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function normalizeAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function angleBetween(from: Vec2, to: Vec2): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

export function angleDiff(a: number, b: number): number {
  return Math.abs(normalizeAngle(a - b));
}

export function pointInAABB(p: Vec2, box: AABB, margin = 0): boolean {
  return (
    p.x >= box.minX - margin &&
    p.x <= box.maxX + margin &&
    p.z >= box.minZ - margin &&
    p.z <= box.maxZ + margin
  );
}

export function circleIntersectsAABB(p: Vec2, radius: number, box: AABB): boolean {
  const cx = clamp(p.x, box.minX, box.maxX);
  const cz = clamp(p.z, box.minZ, box.maxZ);
  const dx = p.x - cx;
  const dz = p.z - cz;
  return dx * dx + dz * dz < radius * radius;
}

/** Slab test: returns entry parameter t in [0,1] or null if segment misses box. */
export function segmentAABBEntry(a: Vec2, b: Vec2, box: AABB, padding = 0): number | null {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (a.x < box.minX - padding || a.x > box.maxX + padding) return null;
  } else {
    let t1 = (box.minX - padding - a.x) / dx;
    let t2 = (box.maxX + padding - a.x) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dz) < 1e-8) {
    if (a.z < box.minZ - padding || a.z > box.maxZ + padding) return null;
  } else {
    let t1 = (box.minZ - padding - a.z) / dz;
    let t2 = (box.maxZ + padding - a.z) / dz;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin;
}

/** Move a circle with axis-separated sliding against solid boxes. */
export function moveCircleWithCollision(
  pos: Vec2,
  delta: Vec2,
  radius: number,
  boxes: readonly AABB[],
): Vec2 {
  let x = pos.x;
  let z = pos.z;

  const canOccupy = (nx: number, nz: number): boolean => {
    for (const box of boxes) {
      if (circleIntersectsAABB({ x: nx, z: nz }, radius, box)) return false;
    }
    return true;
  };

  // Try full movement, then axis slides, then finer sub-steps for tight doorways.
  if (canOccupy(x + delta.x, z + delta.z)) return { x: x + delta.x, z: z + delta.z };
  if (canOccupy(x + delta.x, z)) x += delta.x;
  if (canOccupy(x, z + delta.z)) z += delta.z;

  const steps = Math.max(1, Math.ceil(Math.hypot(delta.x, delta.z) / 0.12));
  const sx = delta.x / steps;
  const sz = delta.z / steps;
  for (let i = 0; i < steps; i++) {
    if (canOccupy(x + sx, z)) x += sx;
    if (canOccupy(x, z + sz)) z += sz;
  }
  return { x, z };
}
