export interface InputSnapshot {
  forward: number;
  strafe: number;
  sprint: boolean;
  interact: boolean;
  mouseDX: number;
  mouseDY: number;
}

/** Keyboard + pointer-lock mouse input. No rendering dependencies. */
export class InputController {
  private readonly keys = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;
  private interactQueued = false;
  private pauseQueued = false;
  private debugQueued = false;
  private mapQueued = false;
  private locked = false;
  private onPointerLockChange?: (locked: boolean) => void;
  private readonly canvas: HTMLCanvasElement;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onLockChange: () => void;

  constructor(canvas: HTMLCanvasElement, sensitivity: number, invertY: boolean) {
    this.canvas = canvas;
    this.sensitivity = sensitivity;
    this.invertY = invertY;

    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'KeyE') this.interactQueued = true;
        if (e.code === 'Escape') this.pauseQueued = true;
        if (e.code === 'F3') { this.debugQueued = true; e.preventDefault(); }
        if (e.code === 'KeyM') this.mapQueued = true;
      }
      this.keys.add(e.code);
    };
    this.onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.code); };
    this.onMouseMove = (e: MouseEvent) => {
      if (!this.locked) return;
      const scale = 0.0022 * this.sensitivity;
      this.mouseDX += e.movementX * scale;
      this.mouseDY += e.movementY * scale * (this.invertY ? -1 : 1);
    };
    this.onLockChange = () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) {
        this.keys.clear();
        this.mouseDX = 0;
        this.mouseDY = 0;
      }
      this.onPointerLockChange?.(this.locked);
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', this.onLockChange);
  }

  sensitivity: number;
  invertY: boolean;

  setPointerLockListener(cb: (locked: boolean) => void): void {
    this.onPointerLockChange = cb;
  }

  requestLock(): void {
    try {
      const p = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
    } catch {
      // Pointer lock may be unavailable in embedded previews; keyboard still works.
    }
  }

  releaseLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  get isLocked(): boolean {
    return this.locked;
  }

  takeSnapshot(): InputSnapshot {
    const forward = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const strafe = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const snap: InputSnapshot = {
      forward,
      strafe,
      sprint,
      interact: this.consumeInteract(),
      mouseDX: this.mouseDX,
      mouseDY: this.mouseDY,
    };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return snap;
  }

  consumeInteract(): boolean {
    const v = this.interactQueued;
    this.interactQueued = false;
    return v;
  }

  consumePause(): boolean {
    const v = this.pauseQueued;
    this.pauseQueued = false;
    return v;
  }

  consumeDebug(): boolean {
    const v = this.debugQueued;
    this.debugQueued = false;
    return v;
  }

  consumeMap(): boolean {
    const v = this.mapQueued;
    this.mapQueued = false;
    return v;
  }

  clear(): void {
    this.keys.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.interactQueued = false;
    this.pauseQueued = false;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('pointerlockchange', this.onLockChange);
  }
}
