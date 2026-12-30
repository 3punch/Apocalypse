import { CONFIG } from '../config';
import {
  recordDoorOpen,
  recordExitApproach,
  recordHidingEntry,
  recordHidingTime,
  recordMovementTime,
  recordNoisyTransition,
  recordSprintBurst,
  recordTransition,
} from '../core/BehaviorTracker';
import { clamp, dist, moveCircleWithCollision, normalizeAngle } from '../core/geometry';
import type { Perception } from '../core/Perception';
import type {
  BehaviorProfile,
  FuseItem,
  HidingSpot,
  RoomId,
  Vec2,
} from '../types';
import { PLAYER_SPAWN, type World } from '../world/WorldMap';
import type { InputSnapshot } from './InputController';

const P = CONFIG.player;

export interface PlayerTickEvents {
  doorToggled?: { id: string; open: boolean };
  fuseCollected?: FuseItem;
  hidIn?: HidingSpot;
  leftHide?: HidingSpot;
  escapeRequested: boolean;
  lockedExitHint: boolean;
  footstep?: 'walk' | 'sprint';
  sprintStarted: boolean;
  interacted: boolean;
}

export class PlayerController {
  pos: Vec2 = { ...PLAYER_SPAWN };
  yaw = Math.PI; // facing the exit bulkhead (+z) at spawn
  pitch = 0;
  stamina = 1;
  hidden = false;
  hidingSpotId: string | null = null;
  currentRoom: RoomId = 'exit_bay';
  sprinting = false;
  private noiseTimer = 0;
  private hideTime = 0;
  private wasSprinting = false;
  private bobPhase = 0;

  reset(): void {
    this.pos = { ...PLAYER_SPAWN };
    this.yaw = Math.PI;
    this.pitch = 0;
    this.stamina = 1;
    this.hidden = false;
    this.hidingSpotId = null;
    this.currentRoom = 'exit_bay';
    this.sprinting = false;
    this.noiseTimer = 0;
    this.hideTime = 0;
    this.wasSprinting = false;
  }

  get bobOffset(): number {
    return Math.sin(this.bobPhase) * 0.045 * (this.sprinting ? 1.6 : 1);
  }

  get activeHideSpot(): HidingSpot | null {
    return this.hidingSpotId ? this.spots.get(this.hidingSpotId) ?? null : null;
  }

  private readonly spots = new Map<string, HidingSpot>();

  constructor(world: World) {
    for (const spot of world.hidingSpots) this.spots.set(spot.id, spot);
  }

  /** Highest-priority interaction available right now, for the HUD prompt. */
  getInteractionPrompt(
    world: World,
    fuses: readonly FuseItem[],
  ): { text: string; available: boolean } {
    if (this.hidden) {
      const spot = this.activeHideSpot;
      return { text: `[E] Leave ${spot?.name ?? 'hiding spot'}`, available: true };
    }

    const target = this.findInteraction(world, fuses);
    if (!target) return { text: '', available: false };
    switch (target.kind) {
      case 'fuse': return { text: '[E] Take Fuse', available: true };
      case 'hide': return { text: `[E] Hide in ${target.spot.name}`, available: true };
      case 'door': return { text: `[E] ${target.door.open ? 'Close' : 'Open'} ${target.door.def.name}`, available: true };
      case 'exit': return target.unlocked
        ? { text: '[E] UNLOCK EXIT & ESCAPE', available: true }
        : { text: `EXIT LOCKED — ${target.fusesCollected}/3 FUSES`, available: false };
    }
  }

  private findInteraction(world: World, fuses: readonly FuseItem[]):
    | { kind: 'fuse'; dist: number; fuse: FuseItem }
    | { kind: 'hide'; dist: number; spot: HidingSpot }
    | { kind: 'door'; dist: number; door: NonNullable<ReturnType<World['getDoor']>> }
    | { kind: 'exit'; dist: number; unlocked: boolean; fusesCollected: number }
    | null {
    let best: { score: number; result: NonNullable<ReturnType<PlayerController['findInteraction']>> } | null = null;
    const consider = (score: number, result: NonNullable<ReturnType<PlayerController['findInteraction']>>): void => {
      if (!best || score < best.score) best = { score, result };
    };

    for (const fuse of fuses) {
      if (fuse.collected) continue;
      const d = dist(this.pos, fuse.pos);
      if (d < 1.85 && world.roomAt(this.pos) === fuse.room) consider(d - 1.0, { kind: 'fuse', dist: d, fuse });
    }
    for (const spot of world.hidingSpots) {
      const d = dist(this.pos, spot.pos);
      if (d < P.hideRange && world.roomAt(this.pos) === spot.room) consider(d - 0.35, { kind: 'hide', dist: d, spot });
    }
    const exitDoor = world.getDoor('d_exit');
    if (exitDoor) {
      const d = dist(this.pos, exitDoor.def);
      if (d < 3.0) {
        const collected = fuses.filter((f) => f.collected).length;
        consider(d - 0.6, { kind: 'exit', dist: d, unlocked: collected >= 3, fusesCollected: collected });
      }
    }
    for (const door of world.doors.values()) {
      if (door.def.isExit) continue;
      const d = dist(this.pos, door.def);
      const room = world.roomAt(this.pos);
      if (d < 2.45 && (door.def.roomA === room || door.def.roomB === room)) {
        // The door center is inside its own collision box; proximity + room is the interaction test.
        consider(d, { kind: 'door', dist: d, door });
      }
    }
    return best ? (best as { score: number; result: NonNullable<ReturnType<PlayerController['findInteraction']>> }).result : null;
  }

