import * as THREE from "three";
import { TrackballControls } from "three/examples/jsm/controls/TrackballControls.js";
import type { State } from "./api";
import type { DataSet } from "./controller";
import { bandHz, points, project, trace } from "./geometry";

export type Mode = "volume" | "planes" | "trace";
type Res = { dispose(): void };

/** Libera el grupo anterior y devuelve el nuevo: cada archivo posee sus recursos GPU. */
export function replaceResources(old: Res[], next: Res[]): Res[] {
  for (const r of old) r.dispose();
  return next;
}

const NOCHE = 0x15152d, NIEBLA = 0xf6f7fc, LAVANDA = 0xada5ff, MELOCOTON = 0xff9666;
const RATE = 48000, BLOCK = 4800, BANDS = 96, SIDES = 17;
// Escala Z: la duración completa (≤ 30 s) ocupa siempre ZLEN unidades; k = ZLEN / segundos.
// Con 30 s: 0,1 unidad por segundo frente a 2 de ancho lateral. El tiempo crece alejándose de la cámara (−z).
const ZLEN = 3;

// Brillo = energía: Noche→Lavanda (0…0,6) y Lavanda→Niebla (0,6…1). Índice = byte 1…255.
const LUT: THREE.Color[] = Array.from({ length: 256 }, (_, v) => {
  const t = (v - 1) / 254;
  return t < 0.6
    ? new THREE.Color(NOCHE).lerp(new THREE.Color(LAVANDA), 0.3 + (t / 0.6) * 0.7)
    : new THREE.Color(LAVANDA).lerp(new THREE.Color(NIEBLA), (t - 0.6) / 0.4);
});

function hz(y: number): string {
  const f = bandHz(y);
  return f >= 1000 ? `${f / 1000} kHz` : `${Math.round(f)} Hz`;
}

