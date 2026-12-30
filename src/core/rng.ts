/** Deterministic seeded PRNG utilities (mulberry32). No external dependencies. */

export function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  shuffle<T>(items: readonly T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
}

export function deriveSeed(base: number, ...parts: (number | string)[]): number {
  let h = base >>> 0;
  for (const part of parts) {
    const s = String(part);
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    }
    h = Math.imul(h ^ 0x9e3779b9, 2246822519) >>> 0;
  }
  return h >>> 0;
}

export function makeRunId(seed?: number): string {
  const s = seed ?? Math.floor(Math.random() * 0xffffffff);
  return `run-${(s >>> 0).toString(36)}-${Date.now().toString(36)}`;
}