  update(
    dt: number,
    input: InputSnapshot,
    world: World,
    perception: Perception,
    profile: BehaviorProfile,
    night: number,
    fuses: readonly FuseItem[],
    now: number,
    onFuseCollected: (fuse: FuseItem) => void,
  ): PlayerTickEvents {
    this.yaw = normalizeAngle(this.yaw + input.mouseDX);
    this.pitch = clamp(this.pitch - input.mouseDY, -1.25, 1.25);

    const events: PlayerTickEvents = {
      escapeRequested: false,
      lockedExitHint: false,
      sprintStarted: false,
      interacted: false,
    };

    if (this.hidden) {
      this.sprinting = false;
      this.stamina = Math.min(1, this.stamina + P.staminaRecover * dt);
      this.hideTime += dt;
      recordHidingTime(profile, this.hidingSpotId!, night, dt);
      if (input.interact) {
        const spot = this.activeHideSpot;
        if (spot) {
          this.pos = { ...spot.exitPos };
          events.leftHide = spot;
          perception.emit({ ...this.pos }, P.hideNoiseRadius, now, 'hide');
        }
        this.hidden = false;
        this.hidingSpotId = null;
        this.hideTime = 0;
        events.interacted = true;
      }
      return events;
    }

    const moving = input.forward !== 0 || input.strafe !== 0;
    const wantsSprint = input.sprint && this.stamina > P.staminaMinToSprint && moving;
    this.sprinting = wantsSprint;
    if (wantsSprint) {
      this.stamina = Math.max(0, this.stamina - P.staminaDrain * dt);
      if (!this.wasSprinting) {
        recordSprintBurst(profile, night);
        events.sprintStarted = true;
      }
    } else {
      this.stamina = Math.min(1, this.stamina + P.staminaRecover * dt);
    }
    this.wasSprinting = wantsSprint;

    if (moving) {
      const speed = this.sprinting ? P.sprintSpeed : P.walkSpeed;
      const norm = Math.hypot(input.forward, input.strafe) || 1;
      const f = input.forward / norm;
      const s = input.strafe / norm;
      // Forward = (sin yaw, cos yaw); right = (cos yaw, -sin yaw)
      const dx = (Math.sin(this.yaw) * f + Math.cos(this.yaw) * s) * speed * dt;
      const dz = (Math.cos(this.yaw) * f - Math.sin(this.yaw) * s) * speed * dt;
      this.pos = moveCircleWithCollision(this.pos, { x: dx, z: dz }, P.radius, world.getSolidBoxes());
      this.bobPhase += dt * (this.sprinting ? 13 : 8.5);

      recordMovementTime(profile, night, dt, this.sprinting);
      this.noiseTimer -= dt;
      if (this.noiseTimer <= 0) {
        this.noiseTimer = this.sprinting ? P.noiseIntervalSprint : P.noiseIntervalWalk;
        perception.emit(
          { ...this.pos },
          this.sprinting ? P.sprintNoiseRadius : P.walkNoiseRadius,
          now,
          this.sprinting ? 'sprint' : 'walk',
        );
        events.footstep = this.sprinting ? 'sprint' : 'walk';
      }
    } else {
      this.noiseTimer = Math.min(this.noiseTimer, 0.15);
    }

    // Track room-to-room transitions and choke usage.
    const newRoom = world.roomAt(this.pos);
    if (newRoom !== this.currentRoom) {
      recordTransition(profile, this.currentRoom, newRoom, night);
      if (this.sprinting) recordNoisyTransition(profile, this.currentRoom, newRoom, night);
      if (newRoom === 'exit_bay') recordExitApproach(profile, night);
      this.currentRoom = newRoom;
    }

    if (input.interact) {
      events.interacted = true;
      const target = this.findInteraction(world, fuses);
      if (target) {
        switch (target.kind) {
          case 'fuse':
            onFuseCollected(target.fuse);
            events.fuseCollected = target.fuse;
            perception.emit({ ...target.fuse.pos }, P.fuseNoiseRadius, now, 'fuse');
            break;
          case 'hide':
            this.hidden = true;
            this.hidingSpotId = target.spot.id;
            this.pos = { ...target.spot.pos };
            this.yaw = target.spot.facing;
            this.hideTime = 0;
            events.hidIn = target.spot;
            recordHidingEntry(profile, target.spot, night);
            perception.emit({ ...target.spot.pos }, P.hideNoiseRadius, now, 'hide');
            break;
          case 'door':
            if (world.setDoorOpen(target.door.def.id, !target.door.open)) {
              events.doorToggled = { id: target.door.def.id, open: target.door.open };
              if (target.door.open) recordDoorOpen(profile, target.door.def.id, night);
              perception.emit({ ...target.door.def }, P.doorNoiseRadius, now, 'door');
            }
            break;
          case 'exit':
            if (target.unlocked) events.escapeRequested = true;
            else events.lockedExitHint = true;
            break;
        }
      }
    }
    return events;
  }
}
