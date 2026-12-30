import { describe, expect, it } from 'vitest';
import { createBehaviorProfile } from '../src/core/BehaviorTracker';
import { Perception } from '../src/core/Perception';
import { PlayerController } from '../src/game/PlayerController';
import type { InputSnapshot } from '../src/game/InputController';
import type { FuseItem } from '../src/types';
import { World } from '../src/world/WorldMap';

function input(interact = false): InputSnapshot {
  return { forward: 0, strafe: 0, sprint: false, interact, mouseDX: 0, mouseDY: 0 };
}

describe('Player interactions', () => {
  it('offers and toggles a closed door without blocking on the door’s own box', () => {
    const world = new World();
    const player = new PlayerController(world);
    const door = world.getDoor('d_west_atrium_s')!;
    player.pos = { x: door.def.x + 1.4, z: door.def.z };
    expect(player.getInteractionPrompt(world, []).text).toContain('Open');

    const events = player.update(0.1, input(true), world, new Perception(), createBehaviorProfile(), 1, [], 0, () => undefined);
    expect(events.doorToggled?.id).toBe(door.def.id);
    expect(door.open).toBe(true);
  });

  it('collects a fuse and requests escape only after all three are collected', () => {
    const world = new World();
    const player = new PlayerController(world);
    const fuse: FuseItem = { id: 'test_fuse', pos: { x: 0, z: 0 }, room: 'atrium', collected: false };
    let collected = 0;
    player.pos = { ...fuse.pos };
    const collectEvents = player.update(0.1, input(true), world, new Perception(), createBehaviorProfile(), 1, [fuse], 0, (item) => {
      item.collected = true;
      collected += 1;
    });
    expect(collectEvents.fuseCollected?.id).toBe('test_fuse');
    expect(collected).toBe(1);

    const fuses: FuseItem[] = [0, 1, 2].map((i) => ({ id: `f${i}`, pos: { x: 0, z: 0 }, room: 'atrium', collected: true }));
    player.pos = { x: 0, z: 16.5 };
    const exitEvents = player.update(0.1, input(true), world, new Perception(), createBehaviorProfile(), 1, fuses, 0.1, () => undefined);
    expect(exitEvents.escapeRequested).toBe(true);
  });
});
