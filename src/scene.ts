import * as THREE from "three";
import { TrackballControls } from "three/examples/jsm/controls/TrackballControls.js";
import type { DataSet } from "./controller";
import { points, project, trace } from "./geometry";
import type { Presentation, Span } from "./presentation";
import { createCameras, cutoff, fitDistance, formatHz, visibleLevel } from "./viewSettings";

export type Mode = "volume" | "planes" | "trace";
type Res = { dispose(): void };

/** Solo el modo espacial activo recibe el ratón; en 2D ninguno. Nunca restablece cámaras (R1). */
export function activateControls(mode: Mode, controls: Record<"volume" | "trace", { enabled: boolean }>): void {
  controls.volume.enabled = mode === "volume";
  controls.trace.enabled = mode === "trace";
}

/** Libera el grupo anterior y devuelve el nuevo: cada archivo posee sus recursos GPU. */
export function replaceResources(old: Res[], next: Res[]): Res[] {
  for (const r of old) r.dispose();
  return next;
}

export type Indicators = { marker: "none" | "selection" | "audio"; tip: boolean; range: Span | null };

/** Qué indicadores se ven: selección (violeta, rombo), escucha o último instante presentado (naranja) o ninguno. La punta exige una terna: F > 2d. */
export function indicators(p: Presentation | null, delay: number): Indicators {
  const marker: Indicators["marker"] = !p ? "none"
    : p.kind === "inspection" ? "selection"
    : p.kind === "playing" || p.kind === "ended" || p.frame > 0 ? "audio" : "none";
  return { marker, tip: marker !== "none" && p!.frame > 2 * delay, range: marker === "none" ? null : p!.focus };
}

type Gone = { remove(o: never): void };

