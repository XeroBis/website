import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { RoomGeometry, worldBoxes } from './geometry';
import { Item, Opening } from './model';
import { openingHeights, solidParts, wallOf, wallPanels } from './openings';
import { themeTick } from './theme-tick';

interface Three {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  sun: THREE.DirectionalLight;
  room: THREE.Group;
  items: THREE.Group;
}

const GRID = 50;

/** The room in 3D: the plan's x → x, its y → z, heights → y. Drag to orbit,
 * right-drag to pan, wheel to zoom, click a piece to select it. */
@Component({
  selector: 'ab-room-scene',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div #host class="scene-host"></div>
    @if (unsupported()) {
      <p class="scene-unsupported">{{ 'rooms.no3d' | translate }}</p>
    }
  `,
  host: { class: 'room-scene' },
})
export class RoomScene {
  readonly geometry = input.required<RoomGeometry>();
  readonly height = input.required<number>();
  /** Doors and windows, cut out of the walls. */
  readonly openings = input<Opening[]>([]);
  readonly items = input.required<Item[]>();
  readonly selectedId = input<number | null>(null);
  readonly collisions = input<Set<number>>(new Set());
  /** Pieces tinted orange: off the floor, or in the way of a door. */
  readonly warned = input<Set<number>>(new Set());
  /** Off: only the floor under the pieces (the furniture catalogue's preview). */
  readonly walls = input(true);
  /** Changing it frames the whole room again (another room was opened). */
  readonly roomId = input<number | null>(null);

  readonly selectItem = output<number | null>();

  protected readonly unsupported = signal(false);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private readonly destroyRef = inject(DestroyRef);
  private readonly three = signal<Three | null>(null);
  private readonly theme = themeTick();

  constructor() {
    afterNextRender(() => this.start());
    effect(() => {
      const t = this.three();
      if (t) this.buildRoom(t, this.geometry(), this.height(), this.openings());
    });
    effect(() => {
      const t = this.three();
      if (t) this.buildItems(t);
    });
    effect(() => {
      this.theme();
      const t = this.three();
      const tray = getComputedStyle(this.host().nativeElement).getPropertyValue('--tl-tray').trim();
      if (t && tray) t.scene.background = new THREE.Color(tray);
    });
    effect(() => {
      this.roomId();
      if (this.three()) this.frame();
    });
  }

  /** Frames the whole room, seen from the front-right and above. */
  frame(): void {
    const t = this.three();
    if (!t) return;
    const b = this.geometry().bbox;
    const h = this.height();
    const radius = Math.hypot(b.x1 - b.x0, b.y1 - b.y0, h) / 2;
    const half = THREE.MathUtils.degToRad(t.camera.fov / 2);
    const distance = (radius / Math.sin(half) / Math.min(1, t.camera.aspect)) * 0.95;
    t.controls.target.set((b.x0 + b.x1) / 2, h * 0.25, (b.y0 + b.y1) / 2);
    const direction = new THREE.Vector3(0.35, 0.75, 0.85).normalize();
    t.camera.position.copy(t.controls.target).addScaledVector(direction, distance);
    t.controls.update();
  }

  private start(): void {
    const el = this.host().nativeElement;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      this.unsupported.set(true);
      return;
    }
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.append(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 1, 50000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a99, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    scene.add(sun, sun.target);
    const room = new THREE.Group();
    const items = new THREE.Group();
    scene.add(room, items);

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    let framed = false;
    const observer = new ResizeObserver(() => {
      resize();
      // Frame once the pane has its real size: the distance depends on its shape.
      if (!framed && el.clientWidth) {
        framed = true;
        this.frame();
      }
    });
    observer.observe(el);

    // A click, not a drag, selects the piece under the pointer.
    const ray = new THREE.Raycaster();
    let down: [number, number] | null = null;
    renderer.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
    renderer.domElement.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const r = renderer.domElement.getBoundingClientRect();
      const pointer = new THREE.Vector2(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        -((e.clientY - r.top) / r.height) * 2 + 1,
      );
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(items.children, false)[0];
      this.selectItem.emit(hit ? (hit.object.userData['id'] as number) : null);
    });

    renderer.setAnimationLoop(() => {
      controls.update();
      renderer.render(scene, camera);
    });
    this.destroyRef.onDestroy(() => {
      observer.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      dispose(room);
      dispose(items);
      renderer.dispose();
    });
    this.three.set({ renderer, scene, camera, controls, sun, room, items });
  }

  private buildRoom(t: Three, geometry: RoomGeometry, h: number, openings: Opening[]): void {
    dispose(t.room);
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

    const floorMaterial = new THREE.MeshStandardMaterial({ color: 0xf6f1e7 });
    const grid: THREE.Vector3[] = [];
    for (const c of geometry.cells) {
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(c.x1 - c.x0, c.y1 - c.y0),
        floorMaterial,
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.set((c.x0 + c.x1) / 2, 0, (c.y0 + c.y1) / 2);
      floor.receiveShadow = true;
      t.room.add(floor);
      for (let x = Math.ceil(c.x0 / GRID) * GRID; x < c.x1; x += GRID) {
        grid.push(v(x, 0.3, c.y0), v(x, 0.3, c.y1));
      }
      for (let z = Math.ceil(c.y0 / GRID) * GRID; z < c.y1; z += GRID) {
        grid.push(v(c.x0, 0.3, z), v(c.x1, 0.3, z));
      }
    }
    t.room.add(lines(grid, 0xd9d4c8));

    const wallMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.12,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const edges: THREE.Vector3[] = [];
    for (const w of this.walls() ? geometry.walls : []) {
      const at = (along: number, z: number) => (w.v ? v(w.c, z, along) : v(along, z, w.c));
      for (const p of wallPanels(w, openings, h)) {
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(p.b - p.a, p.z1 - p.z0), wallMaterial);
        panel.position.copy(at((p.a + p.b) / 2, (p.z0 + p.z1) / 2));
        if (w.v) panel.rotation.y = Math.PI / 2;
        t.room.add(panel);
      }
      // No line across the floor of a doorway.
      const doors = openings.filter((o) => o.kind === 'door');
      for (const [a, b] of solidParts(w, doors)) edges.push(at(a, 0), at(b, 0));
      edges.push(at(w.a, h), at(w.b, h), at(w.a, 0), at(w.a, h));
      for (const o of openings.filter((o) => wallOf([w], o))) {
        const [z0, z1] = openingHeights(o, h);
        const [a, b] = [o.at, o.at + o.w];
        edges.push(at(a, z0), at(a, z1), at(b, z0), at(b, z1), at(a, z1), at(b, z1));
        if (o.kind === 'window') edges.push(at(a, z0), at(b, z0));
      }
    }
    t.room.add(lines(edges, 0x555566));

    const b = geometry.bbox;
    const cx = (b.x0 + b.x1) / 2;
    const cz = (b.y0 + b.y1) / 2;
    const r = Math.max(b.x1 - b.x0, b.y1 - b.y0, h);
    t.sun.position.set(cx - r * 0.25, r * 1.6, cz + r * 0.4);
    t.sun.target.position.set(cx, 0, cz);
    Object.assign(t.sun.shadow.camera, {
      left: -r,
      right: r,
      top: r,
      bottom: -r,
      near: 1,
      far: r * 5,
    });
    t.sun.shadow.camera.updateProjectionMatrix();
  }

  private buildItems(t: Three): void {
    const selected = this.selectedId();
    const collisions = this.collisions();
    const warned = this.warned();
    dispose(t.items);
    for (const item of this.items()) {
      const on = item.id === selected;
      const emissive = collisions.has(item.id)
        ? 0x771111
        : warned.has(item.id)
          ? 0x6a3a00
          : on
            ? 0x2a2a2a
            : 0x000000;
      for (const b of worldBoxes(item)) {
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(b.x1 - b.x0, b.z1 - b.z0, b.y1 - b.y0),
          new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.8, emissive }),
        );
        mesh.position.set((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, (b.y0 + b.y1) / 2);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData['id'] = item.id;
        const outline = new THREE.LineSegments(
          new THREE.EdgesGeometry(mesh.geometry),
          new THREE.LineBasicMaterial({
            color: on ? 0x000000 : 0x333333,
            transparent: true,
            opacity: on ? 1 : 0.35,
          }),
        );
        mesh.add(outline);
        t.items.add(mesh);
      }
    }
  }
}

function lines(points: THREE.Vector3[], color: number): THREE.LineSegments {
  return new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color }),
  );
}

/** Frees a group's geometries and materials, then empties it. */
function dispose(group: THREE.Group): void {
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material;
    if (material) (Array.isArray(material) ? material : [material]).forEach((m) => m.dispose());
  });
  group.clear();
}
