import { describe, expect, it } from 'vitest';
import { MonsterBrain } from '../src/core/MonsterBrain';
import { Perception } from '../src/core/Perception';
import { World } from '../src/world/WorldMap';
import type { BrainPlayerView } from '../src/core/MonsterBrain';

const world = new World();
const farHiddenPlayer: BrainPlayerView = {
  pos: { x: 20, z: 16 }, hidden: true, hidingSpotId: null,
};

function tick(brain: MonsterBrain, perception: Perception, player: BrainPlayerView, now: number) {
  return brain.update({ dt: 0.1, now, night: 1, player, adaptations: [], perception, world });
}

describe('MonsterBrain readable FSM', () => {
  it('patrols when it has no legitimate perception', () => {
    const brain = new MonsterBrain({ x: -16, z: -12 }, 10);
    const result = tick(brain, new Perception(), farHiddenPlayer, 0);
    expect(result.state).toBe('PATROL');
  });

  it('investigates a noise origin without knowing the player position', () => {
    const brain = new MonsterBrain({ x: 0, z: 0 }, 11);
    const perception = new Perception();
    perception.emit({ x: 2, z: 0 }, 6, 0, 'door');
    const result = tick(brain, perception, farHiddenPlayer, 0.1);
    expect(result.state).toBe('INVESTIGATE_SOUND');
    expect(result.heard?.pos).toEqual({ x: 2, z: 0 });
    expect(brain.lastKnownPos).toEqual({ x: 2, z: 0 });
  });

  it('chases a visible player and searches after losing sight', () => {
    const brain = new MonsterBrain({ x: 0, z: 0 }, 12);
    brain.yaw = 0;
    const perception = new Perception();
    const visiblePlayer: BrainPlayerView = { pos: { x: 0, z: 5 }, hidden: false, hidingSpotId: null };
    const seen = tick(brain, perception, visiblePlayer, 0);
    expect(seen.state).toBe('CHASE');
    expect(seen.startedChase).toBe(true);

    // Move behind the facility walls; the brain must retain only the old last-known position.
    const hiddenByGeometry: BrainPlayerView = { pos: { x: 20, z: 16 }, hidden: false, hidingSpotId: null };
    let result = seen;
    for (let i = 1; i <= 18; i++) result = tick(brain, perception, hiddenByGeometry, i * 0.1);
    expect(result.state).toBe('SEARCH_LAST_KNOWN');
    expect(brain.lastKnownPos).toEqual({ x: 0, z: 5 });
  });
});