/** Quita objetos, marcas y recursos del archivo actual y devuelve el hueco vacío; repetirlo no libera dos veces. */
export function clearFile<O extends { parent: Gone; o: unknown }, M extends { el: { remove(): void }; file: boolean }>(
  f: { res: Res[]; objs: O[]; marks: M[] },
): { res: Res[]; objs: O[]; marks: M[] } {
  for (const x of f.objs) x.parent.remove(x.o as never);
  return { res: replaceResources(f.res, []), objs: [], marks: f.marks.filter((m) => !m.file || (m.el.remove(), false)) };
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

const SRGB = LUT.map((c) => c.clone().convertLinearToSRGB());
const BG = new THREE.Color(NOCHE).convertLinearToSRGB();
const CONTEXT = 0.15; // opacidad del contexto fuera de la franja de enfoque

/** Rellena la textura con el mismo corte que 3D; las columnas fuera de `range` se atenúan sin renormalizar. */
function paint(d: Uint8Array, arr: Uint8Array, w: number, h: number, db: number, range: [number, number] | null) {
  for (let r = 0; r < h; r++)
    for (let t = 0; t < w; t++) {
      const v = visibleLevel(arr[t * h + r], db);
      const c = v ? SRGB[v] : BG;
      const a = range && (t < range[0] || t > range[1]) && v ? CONTEXT : 1;
      const i = (r * w + t) * 4;
      d[i] = (c.r * a + BG.r * (1 - a)) * 255; d[i + 1] = (c.g * a + BG.g * (1 - a)) * 255; d[i + 2] = (c.b * a + BG.b * (1 - a)) * 255; d[i + 3] = 255;
    }
}

function texture(w: number, h: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  return tex;
}

const PT_VERT = `
uniform float uCut, uFocus, uMin, uMax, uPass, uSize;
attribute vec3 aCol; attribute vec2 aInfo; // x = byte, y = bloque temporal
varying vec3 vCol;
void main() {
  bool inside = aInfo.y >= uMin && aInfo.y <= uMax;
  bool drop = aInfo.x < uCut || (uFocus > 0.5 && (uPass < 0.5 ? !inside : inside));
  vCol = aCol;
  gl_PointSize = uSize;
  gl_Position = drop ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const PT_FRAG = `
uniform float uMix; uniform vec3 uBg; varying vec3 vCol;
void main() {
  gl_FragColor = vec4(mix(uBg, vCol, uMix), 1.0);
  #include <colorspace_fragment>
}`;

export function createScene(canvas: HTMLCanvasElement, overlay?: HTMLElement, guide?: HTMLElement) {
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

  // Marcas en coordenadas de pantalla (HTML, ≥ 13 px): se proyectan cada cuadro y nunca se invierten al girar.
  type Mark = { el: HTMLElement; parent: THREE.Object3D; pos: THREE.Vector3; mode: Mode; essential: boolean; ax: number; file: boolean; len: number; at?: { row: number; fx: number; dx: number; y: number } };
  let marks: Mark[] = [];
  const mark = (text: string, parent: THREE.Object3D, pos: THREE.Vector3, mode: Mode, essential: boolean, ax = 0.5, file = false, at?: Mark["at"]) => {
    const el = document.createElement("span");
    el.className = "marca";
    el.textContent = text;
    el.hidden = true;
    overlay?.appendChild(el);
    marks.push({ el, parent, pos, mode, essential, ax, file, len: text.length, at });
  };
  const ownGuide = !guide && !!overlay; // sin fila propia, la guía vive en la capa de marcas
  if (ownGuide) guide = overlay!.appendChild(Object.assign(document.createElement("p"), { className: "guia" }));
  const GUIDE: Record<Mode, string> = {
    volume: "Origen: 0 s; el tiempo avanza hacia el fondo, hasta el final del clip · Graves abajo, agudos arriba · Izquierda y Derecha son los canales del audio, no de la pantalla",
    trace: "Canal izquierdo: x = L[n], y = L[n−d], z = L[n−2d], con el retardo d y la persistencia elegidos. El origen es el silencio; el tiempo avanza a lo largo del trazo hasta la punta naranja",
    planes: "Arriba: eje Frecuencia (graves abajo, agudos arriba). Abajo: eje Balance (Izquierda/Derecha). El tiempo avanza hacia la derecha",
  };
  if (guide) guide.textContent = GUIDE.volume;
  function placeMarks(camV: THREE.Camera) {
    const placed: Array<[number, number, number, number]> = [];
    const v = new THREE.Vector3();
    for (const essential of [true, false])
      for (const m of marks) {
        if (m.essential !== essential) continue;
        const cam = m.at ? cams[m.at.row] : camV;
        const hh = m.at ? h / 2 : h, off = m.at ? m.at.row * hh : 0; // filas 2D: mitades de la ventana
        const ok = m.mode === mode && (v.copy(m.pos), m.parent.localToWorld(v), v.project(cam), v.z < 1 && Math.abs(v.x) <= 1.02 && Math.abs(v.y) <= 1.02);
        let hide = !ok;
        if (ok) {
          const bw = m.len * 8.5 + 6, bh = 18, x = ((v.x + 1) / 2) * w, y = off + ((1 - v.y) / 2) * hh;
          const r: [number, number, number, number] = [x - bw * m.ax, y - bh / 2, x - bw * m.ax + bw, y + bh / 2];
          // las marcas intermedias ceden si se cruzan con otra ya colocada
          hide = !essential && placed.some((p) => r[0] < p[2] && r[2] > p[0] && r[1] < p[3] && r[3] > p[1]);
          if (!hide) {
            placed.push(r);
            m.el.style.transform = `translate(${x}px,${y}px) translate(${-m.ax * 100}%,-50%)`;
          }
        }
        m.el.hidden = hide;
      }
  }
  const mat = <T extends THREE.Material>(m: T, res: Res[] = fixed) => (res.push(m), m);
  const geo = <T extends THREE.BufferGeometry>(g: T, res: Res[] = fixed) => (res.push(g), g);
  // Materiales del marcador temporal: naranja al escuchar, violeta (Lavanda sobre Noche) al inspeccionar.
  const tinted: Array<{ color: THREE.Color }> = [];
  const tint = <T extends THREE.Material & { color: THREE.Color }>(m: T) => (tinted.push(m), mat(m));
  const rhombs: THREE.Object3D[] = []; // rombo de selección con borde Noche, solo en inspección
  const rhombGeo = geo(new THREE.CircleGeometry(1, 4));
  const rhombus = (parent: THREE.Object3D, x: number, y: number, z: number, r: number) => {
    const g = new THREE.Group();
    for (const [color, sc, dz] of [[NOCHE, 1.5, 0], [LAVANDA, 1, 0.001]] as const) {
      const m = new THREE.Mesh(rhombGeo, mat(new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })));
      m.scale.set(r * sc, r * sc, 1); m.position.z = dz; m.renderOrder = 6;
      g.add(m);
    }
    g.position.set(x, y, z);
    parent.add(g);
    rhombs.push(g);
  };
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
  mark("Izquierda", vol, new THREE.Vector3(-1, -0.1, 0), "volume", true);
  mark("Derecha", vol, new THREE.Vector3(1, -0.1, 0), "volume", true);
  for (let i = 0; i <= 3; i++) mark(formatHz(i / 3), vol, new THREE.Vector3(-1.05, i / 3, 0), "volume", i % 3 === 0, 1);
  const playPlane = new THREE.Group();
  playPlane.add(new THREE.Mesh(
    geo(new THREE.PlaneGeometry(2, 1).translate(0, 0.5, 0)),
    tint(new THREE.MeshBasicMaterial({ color: MELOCOTON, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false })),
  ));
  const border = new THREE.LineLoop(
    geo(new THREE.BufferGeometry().setFromPoints([[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([x, y]) => new THREE.Vector3(x, y, 0)))),
    mat(new THREE.LineBasicMaterial({ color: NOCHE })),
  );
  playPlane.add(border);
  const edge = new THREE.LineLoop(border.geometry, tint(new THREE.LineBasicMaterial({ color: MELOCOTON }))); // contorno naranja sobre borde Noche
  border.scale.set(1.01, 1.01, 1);
  playPlane.add(edge);
  rhombus(playPlane, 0, 1.1, 0, 0.06);
  vol.add(playPlane);
  const volData = new THREE.Group();
  vol.add(volData);

  // ---- Proyecciones 2D (dos filas, una cámara ortográfica cada una) ----
  const scenePl = new THREE.Scene();
  const ROW_Y = [0, -3];
  const cams = ROW_Y.map(() => new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 10));
  cams.forEach((c) => c.position.z = 5);
  let qw = 1; // ancho del cuadro en unidades de mundo, según la proporción de la ventana
  const cursors = ROW_Y.map((yo) => {
    const g = new THREE.Group();
    const bar = (cw: number, color: number, z: number) => {
      const m = new THREE.Mesh(geo(new THREE.PlaneGeometry(1, 1)), color === MELOCOTON ? tint(new THREE.MeshBasicMaterial({ color })) : mat(new THREE.MeshBasicMaterial({ color })));
      m.scale.set(cw, 1.04, 1); m.position.z = z;
      g.add(m);
    };
    bar(0.02, NOCHE, 0.1); bar(0.008, MELOCOTON, 0.2); // borde Noche sobre los datos
    g.position.y = yo + 0.5;
    rhombus(g, 0, 0.57, 0.25, 0.04);
    scenePl.add(g);
    return g;
  });
  const yFor = (row: number, y: number) => ROW_Y[row] + y;
  const mark2d = (t: string, row: number, fx: number, dx: number, y: number, ax: number, essential: boolean, file = false) =>
    mark(t, scenePl, new THREE.Vector3(), "planes", essential, ax, file, { row, fx, dx, y });
  mark2d("Frecuencia × tiempo", 0, 0, 0, yFor(0, 1.08), 0, true);
  mark2d("Balance × tiempo", 1, 0, 0, yFor(1, 1.08), 0, true);
  for (let i = 0; i <= 3; i++) mark2d(formatHz(i / 3), 0, 0, -0.03, yFor(0, i / 3), 1, i % 3 === 0);
  [["Izquierda", 0.5 / SIDES], ["Centro", 0.5], ["Derecha", 1 - 0.5 / SIDES]].forEach(([t, y]) =>
    mark2d(t as string, 1, 0, -0.03, yFor(1, y as number), 1, t !== "Centro"));
  mark2d("Tiempo (s)", 1, 0.5, 0, yFor(1, -0.2), 0.5, false);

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
  const trCol = new THREE.BufferAttribute(new Float32Array(BLOCK * 4), 4); // RGBA: la antigüedad atenúa la línea
  trGeo.setAttribute("color", trCol);
  const line = new THREE.Line(trGeo, mat(new THREE.LineBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true })));
  line.frustumCulled = false;
  sceneTr.add(line);
  const dotGeo = geo(new THREE.BufferGeometry());
  dotGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
  // Punta: cuadrado naranja con borde Noche al escuchar; rombo Lavanda con borde Noche al inspeccionar.
  const diamond = new THREE.DataTexture(new Uint8Array(16 * 16 * 4).map((_, i) =>
    Math.abs(((i >> 2) % 16) - 7.5) + Math.abs((i >> 6) - 7.5) <= 8 ? 255 : 0), 16, 16);
  diamond.needsUpdate = true;
  fixed.push(diamond);
  const dots: THREE.Points[] = [], gems: THREE.Points[] = [];
  for (const [list, color, size, map] of [[dots, NOCHE, 13, null], [dots, MELOCOTON, 7, null], [gems, NOCHE, 19, diamond], [gems, LAVANDA, 11, diamond]] as const) {
    const p = new THREE.Points(dotGeo, mat(new THREE.PointsMaterial({ color, size, sizeAttenuation: false, map, alphaTest: map ? 0.5 : 0 })));
    p.frustumCulled = false; p.visible = false;
    list.push(p);
    sceneTr.add(p);
  }
  mark("Canal izquierdo", sceneTr, new THREE.Vector3(0, 1.15, 0), "trace", true);
  mark("Retardo 0,5 ms", sceneTr, new THREE.Vector3(0, -1.15, 0), "trace", true);
  const delayMark = marks[marks.length - 1];
  mark("−1", sceneTr, new THREE.Vector3(-1.1, 0, 0), "trace", false);
  mark("+1", sceneTr, new THREE.Vector3(1.1, 0, 0), "trace", false);
  mark("", sceneTr, new THREE.Vector3(), "trace", true);
  const hint = marks[marks.length - 1]; // aviso del trazo en el origen; vacío cuando hay punta
  let traceEnd = -1, delay = 24, length = BLOCK;
  const lav = new THREE.Color(LAVANDA);

  // ---- Filtro y enfoque: uniformes compartidos por las dos pasadas de puntos ----
  let db = -60;
  const U = { uCut: { value: 1 }, uFocus: { value: 0 }, uMin: { value: 0 }, uMax: { value: 0 } };
  let tex2d: Array<{ tex: THREE.DataTexture; arr: Uint8Array; w: number; h: number; key: string }> = [];
  let ctxPts: THREE.Points | null = null;
  const band3 = new THREE.Group(); // franja de enfoque en el volumen (hijo de volData: z en segundos)
  const band2 = ROW_Y.map(() => new THREE.Group());
  {
    const outline = (g: THREE.Group, geom: THREE.BufferGeometry, grow: number) => {
      for (const [color, sc] of [[NOCHE, grow], [MELOCOTON, 1]] as const) {
        const l = new THREE.LineSegments(geom, color === MELOCOTON ? tint(new THREE.LineBasicMaterial({ color })) : mat(new THREE.LineBasicMaterial({ color })));
        l.scale.set(sc, sc, 1); l.renderOrder = 5;
        g.add(l);
      }
    };
    const box = geo(new THREE.BoxGeometry(2, 1, 1).translate(0, 0.5, 0.5));
    band3.add(new THREE.Mesh(box, tint(new THREE.MeshBasicMaterial({ color: MELOCOTON, transparent: true, opacity: 0.04, depthWrite: false, side: THREE.DoubleSide }))));
    outline(band3, geo(new THREE.EdgesGeometry(box)), 1.01);
    volData.add(band3);
    const rect = geo(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0));
    band2.forEach((g, i) => {
      g.add(new THREE.Mesh(rect, tint(new THREE.MeshBasicMaterial({ color: MELOCOTON, transparent: true, opacity: 0.06, depthWrite: false }))));
      outline(g, geo(new THREE.EdgesGeometry(rect)), 1.01);
      g.position.set(0, ROW_Y[i], 0.05);
      scenePl.add(g);
    });
    band3.visible = false; band2.forEach((g) => (g.visible = false));
  }

  // ---- Cámaras y controles: uno por vista espacial, persistentes sobre el mismo canvas ----
  const cameras = createCameras();
  const controls = {
    volume: new TrackballControls(cameras.volume, canvas),
    trace: new TrackballControls(cameras.trace, canvas),
  };
  for (const c of Object.values(controls)) {
    c.noPan = true;
    c.staticMoving = true; // sin inercia: la cámara nunca se mueve sola
    c.minDistance = 1.5;
    c.maxDistance = 20;
    c.rotateSpeed = 3;
    c.keys = ["", "", ""]; // sin A/S/D de TrackballControls: el teclado lo gestiona key()
  }
  activateControls(mode, controls); // solo el modo activo recibe el ratón desde el arranque
  type Spatial = "volume" | "trace";
  const SPATIAL: Spatial[] = ["volume", "trace"];
  // Radios de la caja envolvente centrada en el origen: volumen 2×1×3, cubo del microscopio 2×2×2.
  const RADIUS: Record<Spatial, number> = { volume: Math.hypot(1, 0.5, 1.5), trace: Math.sqrt(3) };
  const home: Record<Spatial, { pos: THREE.Vector3; up: THREE.Vector3 }> = {
    volume: { pos: new THREE.Vector3(), up: new THREE.Vector3() },
    trace: { pos: new THREE.Vector3(), up: new THREE.Vector3() },
  };
  let fitAspect = 1;
  const defaultDir = cameras.volume.position.clone().normalize();
  /** Encuadra una cámara con la dirección por defecto y la guarda como posición de restablecer. */
  function frame(k: Spatial) {
    const cam = cameras[k];
    cam.up.set(0, 1, 0);
    cam.zoom = 1;
    cam.position.copy(defaultDir).multiplyScalar(fitDistance(RADIUS[k], cam.aspect));
    cam.updateProjectionMatrix();
    home[k].pos.copy(cam.position);
    home[k].up.copy(cam.up);
  }
  SPATIAL.forEach(frame);
  const active = (): Spatial => (mode === "trace" ? "trace" : "volume");

  function layout() {
    const ww = (1.5 * w) / (h / 2);
    qw = ww - 0.45;
    cams.forEach((c, i) => {
      c.left = -0.32; c.right = ww - 0.32; c.top = ROW_Y[i] + 1.2; c.bottom = ROW_Y[i] - 0.3;
      c.updateProjectionMatrix();
    });
    for (const m of marks) if (m.at) m.pos.set(m.at.fx * qw + m.at.dx, m.at.y, 0.3);
    for (const q of quads) q.scale.x = qw;
  }
  const quads: THREE.Mesh[] = [];

  function resize() {
    w = Math.max(1, canvas.clientWidth);
    h = Math.max(1, canvas.clientHeight);
    renderer.setSize(w, h, false);
    const next = w / h;
    for (const k of SPATIAL) {
      const cam = cameras[k];
      // misma dirección y distancia relativa al encuadre ideal; el zoom no se toca
      const f = fitDistance(RADIUS[k], next) / fitDistance(RADIUS[k], fitAspect);
      cam.position.multiplyScalar(f);
      home[k].pos.multiplyScalar(f);
      cam.aspect = next;
      cam.updateProjectionMatrix();
      controls[k].handleResize();
    }
    fitAspect = next;
    layout();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  /** Aplica corte y franja (tramas, fin exclusivo): solo uniformes y texturas pequeñas; nunca regenera la FFT ni sube geometrías. */
  function syncFocus(focus: Span | null, frames: number) {
    // Índices de bloque inclusivos para el shader y la textura.
    const range: [number, number] | null = focus && [Math.floor(focus[0] / BLOCK), Math.ceil(focus[1] / BLOCK) - 1];
    U.uCut.value = cutoff(db);
    U.uFocus.value = range ? 1 : 0;
    if (range) { U.uMin.value = range[0]; U.uMax.value = range[1]; }
    if (ctxPts) ctxPts.visible = !!range;
    band3.visible = !!focus;
    band2.forEach((g) => (g.visible = !!focus));
    if (focus) {
      band3.position.z = focus[0] / RATE; band3.scale.z = (focus[1] - focus[0]) / RATE;
      const f0 = focus[0] / frames, f1 = focus[1] / frames;
      band2.forEach((g) => { g.position.x = f0 * qw; g.scale.x = (f1 - f0) * qw; });
    }
    for (const t of tex2d) {
      const key = `${db}|${range ? range.join() : ""}`;
      if (t.key === key) continue;
      t.key = key;
      paint(t.tex.image.data as Uint8Array, t.arr, t.w, t.h, db, range);
      t.tex.needsUpdate = true;
    }
  }

  let tintNow = MELOCOTON;
  /** Visibilidad y color de los indicadores fijos; con "none" no queda ningún resto temporal. */
  function show(ind: Indicators) {
    const on = ind.marker !== "none", sel = ind.marker === "selection";
    playPlane.visible = on;
    cursors.forEach((c) => (c.visible = on));
    rhombs.forEach((r) => (r.visible = sel));
    const c = sel ? LAVANDA : MELOCOTON;
    if (c !== tintNow) { tintNow = c; tinted.forEach((m) => m.color.setHex(c)); }
    dots.forEach((d) => (d.visible = ind.tip && !sel));
    gems.forEach((d) => (d.visible = ind.tip && sel));
    line.visible = ind.tip;
    const t = !data || ind.tip ? "" : on ? "Aún faltan muestras para el trazo" : "Elige un instante o reproduce para ver el trazo";
    if (hint.el.textContent !== t) { hint.el.textContent = t; hint.len = t.length; }
  }
  const NONE: Indicators = { marker: "none", tip: false, range: null };
  show(NONE);

  const api = {
    /** Umbral en dB enteros; solo cambia lo que se dibuja, nunca el audio ni la posición. El enfoque llega en `draw`. */
    setLevel(nextDb: number) {
      db = Math.min(0, Math.max(-60, Math.round(nextDb)));
    },
    /** Retardo (muestras) y persistencia (puntos) del microscopio; solo cambia el dibujo. */
    setTrace(nextDelay: 12 | 24 | 48, nextLength: 1200 | 2400 | 4800) {
      delay = nextDelay; length = nextLength; traceEnd = -1;
      delayMark.el.textContent = `Retardo ${nextDelay / 48} ms`.replace(".", ",");
      delayMark.len = delayMark.el.textContent.length;
    },
    /** Escena vacía: sin puntos, imágenes 2D, cursor, trazo ni marcas del archivo; conserva renderizador y controles. */
    clear() {
      const r = clearFile({ res: file, objs: fileObjs, marks });
      file = r.res; fileObjs = r.objs; marks = r.marks;
      quads.length = 0; tex2d = []; ctxPts = null; data = null; traceEnd = -1;
      trGeo.setDrawRange(0, 0);
      cursors.forEach((c) => (c.position.x = 0));
      show(NONE);
      band3.visible = false; band2.forEach((g) => (g.visible = false));
    },
    load(d: DataSet) {
      api.clear();
      const res: Res[] = [];
      const add = (parent: THREE.Object3D, o: THREE.Object3D) => (parent.add(o), fileObjs.push({ parent, o }), o);
      data = d;
      traceEnd = -1;
      const dur = Math.max(d.info.frames / RATE, 1e-3);
      const k = ZLEN / dur;
      volData.scale.z = -k;

      const { xyz, levels } = points(d.volume, d.info.frames);
      const col = new Float32Array(levels.length * 3);
      const info = new Float32Array(levels.length * 2);
      levels.forEach((v, i) => {
        col[i * 3] = LUT[v].r; col[i * 3 + 1] = LUT[v].g; col[i * 3 + 2] = LUT[v].b;
        info[i * 2] = v; info[i * 2 + 1] = Math.floor((xyz[i * 3 + 2] * RATE) / BLOCK);
      });
      const g = geo(new THREE.BufferGeometry(), res);
      g.setAttribute("position", new THREE.BufferAttribute(xyz, 3));
      g.setAttribute("aCol", new THREE.BufferAttribute(col, 3));
      g.setAttribute("aInfo", new THREE.BufferAttribute(info, 2));
      const pass = (p: number, alpha: number, depth: boolean) => {
        const m = mat(new THREE.ShaderMaterial({
          vertexShader: PT_VERT, fragmentShader: PT_FRAG, transparent: true, blending: THREE.NoBlending, depthWrite: depth,
          uniforms: { ...U, uPass: { value: p }, uMix: { value: alpha }, uBg: { value: new THREE.Color(NOCHE) }, uSize: { value: 3 * renderer.getPixelRatio() } },
        }), res);
        const o = new THREE.Points(g, m);
        o.renderOrder = p === 1 ? 0 : 1; // primero el contexto, luego los puntos activos con profundidad
        o.frustumCulled = false;
        return add(volData, o) as THREE.Points;
      };
      pass(0, 1, true);
      ctxPts = pass(1, CONTEXT, false);
      const durTxt = `${(Math.floor(d.info.frames / 48) / 1000).toFixed(3).replace(".", ",")} s`; // 1,050 s, sin redondear a décimas
      for (const [t, z] of [["0 s", 0], [durTxt, -ZLEN]] as const)
        mark(t, vol, new THREE.Vector3(-1.05, 0, z), "volume", true, 1, true);
      mark("Tiempo (s)", vol, new THREE.Vector3(-1.05, 0.5, -ZLEN / 2), "volume", false, 1, true);

      const blocks = Math.floor(d.volume.length / (BANDS * SIDES));
      const span = d.info.frames / BLOCK; // la textura cubre la duración real: el último bloque ocupa su fracción verdadera
      const { bands, sides } = project(d.volume);
      tex2d = [];
      [[bands, BANDS], [sides, SIDES]].forEach(([arr, rows], i) => {
        const tex = texture(blocks, rows as number);
        tex.repeat.x = Math.min(blocks, span) / blocks;
        tex2d.push({ tex, arr: arr as Uint8Array, w: blocks, h: rows as number, key: "" });
        res.push(tex);
        const q = new THREE.Mesh(
          geo(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0), res),
          mat(new THREE.MeshBasicMaterial({ map: tex }), res),
        );
        q.position.y = ROW_Y[i];
        quads.push(q);
        add(scenePl, q);
        for (const [t, fx] of [["0 s", 0], [durTxt, 1]] as const) {
          mark2d(t, i, fx, 0, ROW_Y[i] - 0.08, 0.5, true, true);
        }
      });
      file = res;
      SPATIAL.forEach(frame); // al cargar archivo se encuadran ambas
      layout();
    },
    view(m: Mode) {
      mode = m;
      activateControls(m, controls);
      if (guide) guide.textContent = GUIDE[m];
    },
    /** Dibuja exactamente la presentación compartida; sin ella deja el lienzo entero en Noche. */
    draw(p: Presentation | null) {
      renderer.setScissorTest(true);
      if (!p || !data) {
        show(NONE);
        band3.visible = false; band2.forEach((g) => (g.visible = false));
        marks.forEach((m) => (m.el.hidden = true));
        renderer.setViewport(0, 0, w, h);
        renderer.setScissor(0, 0, w, h);
        renderer.clear(true, true);
        return;
      }
      const { frame, frames } = p;
      const ind = indicators(p, delay);
      show(ind);
      syncFocus(ind.range, frames);
      if (mode === "planes") {
        const x = (frame / frames) * qw; // F/N del ancho real
        cursors.forEach((c) => (c.position.x = x));
        cams.forEach((c, i) => {
          const r = i === 0 ? [0, h / 2] : [0, 0];
          renderer.setViewport(r[0], r[1], w, h / 2);
          renderer.setScissor(r[0], r[1], w, h / 2);
          renderer.render(scenePl, c);
        });
        placeMarks(cameras.volume); // las marcas 2D usan su cámara de fila
        return;
      }
      renderer.setViewport(0, 0, w, h);
      renderer.setScissor(0, 0, w, h);
      controls[active()].update();
      if (mode === "volume") {
        playPlane.position.z = -(frame / frames) * ZLEN;
        renderer.render(sceneVol, cameras.volume);
        placeMarks(cameras.volume);
        return;
      }
      {
        // Solo muestras anteriores a F: con F ≤ 2d el rango queda vacío (sin adelanto en cero).
        if (frame !== traceEnd) {
          traceEnd = frame;
          const t = trace(data.left, frame, delay, length);
          (trPos.array as Float32Array).set(t);
          trPos.needsUpdate = true;
          trGeo.setDrawRange(0, t.length / 3);
          const cn = t.length / 3, ca = trCol.array as Float32Array;
          for (let i = 0; i < cn; i++) { ca[i * 4] = lav.r; ca[i * 4 + 1] = lav.g; ca[i * 4 + 2] = lav.b; ca[i * 4 + 3] = 0.08 + 0.92 * (i / Math.max(1, cn - 1)); }
          trCol.needsUpdate = true;
          const dot = dotGeo.getAttribute("position") as THREE.BufferAttribute;
          const n = t.length / 3;
          dot.setXYZ(0, n ? t[(n - 1) * 3] : 0, n ? t[(n - 1) * 3 + 1] : 0, n ? t[(n - 1) * 3 + 2] : 0);
          dot.needsUpdate = true;
        }
      }
      renderer.render(sceneTr, cameras.trace);
      placeMarks(cameras.trace);
    },
    stats: () => ({ ...renderer.info.memory, programs: renderer.info.programs?.length ?? 0 }),
    /** Restablece solo la cámara activa. */
    reset() {
      if (mode === "planes") return;
      const k = active();
      cameras[k].position.copy(home[k].pos);
      cameras[k].up.copy(home[k].up);
      cameras[k].zoom = 1;
      cameras[k].updateProjectionMatrix();
      controls[k].update();
    },
    /** Teclas de cámara: flechas rotan, +/− acercan. Devuelve true si la tecla se consumió. */
    key(k: string): boolean {
      if (mode === "planes") return false;
      const camera = cameras[active()], ctl = controls[active()];
      if (k === "r" || k === "R") return api.reset(), true;
      if (k === "+" || k === "=" || k === "-" || k === "_") {
        const f = k === "+" || k === "=" ? 0.9 : 1.1;
        const d = Math.min(ctl.maxDistance, Math.max(ctl.minDistance, camera.position.length() * f));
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
      SPATIAL.forEach((k) => controls[k].dispose());
      marks.forEach((m) => m.el.remove());
      if (ownGuide) guide?.remove();
      file = replaceResources(file, []);
      replaceResources(fixed, []);
      renderer.dispose();
    },
  };
  return api;
}
