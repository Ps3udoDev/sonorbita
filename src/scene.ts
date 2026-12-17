import * as THREE from "three";
import { TrackballControls } from "three/examples/jsm/controls/TrackballControls.js";
import type { DataSet } from "./controller";
import { points, project, trace } from "./geometry";
import { placeLabel, planeMargins, type Rect } from "./labels";
import type { Presentation, Span } from "./presentation";
import { applyShift, createCameras, cutoff, fitBox, formatHz, visibleLevel } from "./viewSettings";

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
  // `at`: marca 2D anclada a su fila; lateral (eje), título o extremo temporal. w/h: medidas reales en px CSS.
  type Mark = { el: HTMLElement; parent: THREE.Object3D; pos: THREE.Vector3; mode: Mode; essential: boolean; ax: number; file: boolean; w: number; h: number; tie?: HTMLElement; at?: { row: number; fx: number; y: number; side: "axis" | "title" | "end" } };
  let marks: Mark[] = [];
  const mark = (text: string, parent: THREE.Object3D, pos: THREE.Vector3, mode: Mode, essential: boolean, ax = 0.5, file = false, at?: Mark["at"]) => {
    const el = document.createElement("span");
    el.className = "marca";
    el.textContent = text;
    el.hidden = true;
    overlay?.appendChild(el);
    marks.push({ el, parent, pos, mode, essential, ax, file, w: 0, h: 0, at });
  };
  /** Mide fuera del bucle de dibujo (al cambiar texto, fuente o tamaño); al girar se reutilizan las medidas. */
  function measure(list: Mark[] = marks) {
    const was = list.map((m) => m.el.hidden);
    list.forEach((m) => (m.el.hidden = false)); // un solo reflujo para todo el lote
    for (const m of list) {
      m.w = m.el.offsetWidth || (m.el.textContent?.length ?? 0) * 8; // sin capa visible: estimación hasta la próxima medida
      m.h = Math.max(13, m.el.offsetHeight);
    }
    list.forEach((m, i) => (m.el.hidden = was[i]));
  }
  const setText = (m: Mark, t: string) => { if (m.el.textContent !== t) { m.el.textContent = t; measure([m]); } };
  const ownGuide = !guide && !!overlay; // sin fila propia, la guía vive en la capa de marcas
  if (ownGuide) guide = overlay!.appendChild(Object.assign(document.createElement("p"), { className: "guia" }));
  const GUIDE: Record<Mode, string> = {
    volume: "El tiempo va del origen (0 s) al extremo marcado como final · Graves abajo, agudos arriba · Izquierda y Derecha son los canales del audio, no de la pantalla",
    trace: "Canal izquierdo: x = L[n], y = L[n−d], z = L[n−2d], con el retardo d y la persistencia elegidos. El origen es el silencio; el tiempo avanza a lo largo del trazo hasta la punta naranja",
    planes: "Arriba: eje Frecuencia (graves abajo, agudos arriba). Abajo: eje Balance (Izquierda/Derecha). El tiempo avanza hacia la derecha",
  };
  const setGuide = (t: string) => { if (guide && guide.textContent !== t) guide.textContent = t; };
  setGuide(GUIDE.volume);
  /** Esenciales primero; cada marca prueba su sitio y alrededores. Sin espacio, los esenciales pasan a la guía y las intermedias se retiran. */
  function placeMarks(camV: THREE.PerspectiveCamera) {
    const used: Rect[] = [], missing: string[] = [];
    const v = new THREE.Vector3();
    for (const essential of [true, false])
      for (const m of marks) {
        if (m.essential !== essential) continue;
        let r: Rect | null = null;
        if (m.mode === mode) {
          const cam = m.at ? cams[m.at.row] : camV;
          const hh = m.at ? h / 2 : h, off = m.at ? m.at.row * hh : 0; // filas 2D: mitades de la ventana
          v.copy(m.pos); m.parent.localToWorld(v); v.applyMatrix4(cam.matrixWorldInverse);
          // en coordenadas de cámara: detrás de ella (o pegado) no hay proyección válida
          if (-v.z > cam.near && (v.applyMatrix4(cam.projectionMatrix), Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1)) {
            const sx = ((v.x + 1) / 2) * w, sy = off + ((1 - v.y) / 2) * hh;
            const c = { x: sx - m.w * m.ax, y: sy - m.h / 2, w: m.w, h: m.h };
            r = placeLabel(c, { x: 0, y: off, w, h: hh }, used);
            if (r) {
              used.push(r);
              m.el.style.transform = `translate(${r.x}px,${r.y}px)`;
              tie(m, r.x === c.x && r.y === c.y ? null : [sx - r.x, sy - r.y], r);
            }
          }
          if (!r && essential && m.el.textContent) missing.push(m.el.textContent);
        }
        m.el.hidden = !r;
      }
    setGuide(GUIDE[mode] + (missing.length ? ` · Fuera de la escena: ${missing.join(", ")}` : ""));
  }
  /** Línea de referencia de una marca desplazada hacia su anclaje (coordenadas relativas a la caja). */
  function tie(m: Mark, anchor: [number, number] | null, r: Rect) {
    if (!anchor) { if (m.tie) m.tie.hidden = true; return; }
    m.tie ??= Object.assign(document.createElement("i"), { className: "enlace" });
    if (m.tie.parentNode !== m.el) m.el.append(m.tie); // textContent la retira al cambiar el texto
    const nx = Math.min(Math.max(anchor[0], 0), r.w), ny = Math.min(Math.max(anchor[1], 0), r.h);
    const dx = anchor[0] - nx, dy = anchor[1] - ny;
    m.tie.hidden = false;
    m.tie.style.width = `${Math.hypot(dx, dy)}px`;
    m.tie.style.transform = `translate(${nx}px,${ny}px) rotate(${Math.atan2(dy, dx)}rad)`;
  }
  const mat = <T extends THREE.Material>(m: T, res: Res[] = fixed) => (res.push(m), m);
  const geo = <T extends THREE.BufferGeometry>(g: T, res: Res[] = fixed) => (res.push(g), g);
  // Materiales del marcador temporal: naranja al escuchar, violeta (Lavanda sobre Noche) al inspeccionar.
  const tinted: Array<{ color: THREE.Color }> = [];
  const tint = <T extends THREE.Material & { color: THREE.Color }>(m: T) => (tinted.push(m), mat(m));
  const rhombs: THREE.Object3D[] = [], rhombs2d: THREE.Object3D[] = []; // rombo de selección con borde Noche, solo en inspección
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
    rhombus(g, 0, 0, 0.25, 1); // tamaño y altura en px: layout()
    rhombs2d.push(rhombs[rhombs.length - 1]);
    scenePl.add(g);
    return g;
  });
  type Side = NonNullable<Mark["at"]>["side"];
  const mark2d = (t: string, row: number, side: Side, fx: number, y: number, essential: boolean, file = false) =>
    mark(t, scenePl, new THREE.Vector3(), "planes", essential, { axis: 1, title: 0, end: 0.5 }[side], file, { row, fx, y, side });
  mark2d("Frecuencia × tiempo", 0, "title", 0, 1, true);
  mark2d("Balance × tiempo", 1, "title", 0, 1, true);
  for (let i = 0; i <= 3; i++) mark2d(formatHz(i / 3), 0, "axis", 0, i / 3, i % 3 === 0);
  [["Izquierda", 0.5 / SIDES], ["Centro", 0.5], ["Derecha", 1 - 0.5 / SIDES]].forEach(([t, y]) =>
    mark2d(t as string, 1, "axis", 0, y as number, t !== "Centro"));
  mark2d("Tiempo (s)", 1, "end", 0.5, 0, false);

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
  // Semiejes de la caja completa centrada en el origen (silencio incluido): volumen 2×1×3, cubo del microscopio 2×2×2.
  const HALF: Record<Spatial, THREE.Vector3> = { volume: new THREE.Vector3(1, 0.5, 1.5), trace: new THREE.Vector3(1, 1, 1) };
  const home: Record<Spatial, { pos: THREE.Vector3; up: THREE.Vector3; shift: THREE.Vector2 }> = {
    volume: { pos: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), shift: new THREE.Vector2() },
    trace: { pos: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), shift: new THREE.Vector2() },
  };
  const defaultDir = cameras.volume.position.clone().normalize();
  /** Pose de referencia para el aspecto actual de la cámara: distancia y desplazamiento de las esquinas proyectadas. */
  function fit(k: Spatial) {
    const { distance, shift } = fitBox(HALF[k], defaultDir, cameras[k].aspect);
    home[k].pos.copy(defaultDir).multiplyScalar(distance);
    home[k].shift.copy(shift);
    controls[k].maxDistance = Math.max(20, 2 * distance); // el límite nunca recorta el encuadre inicial
  }
  /** Encuadra una cámara con la dirección por defecto y la guarda como posición de restablecer. */
  function frame(k: Spatial) {
    const cam = cameras[k];
    fit(k);
    cam.up.copy(home[k].up);
    cam.zoom = 1;
    cam.position.copy(home[k].pos);
    applyShift(cam, home[k].shift);
  }
  SPATIAL.forEach(frame);
  const active = (): Spatial => (mode === "trace" ? "trace" : "volume");

  /**
   * Filas 2D en px medidos, de arriba abajo: título, zona del rombo y medio rótulo superior, datos, medio rótulo inferior, extremos temporales.
   * Escala uniforme s (px por unidad): los datos miden qw × 1; textura, franja, marcas y cursor comparten la transformación.
   */
  function layout() {
    const G = 4, RPX = 4; // separación y radio interior del rombo (el borde Noche mide 1,5 ×)
    const m2 = marks.filter((m) => m.at);
    const lh = Math.max(13, ...m2.map((m) => m.h));
    const endW = (fx: number) => Math.max(0, ...m2.filter((m) => m.at!.side === "end" && m.at!.fx === fx).map((m) => m.w));
    const { left, right } = planeMargins(m2.filter((m) => m.at!.side === "axis").map((m) => m.w), [endW(0), endW(1)]);
    const H = h / 2;
    const above = Math.max(lh / 2, 0.02 * H + 3 * RPX) + G; // el cursor sobresale 0,02 de los datos
    const top = G + lh + above, bottom = lh / 2 + G + lh + G;
    const s = Math.max(1, H - top - bottom);
    qw = Math.max(1, w - left - right) / s;
    cams.forEach((c, i) => {
      c.left = -left / s; c.right = qw + right / s; c.top = ROW_Y[i] + 1 + top / s; c.bottom = ROW_Y[i] - bottom / s;
      c.updateProjectionMatrix();
    });
    for (const m of m2) {
      const a = m.at!;
      const x = a.side === "axis" ? -8 / s : a.fx * qw; // 8 px entre el rótulo lateral y los datos
      const y = a.side === "title" ? 1 + (above + lh / 2) / s : a.side === "end" ? -(lh + G) / s : a.y;
      m.pos.set(x, ROW_Y[a.row] + y, 0.3);
    }
    for (const r of rhombs2d) { r.scale.set(RPX / s, RPX / s, 1); r.position.y = 0.52 + (1.5 * RPX) / s; }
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
      // misma dirección, vertical y distancia relativa al encuadre de referencia; el zoom manual se conserva
      const ratio = cam.position.length() / home[k].pos.length();
      cam.aspect = next;
      fit(k);
      cam.position.setLength(ratio * home[k].pos.length());
      applyShift(cam, home[k].shift);
      controls[k].handleResize();
    }
    measure();
    layout();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();
  // Una fuente sustituta o tardía cambia anchos: medir de nuevo cuando termine de cargar.
  const refont = () => { measure(); layout(); };
  document.fonts?.ready.then(refont);
  document.fonts?.addEventListener("loadingdone", refont);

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
    setText(hint, t);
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
      setText(delayMark, `Retardo ${nextDelay / 48} ms`.replace(".", ","));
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
        for (const [t, fx] of [["0 s", 0], [durTxt, 1]] as const) mark2d(t, i, "end", fx, 0, true, true);
      });
      file = res;
      SPATIAL.forEach(frame); // al cargar archivo se encuadran ambas
      measure();
      layout();
    },
    view(m: Mode) {
      mode = m;
      activateControls(m, controls);
      setGuide(GUIDE[m]);
    },
    /** Dibuja exactamente la presentación compartida; sin ella deja el lienzo entero en Noche. */
    draw(p: Presentation | null) {
      renderer.setScissorTest(true);
      if (!p || !data) {
        show(NONE);
        band3.visible = false; band2.forEach((g) => (g.visible = false));
        marks.forEach((m) => (m.el.hidden = true));
        setGuide(GUIDE[mode]);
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
      applyShift(cameras[k], home[k].shift);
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
      document.fonts?.removeEventListener("loadingdone", refont);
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