function texture(arr: Uint8Array, w: number, h: number): THREE.DataTexture {
  const d = new Uint8Array(w * h * 4);
  const bg = new THREE.Color(NOCHE).convertLinearToSRGB();
  for (let r = 0; r < h; r++)
    for (let t = 0; t < w; t++) {
      const v = arr[t * h + r];
      const c = v ? LUT[v].clone().convertLinearToSRGB() : bg;
      const i = (r * w + t) * 4;
      d[i] = c.r * 255; d[i + 1] = c.g * 255; d[i + 2] = c.b * 255; d[i + 3] = 255;
    }
  const tex = new THREE.DataTexture(d, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createScene(canvas: HTMLCanvasElement) {
  // Lanza si no hay WebGL 2: main.ts muestra el diagnóstico.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(NOCHE);
  renderer.setScissorTest(true);

  const fixed: Res[] = []; // vive tanto como la escena
  let file: Res[] = []; // vive tanto como el archivo
  let fileObjs: Array<{ parent: THREE.Object3D; o: THREE.Object3D }> = [];
  let data: DataSet | null = null;
  let mode: Mode = "volume";
  let w = 1, h = 1;

  function label(text: string, parent: THREE.Object3D, res: Res[], pos: THREE.Vector3, size = 0.09, cx = 0.5, color = NIEBLA) {
    const c = document.createElement("canvas");
    const g = c.getContext("2d")!;
    const font = '500 32px "IBM Plex Mono", Consolas, monospace';
    g.font = font;
    c.width = Math.ceil(g.measureText(text).width) + 8;
    c.height = 44;
    g.font = font;
    g.fillStyle = "#" + new THREE.Color(color).getHexString();
    g.textBaseline = "middle";
    g.fillText(text, 4, 22);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map, depthTest: false, transparent: true });
    const s = new THREE.Sprite(mat);
    s.center.set(cx, 0.5);
    s.scale.set((c.width / c.height) * size, size, 1);
    s.position.copy(pos);
    s.renderOrder = 10;
    parent.add(s);
    res.push(map, mat);
    return s;
  }
  const mat = <T extends THREE.Material>(m: T, res: Res[] = fixed) => (res.push(m), m);
  const geo = <T extends THREE.BufferGeometry>(g: T, res: Res[] = fixed) => (res.push(g), g);
  const lines = (pts: number[][], res: Res[] = fixed, color = NIEBLA) =>
    new THREE.LineSegments(
      geo(new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p))), res),
      mat(new THREE.LineBasicMaterial({ color }), res),
    );

  // ---- Volumen 3D ----
  const sceneVol = new THREE.Scene();
  const vol = new THREE.Group();
  vol.position.set(0, -0.5, ZLEN / 2);
  sceneVol.add(vol);
  vol.add(lines([[-1, 0, 0, 1, 0, 0], [-1, 0, 0, -1, 1, 0], [-1, 0, 0, -1, 0, -ZLEN]].flatMap((l) => [[l[0], l[1], l[2]], [l[3], l[4], l[5]]])));
  label("Izquierda", vol, fixed, new THREE.Vector3(-1, -0.1, 0), 0.09, 0.5);
  label("Derecha", vol, fixed, new THREE.Vector3(1, -0.1, 0), 0.09, 0.5);
  for (let i = 0; i <= 3; i++) label(hz(i / 3), vol, fixed, new THREE.Vector3(-1.05, i / 3, 0), 0.09, 1);
  const playPlane = new THREE.Group();
  playPlane.add(new THREE.Mesh(
    geo(new THREE.PlaneGeometry(2, 1).translate(0, 0.5, 0)),
    mat(new THREE.MeshBasicMaterial({ color: MELOCOTON, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false })),
  ));
  const border = new THREE.LineLoop(
    geo(new THREE.BufferGeometry().setFromPoints([[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([x, y]) => new THREE.Vector3(x, y, 0)))),
    mat(new THREE.LineBasicMaterial({ color: NOCHE })),
  );
  playPlane.add(border);
  vol.add(playPlane);
  const volData = new THREE.Group();
  vol.add(volData);

  // ---- Proyecciones 2D (dos filas, una cámara ortográfica cada una) ----
  const scenePl = new THREE.Scene();
  const ROW_Y = [0, -3];
  const cams = ROW_Y.map(() => new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 10));
  cams.forEach((c) => c.position.z = 5);
  let qw = 1; // ancho del cuadro en unidades de mundo, según la proporción de la ventana
  const anchors: Array<{ o: THREE.Object3D; fx: number; dx: number; y: number }> = [];
  const place = (o: THREE.Object3D, fx: number, dx: number, y: number) => anchors.push({ o, fx, dx, y });
  const cursors = ROW_Y.map((yo) => {
    const g = new THREE.Group();
    const bar = (cw: number, color: number, z: number) => {
      const m = new THREE.Mesh(geo(new THREE.PlaneGeometry(1, 1)), mat(new THREE.MeshBasicMaterial({ color })));
      m.scale.set(cw, 1.04, 1); m.position.z = z;
      g.add(m);
    };
    bar(0.02, NOCHE, 0.1); bar(0.008, MELOCOTON, 0.2); // borde Noche sobre los datos
    g.position.y = yo + 0.5;
    scenePl.add(g);
    return g;
  });
  const yFor = (row: number, y: number) => ROW_Y[row] + y;
  label("Frecuencia × tiempo", scenePl, fixed, new THREE.Vector3(), 0.07, 0); place(scenePl.children.at(-1)!, 0, 0, yFor(0, 1.08));
  label("Balance × tiempo", scenePl, fixed, new THREE.Vector3(), 0.07, 0); place(scenePl.children.at(-1)!, 0, 0, yFor(1, 1.08));
  for (let i = 0; i <= 3; i++) {
    label(hz(i / 3), scenePl, fixed, new THREE.Vector3(), 0.06, 1); place(scenePl.children.at(-1)!, 0, -0.03, yFor(0, i / 3));
  }
  [["Izquierda", 0.5 / SIDES], ["Centro", 0.5], ["Derecha", 1 - 0.5 / SIDES]].forEach(([t, y]) => {
    label(t as string, scenePl, fixed, new THREE.Vector3(), 0.06, 1); place(scenePl.children.at(-1)!, 0, -0.03, yFor(1, y as number));
  });
  label("Tiempo (s)", scenePl, fixed, new THREE.Vector3(), 0.07, 0.5); place(scenePl.children.at(-1)!, 0.5, 0, yFor(1, -0.2));

  // ---- Microscopio ----
  const sceneTr = new THREE.Scene();
  const edges = new THREE.LineSegments(
    geo(new THREE.EdgesGeometry(new THREE.BoxGeometry(2, 2, 2))),
    mat(new THREE.LineBasicMaterial({ color: LAVANDA, transparent: true, opacity: 0.35 })),
  );
  sceneTr.add(edges);
  const trPos = new THREE.BufferAttribute(new Float32Array(BLOCK * 3), 3);
  const trGeo = geo(new THREE.BufferGeometry());
  trGeo.setAttribute("position", trPos);
  const line = new THREE.Line(trGeo, mat(new THREE.LineBasicMaterial({ color: LAVANDA })));
  line.frustumCulled = false;
  sceneTr.add(line);
  const dotGeo = geo(new THREE.BufferGeometry());
  dotGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
  const dots: THREE.Points[] = [];
  for (const [color, size] of [[NOCHE, 13], [MELOCOTON, 7]] as const) {
    const p = new THREE.Points(dotGeo, mat(new THREE.PointsMaterial({ color, size, sizeAttenuation: false })));
    p.frustumCulled = false;
    dots.push(p);
    sceneTr.add(p);
  }
  label("Canal izquierdo", sceneTr, fixed, new THREE.Vector3(0, 1.15, 0), 0.1);
  label("Retardo 0,5 ms", sceneTr, fixed, new THREE.Vector3(0, -1.15, 0), 0.1);
  label("−1", sceneTr, fixed, new THREE.Vector3(-1.1, 0, 0), 0.08);
  label("+1", sceneTr, fixed, new THREE.Vector3(1.1, 0, 0), 0.08);
  let traceEnd = -1;

  // ---- Cámara y controles (volumen y microscopio) ----
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50);
  camera.position.set(3.2, 1.7, 5.2);
  const controls = new TrackballControls(camera, canvas);
  controls.noPan = true;
  controls.staticMoving = true; // sin inercia: la cámara nunca se mueve sola
  controls.minDistance = 1.5;
  controls.maxDistance = 12;
  controls.rotateSpeed = 3;
  controls.keys = ["", "", ""]; // sin A/S/D de TrackballControls: el teclado lo gestiona key()

  function layout() {
    const ww = (1.5 * w) / (h / 2);
    qw = ww - 0.45;
    cams.forEach((c, i) => {
      c.left = -0.32; c.right = ww - 0.32; c.top = ROW_Y[i] + 1.2; c.bottom = ROW_Y[i] - 0.3;
      c.updateProjectionMatrix();
    });
    for (const a of anchors) a.o.position.set(a.fx * qw + a.dx, a.y, 0.3);
    for (const q of quads) q.scale.x = qw;
  }
  const quads: THREE.Mesh[] = [];

  function resize() {
    w = Math.max(1, canvas.clientWidth);
    h = Math.max(1, canvas.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    controls.handleResize();
    layout();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  const api = {
    load(d: DataSet) {
      for (const f of fileObjs) f.parent.remove(f.o);
      fileObjs = []; quads.length = 0;
      for (let i = anchors.length - 1; i >= 0; i--) if (anchors[i].o.userData.file) anchors.splice(i, 1);
      const res: Res[] = [];
      const add = (parent: THREE.Object3D, o: THREE.Object3D) => (parent.add(o), fileObjs.push({ parent, o }), o);
      data = d;
      traceEnd = -1;
      const dur = Math.max(d.info.frames / RATE, 1e-3);
      const k = ZLEN / dur;
      volData.scale.z = -k;

      const { xyz, levels } = points(d.volume, d.info.frames);
      const col = new Float32Array(levels.length * 3);
      levels.forEach((v, i) => { col[i * 3] = LUT[v].r; col[i * 3 + 1] = LUT[v].g; col[i * 3 + 2] = LUT[v].b; });
      const g = geo(new THREE.BufferGeometry(), res);
      g.setAttribute("position", new THREE.BufferAttribute(xyz, 3));
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      const pts = new THREE.Points(g, mat(new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true }), res));
      add(volData, pts);
      const durTxt = `${Math.round(dur * 10) / 10} s`.replace(".", ",");
      for (const [t, z] of [["0 s", 0], [durTxt, -ZLEN]] as const)
        add(vol, label(t, vol, res, new THREE.Vector3(-1.05, 0, z), 0.09, 1));
      add(vol, label("Tiempo (s)", vol, res, new THREE.Vector3(-1.05, 0.5, -ZLEN / 2), 0.09, 1));

      const blocks = Math.floor(d.volume.length / (BANDS * SIDES));
      const { bands, sides } = project(d.volume);
      [[bands, BANDS], [sides, SIDES]].forEach(([arr, rows], i) => {
        const tex = texture(arr as Uint8Array, blocks, rows as number);
        res.push(tex);
        const q = new THREE.Mesh(
          geo(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0), res),
          mat(new THREE.MeshBasicMaterial({ map: tex }), res),
        );
        q.position.y = ROW_Y[i];
        quads.push(q);
        add(scenePl, q);
        const span = Math.min(1, dur / (blocks * 0.1));
        for (const [t, fx] of [["0 s", 0], [durTxt, span]] as const) {
          const s = label(t, scenePl, res, new THREE.Vector3(), 0.06, 0.5);
          s.userData.file = true;
          fileObjs.push({ parent: scenePl, o: s });
          place(s, fx, 0, ROW_Y[i] - 0.08);
        }
      });
      file = replaceResources(file, res);
      layout();
    },
    view(m: Mode) {
      mode = m;
      controls.enabled = m !== "planes";
    },
    draw(state: State | null) {
      const frames = data?.info.frames ?? 0;
      const frame = Math.min(Math.max(0, state?.frame ?? 0), frames);
      const sec = frame / RATE;
      const dur = Math.max(frames / RATE, 1e-3);
      renderer.setScissorTest(true);
      if (mode === "planes") {
        const blocks = data ? Math.floor(data.volume.length / (BANDS * SIDES)) : 1;
        const x = Math.min(1, frame / RATE / (blocks * 0.1)) * qw;
        cursors.forEach((c) => (c.position.x = x));
        cams.forEach((c, i) => {
          const r = i === 0 ? [0, h / 2] : [0, 0];
          renderer.setViewport(r[0], r[1], w, h / 2);
          renderer.setScissor(r[0], r[1], w, h / 2);
          renderer.render(scenePl, c);
        });
        return;
      }
      renderer.setViewport(0, 0, w, h);
      renderer.setScissor(0, 0, w, h);
      controls.update();
      if (mode === "volume") {
        playPlane.position.z = -(sec / dur) * ZLEN;
        renderer.render(sceneVol, camera);
        return;
      }
      if (data) {
        const end = state && (state.phase === "playing" || state.frame > 0) ? frame : BLOCK;
        if (end !== traceEnd) {
          traceEnd = end;
          const t = trace(data.left, end);
          (trPos.array as Float32Array).set(t);
          trPos.needsUpdate = true;
          trGeo.setDrawRange(0, t.length / 3);
          const dot = dotGeo.getAttribute("position") as THREE.BufferAttribute;
          const n = t.length / 3;
          dot.setXYZ(0, n ? t[(n - 1) * 3] : 0, n ? t[(n - 1) * 3 + 1] : 0, n ? t[(n - 1) * 3 + 2] : 0);
          dot.needsUpdate = true;
        }
      }
      const started = !!state && (state.phase === "playing" || state.frame > 0);
      dots.forEach((d) => (d.visible = started)); // sin punto en la vista previa inicial
      renderer.render(sceneTr, camera);
    },
    stats: () => ({ ...renderer.info.memory, programs: renderer.info.programs?.length ?? 0 }),
    reset() {
      controls.reset();
    },
    /** Teclas de cámara: flechas rotan, +/− acercan. Devuelve true si la tecla se consumió. */
    key(k: string): boolean {
      if (mode === "planes") return false;
      if (k === "r" || k === "R") return api.reset(), true;
      if (k === "+" || k === "=" || k === "-" || k === "_") {
        const f = k === "+" || k === "=" ? 0.9 : 1.1;
        const d = Math.min(controls.maxDistance, Math.max(controls.minDistance, camera.position.length() * f));
        camera.position.setLength(d);
        return true;
      }
      const a = 0.12;
      const ang = { ArrowLeft: a, ArrowRight: -a, ArrowUp: a, ArrowDown: -a }[k];
      if (ang === undefined) return false;
      const axis = k === "ArrowLeft" || k === "ArrowRight"
        ? camera.up.clone().normalize()
        : new THREE.Vector3().crossVectors(camera.up, camera.position).normalize();
      camera.position.applyAxisAngle(axis, ang);
      camera.up.applyAxisAngle(axis, ang);
      return true;
    },
    dispose() {
      ro.disconnect();
      controls.dispose();
      file = replaceResources(file, []);
      replaceResources(fixed, []);
      renderer.dispose();
    },
  };
  return api;
}
