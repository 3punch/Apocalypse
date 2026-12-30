import { CONFIG } from '../config';
import { dist } from '../core/geometry';
import type { MonsterState, Vec2 } from '../types';

/**
 * Tiny procedural WebAudio soundscape. No audio files, network requests or APIs.
 * The context is created only after a user gesture, as required by browsers.
 */
export class AudioManager {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.7;
  private monsterStepTimer = 0;
  private heartbeatTimer = 0;
  private chase = false;

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(this.volume * 0.32, this.context.currentTime, 0.03);
    }
  }

  async ensure(): Promise<void> {
    if (this.context) {
      if (this.context.state === 'suspended') await this.context.resume().catch(() => undefined);
      return;
    }
    const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    try {
      this.context = new AudioCtor();
      this.master = this.context.createGain();
      this.master.gain.value = this.volume * 0.32;
      this.master.connect(this.context.destination);
      this.noiseBuffer = this.makeNoiseBuffer(this.context);
      this.startAmbience();
      if (this.context.state === 'suspended') await this.context.resume().catch(() => undefined);
    } catch {
      this.context = null;
      this.master = null;
    }
  }

  private makeNoiseBuffer(context: AudioContext): AudioBuffer {
    const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.82 + white * 0.18;
      data[i] = last;
    }
    return buffer;
  }

  private startAmbience(): void {
    const ctx = this.context;
    const master = this.master;
    if (!ctx || !master) return;
    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.value = 0.12;
    this.ambientGain.connect(master);

    const low = ctx.createOscillator();
    low.type = 'sine';
    low.frequency.value = 43;
    const lowGain = ctx.createGain();
    lowGain.gain.value = 0.16;
    low.connect(lowGain).connect(this.ambientGain);
    low.start();

    const high = ctx.createOscillator();
    high.type = 'triangle';
    high.frequency.value = 87;
    const highGain = ctx.createGain();
    highGain.gain.value = 0.025;
    high.connect(highGain).connect(this.ambientGain);
    high.start();

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.08;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.045;
    lfo.connect(lfoGain).connect(this.ambientGain.gain);
    lfo.start();
  }

  private tone(freq: number, duration: number, volume: number, type: OscillatorType = 'sine', pan = 0): void {
    const ctx = this.context;
    const master = this.master;
    if (!ctx || !master || volume <= 0) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const panner = ctx.createStereoPanner();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(Math.max(0.0001, volume), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    osc.connect(gain).connect(panner).connect(master);
    osc.start();
    osc.stop(ctx.currentTime + duration + 0.02);
  }

  private noise(duration: number, volume: number, cutoff = 900, pan = 0): void {
    const ctx = this.context;
    const master = this.master;
    if (!ctx || !master || !this.noiseBuffer || volume <= 0) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const gain = ctx.createGain();
    const panner = ctx.createStereoPanner();
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    source.connect(filter).connect(gain).connect(panner).connect(master);
    source.start();
    source.stop(ctx.currentTime + duration + 0.02);
  }

  private panFor(from: Vec2, to: Vec2, yaw: number): number {
    const d = dist(from, to);
    if (d < 0.01) return 0;
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    return Math.max(-1, Math.min(1, ((to.x - from.x) * rightX + (to.z - from.z) * rightZ) / d));
  }

  footstep(sprinting: boolean): void {
    this.noise(sprinting ? 0.11 : 0.08, sprinting ? 0.18 : 0.09, sprinting ? 650 : 420);
  }

  monsterFootstep(playerPos: Vec2, monsterPos: Vec2, yaw: number, state: MonsterState): void {
    const d = dist(playerPos, monsterPos);
    const audible = Math.max(0, 1 - d / 22);
    if (audible <= 0.02) return;
    const pan = this.panFor(playerPos, monsterPos, yaw);
    this.noise(0.13, audible * (state === 'CHASE' ? 0.28 : 0.17), 240, pan);
    this.tone(48, 0.12, audible * 0.08, 'sine', pan);
  }

  door(pan = 0): void {
    this.noise(0.22, 0.16, 500, pan);
    this.tone(82, 0.18, 0.06, 'square', pan);
  }

  fuse(): void {
    this.tone(620, 0.16, 0.12, 'sine');
    window.setTimeout(() => this.tone(930, 0.25, 0.1, 'sine'), 90);
  }

  hide(): void {
    this.noise(0.16, 0.12, 350);
    this.tone(110, 0.22, 0.05, 'triangle');
  }

  chaseStinger(): void {
    this.tone(155, 0.5, 0.18, 'sawtooth');
    this.tone(233, 0.42, 0.1, 'square');
  }

  hideWarning(): void {
    this.tone(70, 0.3, 0.12, 'sawtooth');
  }

  death(): void {
    this.tone(95, 1.2, 0.24, 'sawtooth');
    this.tone(47, 1.5, 0.2, 'sine');
  }

  escape(): void {
    this.tone(330, 0.3, 0.1, 'sine');
    window.setTimeout(() => this.tone(495, 0.45, 0.12, 'sine'), 160);
  }

  update(dt: number, playerPos: Vec2, monsterPos: Vec2, yaw: number, state: MonsterState, hidden: boolean): void {
    if (!this.context || !this.master) return;
    const d = dist(playerPos, monsterPos);
    const chasing = state === 'CHASE';
    if (chasing && !this.chase) this.chaseStinger();
    this.chase = chasing;

    this.monsterStepTimer -= dt;
    if (this.monsterStepTimer <= 0 && d < 24) {
      const moving = state !== 'COOLDOWN_REPOSITION' || d < 8;
      if (moving) this.monsterFootstep(playerPos, monsterPos, yaw, state);
      this.monsterStepTimer = chasing ? 0.28 : state === 'PATROL' ? 0.62 : 0.42;
    }

    this.heartbeatTimer -= dt;
    const danger = hidden ? Math.max(0, 1 - d / 5) : Math.max(0, 1 - d / CONFIG.audio.heartbeatDistance);
    if (this.heartbeatTimer <= 0 && (chasing || danger > 0.35)) {
      this.tone(58, 0.12, 0.08 + danger * 0.12, 'sine');
      this.heartbeatTimer = chasing ? 0.42 : 0.85;
    }
  }
}
