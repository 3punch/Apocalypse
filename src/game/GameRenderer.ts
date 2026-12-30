import * as THREE from 'three';
import { CONFIG } from '../config';
import type { DoorRuntime, FuseItem, HidingSpot, MonsterState, Vec2 } from '../types';
import type { World } from '../world/WorldMap';

export interface RenderSnapshot {
  playerPos: Vec2;
  playerYaw: number;
  playerPitch: number;
  hidden: boolean;
  hidingSpotId: string | null;
  bobOffset: number;
  monsterPos: Vec2;
  monsterYaw: number;
  monsterState: MonsterState;
  fuses: readonly FuseItem[];
  elapsed: number;
}

interface DoorVisual {
  runtime: DoorRuntime;
  group: THREE.Group;
  panel: THREE.Mesh;
  axis: 'x' | 'z';
  width: number;
}

interface FuseVisual {
  item: FuseItem;
  group: THREE.Group;
  ring: THREE.Mesh;
}

interface HideVisual {
  spot: HidingSpot;
  group: THREE.Group;
}

/** Low-poly, primitive-only first-person renderer. No external assets. */
export class GameRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world: World;
  private readonly doors: DoorVisual[] = [];
  private readonly fuses: FuseVisual[] = [];
  private readonly hideVisuals: HideVisual[] = [];
  private readonly monster = new THREE.Group();
  private readonly monsterLimbs: THREE.Mesh[] = [];
  private readonly monsterEyes: THREE.MeshStandardMaterial[] = [];
  private readonly flashlight: THREE.SpotLight;
  private readonly flashlightTarget = new THREE.Object3D();
  private readonly roomLights: THREE.PointLight[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private lastWidth = 0;
  private lastHeight = 0;

  constructor(canvas: HTMLCanvasElement, world: World) {
    this.world = world;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = false;

    this.scene.background = new THREE.Color(0x05070a);
    this.scene.fog = new THREE.FogExp2(0x05070a, 0.035);
    this.camera = new THREE.PerspectiveCamera(72, 1, 0.05, 90);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    const hemi = new THREE.HemisphereLight(0x6f8292, 0x11100f, 0.45);
    this.scene.add(hemi);
    const ambient = new THREE.AmbientLight(0x27313a, 0.36);
    this.scene.add(ambient);

    this.flashlight = new THREE.SpotLight(0xd8e6dc, 26, 22, Math.PI / 4.8, 0.48, 1.35);
    this.flashlight.position.set(0, 0, 0);
    this.flashlightTarget.position.set(0, 0, -1);
    this.camera.add(this.flashlight);
    this.camera.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;
    const closeGlow = new THREE.PointLight(0x8da39b, 0.45, 4, 2);
    this.camera.add(closeGlow);

    this.buildEnvironment();
    this.buildMonster();
    this.resize();
    window.addEventListener('resize', this.resize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.resize);
      this.resizeObserver.observe(canvas);
    }
  }

  private resize = (): void => {
    const canvas = this.renderer.domElement;
    const width = Math.max(1, canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, canvas.clientHeight || window.innerHeight);
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.lastWidth = width;
    this.lastHeight = height;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  };

  private mat(color: number, roughness = 0.88, emissive = 0x000000): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.08, emissive, emissiveIntensity: emissive ? 0.5 : 0 });
  }

  private box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    parent: THREE.Object3D = this.scene,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private buildEnvironment(): void {
    const floorMat = this.mat(0x171d20, 0.96);
    const wallMat = this.mat(0x283036, 0.92);
    const trimMat = this.mat(0x11171b, 0.8);
    const ceilingMat = this.mat(0x0d1216, 1);

    for (const room of this.world.rooms) {
      const b = room.bounds;
      const w = b.maxX - b.minX;
      const d = b.maxZ - b.minZ;
      const cx = (b.minX + b.maxX) / 2;
      const cz = (b.minZ + b.maxZ) / 2;
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), floorMat.clone());
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(cx, 0, cz);
      (floor.material as THREE.MeshStandardMaterial).color.setHex(room.ambientColor).multiplyScalar(0.42);
      this.scene.add(floor);
      this.box(w, 0.12, d, cx, 3.25, cz, ceilingMat);
      // A restrained pool of light makes each landmark readable without removing the dark.
      const light = new THREE.PointLight(room.ambientColor, 1.5, Math.max(w, d) * 0.85, 1.7);
      light.position.set(cx, 2.65, cz);
      this.scene.add(light);
      this.roomLights.push(light);
      this.addFloorMark(cx, cz, w, d);
    }

    for (const wall of this.world.structuralWalls) {
      const w = Math.max(0.08, wall.maxX - wall.minX);
      const d = Math.max(0.08, wall.maxZ - wall.minZ);
      this.box(w, 3.25, d, (wall.minX + wall.maxX) / 2, 1.62, (wall.minZ + wall.maxZ) / 2, wallMat);
      // Thin baseboard / hazard stripe gives the PSX geometry a readable edge.
      this.box(w + 0.02, 0.12, d + 0.02, (wall.minX + wall.maxX) / 2, 0.18, (wall.minZ + wall.maxZ) / 2, trimMat);
    }

    for (const door of this.world.doors.values()) this.buildDoor(door);
    for (const spot of this.world.hidingSpots) this.buildHidingSpot(spot);
    this.buildLandmarks();
    this.buildRoomSigns();
  }

  private addFloorMark(cx: number, cz: number, w: number, d: number): void {
    const material = new THREE.LineBasicMaterial({ color: 0x35434a, transparent: true, opacity: 0.28 });
    const points = [
      new THREE.Vector3(cx - w / 2 + 0.5, 0.012, cz - d / 2 + 0.5),
      new THREE.Vector3(cx + w / 2 - 0.5, 0.012, cz - d / 2 + 0.5),
      new THREE.Vector3(cx + w / 2 - 0.5, 0.012, cz + d / 2 - 0.5),
      new THREE.Vector3(cx - w / 2 + 0.5, 0.012, cz + d / 2 - 0.5),
      new THREE.Vector3(cx - w / 2 + 0.5, 0.012, cz - d / 2 + 0.5),
    ];
    this.scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material));
  }

  private buildDoor(door: DoorRuntime): void {
    const def = door.def;
    const group = new THREE.Group();
    const width = def.width;
    const panelMat = this.mat(def.isExit ? 0x493b2c : 0x354047, 0.72);
    const panel = def.axis === 'x'
      ? new THREE.Mesh(new THREE.BoxGeometry(width, 2.65, 0.13), panelMat)
      : new THREE.Mesh(new THREE.BoxGeometry(0.13, 2.65, width), panelMat);
    panel.position.y = 1.34;
    group.add(panel);
    const stripeMat = this.mat(def.isExit ? 0xb28a45 : 0x64717a, 0.6, def.isExit ? 0x3b2508 : 0x000000);
    if (def.axis === 'x') {
      this.box(width * 0.82, 0.12, 0.15, 0, 0.2, 0, stripeMat, panel);
      this.box(0.1, 0.1, 0.2, width * 0.34, -0.24, 0, stripeMat, panel);
    } else {
      this.box(0.15, 0.12, width * 0.82, 0, 0.2, 0, stripeMat, panel);
      this.box(0.2, 0.1, 0.1, 0, -0.24, width * 0.34, stripeMat, panel);
    }
    // Hinge at one side; the visual swing is independent of authoritative collision.
    if (def.axis === 'x') {
      group.position.set(def.x - width / 2, 0, def.z);
      panel.position.x = width / 2;
    } else {
      group.position.set(def.x, 0, def.z - width / 2);
      panel.position.z = width / 2;
    }
    this.scene.add(group);
    const frameMat = this.mat(0x11181c, 0.8);
    if (def.axis === 'x') {
      this.box(0.16, 2.9, 0.28, def.x - width / 2, 1.45, def.z, frameMat);
      this.box(0.16, 2.9, 0.28, def.x + width / 2, 1.45, def.z, frameMat);
    } else {
      this.box(0.28, 2.9, 0.16, def.x, 1.45, def.z - width / 2, frameMat);
      this.box(0.28, 2.9, 0.16, def.x, 1.45, def.z + width / 2, frameMat);
    }
    this.doors.push({ runtime: door, group, panel, axis: def.axis, width });
  }

  private buildHidingSpot(spot: HidingSpot): void {
    const group = new THREE.Group();
    group.position.set(spot.pos.x, 0, spot.pos.z);
    group.rotation.y = spot.facing;
    if (spot.type === 'locker') {
      const body = this.mat(0x39434a, 0.68);
      this.box(1.15, 2.25, 0.72, 0, 1.13, 0, body, group);
      const doorMat = this.mat(0x53616a, 0.62);
      this.box(0.92, 1.92, 0.06, 0, 1.18, 0.39, doorMat, group);
      for (let i = 0; i < 4; i++) this.box(0.58, 0.035, 0.07, 0, 1.72 + i * 0.1, 0.43, this.mat(0x172127), group);
      this.box(0.08, 0.28, 0.09, 0.32, 1.12, 0.45, this.mat(0xb08b4c, 0.45), group);
    } else if (spot.type === 'crate') {
      const crate = this.mat(0x51412e, 0.95);
      this.box(1.3, 0.85, 1.0, 0, 0.43, 0, crate, group);
      this.box(0.95, 0.72, 0.85, 0.12, 1.18, 0.02, crate, group);
      this.box(1.34, 0.08, 1.04, 0, 0.86, 0, this.mat(0x2d251d), group);
    } else {
      const dark = this.mat(0x11181c, 1);
      this.box(1.6, 2.5, 0.18, 0, 1.25, -0.25, dark, group);
      this.box(0.18, 2.5, 0.7, -0.72, 1.25, 0, dark, group);
      this.box(0.18, 2.5, 0.7, 0.72, 1.25, 0, dark, group);
      this.box(1.6, 0.18, 0.7, 0, 2.42, 0, dark, group);
    }
    this.scene.add(group);
    this.hideVisuals.push({ spot, group });
  }

  private buildLandmarks(): void {
    const metal = this.mat(0x3c494c, 0.55);
    const darkMetal = this.mat(0x1b2529, 0.7);
    const red = this.mat(0x572019, 0.5, 0x5a1008);
    // Generator bank.
    for (let i = 0; i < 3; i++) {
      this.box(1.25, 1.7, 1.5, -19.2 + i * 1.5, 0.85, -16.4, metal);
      this.box(0.75, 0.12, 0.1, -19.2 + i * 1.5, 1.25, -15.62, red);
    }
    // Boiler and pipes.
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.3, 2.6, 10), metal);
    boiler.position.set(18.2, 1.3, -15.7);
    this.scene.add(boiler);
    this.box(0.25, 2.7, 0.25, 18.2, 2.6, -15.7, darkMetal);
    // Atrium relay core: the central landmark and a useful visual anchor.
    const core = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.35, 2.2, 8), darkMetal);
    core.position.set(0, 1.1, -2);
    this.scene.add(core);
    const coreLight = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.12, 8), red);
    coreLight.position.set(0, 2.28, -2);
    this.scene.add(coreLight);
    const coreGlow = new THREE.PointLight(0x8e2418, 1.5, 7, 2);
    coreGlow.position.set(0, 2.1, -2);
    this.scene.add(coreGlow);
    // Supply crates in the south conduit.
    for (let i = 0; i < 3; i++) this.box(0.8, 0.65 + i * 0.1, 0.8, 5.8 + i * 0.75, 0.35, 8.2, this.mat(0x493b2b));
    // Exit bulkhead hazard markings.
    const exit = this.world.getDoor('d_exit');
    if (exit) {
      for (let i = -2; i <= 2; i++) {
        const stripe = this.box(0.28, 0.12, 0.17, i * 0.5, 2.55, 17.82, this.mat(0xb68b3e, 0.55, 0x2b1b05));
        stripe.rotation.z = i % 2 === 0 ? 0.35 : -0.35;
      }
    }
  }

  private textSprite(text: string, color = '#a9b7b8'): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(4,8,10,0.78)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = 'rgba(130,150,150,0.45)';
      ctx.strokeRect(3, 3, canvas.width - 6, canvas.height - 6);
      ctx.font = '600 30px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText(text.toUpperCase(), canvas.width / 2, canvas.height / 2);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(3.8, 0.72, 1);
    return sprite;
  }

  private buildRoomSigns(): void {
    for (const room of this.world.rooms) {
      const sprite = this.textSprite(room.landmark);
      sprite.position.set(room.center.x, 2.75, room.center.z);
      this.scene.add(sprite);
    }
    const exitSign = this.textSprite('EXIT // LOCKED', '#d2aa62');
    exitSign.position.set(0, 2.95, 17.65);
    this.scene.add(exitSign);
  }

  private buildMonster(): void {
    const skin = this.mat(0x202a2c, 0.92);
    const coat = this.mat(0x172023, 0.95);
    const body = this.box(0.72, 1.25, 0.42, 0, 1.25, 0, coat, this.monster);
    body.rotation.z = 0.03;
    this.box(0.58, 0.58, 0.5, 0, 2.02, 0, skin, this.monster);
    // Long arms and uneven legs make the silhouette readable in the flashlight.
    for (const side of [-1, 1]) {
      const arm = this.box(0.16, 1.18, 0.18, side * 0.48, 1.18, 0, skin, this.monster);
      arm.rotation.z = side * -0.12;
      this.monsterLimbs.push(arm);
      const leg = this.box(0.2, 0.9, 0.24, side * 0.2, 0.45, 0, coat, this.monster);
      this.monsterLimbs.push(leg);
    }
    for (const side of [-1, 1]) {
      const eyeMat = new THREE.MeshStandardMaterial({ color: 0xb33b2c, emissive: 0xb32218, emissiveIntensity: 1.8, roughness: 0.4 });
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 4), eyeMat);
      eye.position.set(side * 0.14, 2.08, -0.27);
      this.monster.add(eye);
      this.monsterEyes.push(eyeMat);
    }
    const aura = new THREE.PointLight(0x7d1d15, 0.5, 4, 2);
    aura.position.set(0, 1.8, 0);
    this.monster.add(aura);
    this.monster.position.set(0, 0, -12);
    this.scene.add(this.monster);
  }

  update(snapshot: RenderSnapshot): void {
    const hiddenSpot = snapshot.hidingSpotId
      ? this.hideVisuals.find((h) => h.spot.id === snapshot.hidingSpotId)
      : undefined;
    const eyeHeight = snapshot.hidden ? 1.42 : CONFIG.player.eyeHeight;
    this.camera.position.set(snapshot.playerPos.x, eyeHeight + snapshot.bobOffset, snapshot.playerPos.z);
    this.camera.rotation.y = snapshot.playerYaw + Math.PI;
    this.camera.rotation.x = snapshot.playerPitch;
    this.flashlight.intensity = snapshot.hidden ? 8 : 26;

    for (const visual of this.doors) {
      const target = visual.runtime.open ? 1 : 0;
      visual.runtime.visualOpenAmount += (target - visual.runtime.visualOpenAmount) * 0.18;
      const amount = visual.runtime.visualOpenAmount;
      visual.group.rotation.y = (visual.axis === 'x' ? -1 : 1) * amount * Math.PI * 0.48;
    }
    for (const visual of this.hideVisuals) {
      visual.group.visible = !(snapshot.hidden && visual.spot.id === snapshot.hidingSpotId);
    }
    for (const visual of this.fuses) {
      visual.item = snapshot.fuses.find((f) => f.id === visual.item.id) ?? visual.item;
      visual.group.visible = !visual.item.collected;
      visual.group.rotation.y += 0.025;
      visual.group.position.y = 0.65 + Math.sin(snapshot.elapsed * 2.4 + visual.group.position.x) * 0.1;
      (visual.ring.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.2 + Math.sin(snapshot.elapsed * 4) * 0.35;
    }
    this.monster.position.set(snapshot.monsterPos.x, 0, snapshot.monsterPos.z);
    this.monster.rotation.y = snapshot.monsterYaw + Math.PI;
    const chase = snapshot.monsterState === 'CHASE';
    const speed = chase ? 12 : 5;
    this.monsterLimbs.forEach((limb, i) => {
      limb.rotation.x = Math.sin(snapshot.elapsed * speed + i * Math.PI) * (chase ? 0.48 : 0.2);
    });
    const eyeIntensity = chase ? 2.8 : 1.25;
    for (const material of this.monsterEyes) material.emissiveIntensity = eyeIntensity;
    for (const light of this.roomLights) light.intensity = 1.42 + Math.sin(snapshot.elapsed * 0.7 + light.position.x) * 0.08;
    if (hiddenSpot) {
      // Keep the camera just inside the hiding geometry; the HUD supplies the slat overlay.
      this.camera.position.y = 1.35;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** Rebuild fuse visuals when a new night places new items. */
  syncFuses(items: readonly FuseItem[]): void {
    for (const visual of this.fuses) this.scene.remove(visual.group);
    this.fuses.length = 0;
    for (const item of items) {
      const group = new THREE.Group();
      group.position.set(item.pos.x, 0.65, item.pos.z);
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.16, 0.42, 8),
        new THREE.MeshStandardMaterial({ color: 0xc49a4a, emissive: 0x6e4410, emissiveIntensity: 0.8, metalness: 0.5, roughness: 0.35 }),
      );
      group.add(body);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.3, 0.025, 5, 12),
        new THREE.MeshStandardMaterial({ color: 0xe0b55c, emissive: 0xa46b18, emissiveIntensity: 1.2 }),
      );
      ring.rotation.x = Math.PI / 2;
      group.add(ring);
      const glow = new THREE.PointLight(0xd59b3c, 1.0, 3.5, 2);
      group.add(glow);
      this.scene.add(group);
      this.fuses.push({ item, group, ring });
    }
  }

  dispose(): void {
    window.removeEventListener('resize', this.resize);
    this.resizeObserver?.disconnect();
    this.renderer.dispose();
  }
}
