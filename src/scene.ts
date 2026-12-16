import * as THREE from "three";
import { TrackballControls } from "three/examples/jsm/controls/TrackballControls.js";
import type { State } from "./api";
import type { DataSet } from "./controller";
import { points, project, trace } from "./geometry";
import { createCameras, fitDistance, formatHz } from "./viewSettings";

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

export function createScene(canvas: HTMLCanvasElement, overlay?: HTMLElement) {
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
  // Marcas en coordenadas de pantalla (HTML, ≥ 13 px): se proyectan cada cuadro y nunca se invierten al girar.
  type Mark = { el: HTMLElement; parent: THREE.Object3D; pos: THREE.Vector3; mode: Mode; essential: boolean; ax: number; file: boolean; len: number };
  let marks: Mark[] = [];
  const mark = (text: string, parent: THREE.Object3D, pos: THREE.Vector3, mode: Mode, essential: boolean, ax = 0.5, file = false) => {
    const el = document.createElement("span");
    el.className = "marca";
    el.textContent = text;
    el.hidden = true;
    overlay?.appendChild(el);
    marks.push({ el, parent, pos, mode, essential, ax, file, len: text.length });
  };
  const guide = overlay?.appendChild(Object.assign(document.createElement("p"), { className: "guia" }));
  const GUIDE: Record<Mode, string> = {
    volume: "Inicio: 0 s. El tiempo avanza hacia el fondo · Graves abajo, agudos arriba · Izquierda y Derecha son los canales del audio, no de la pantalla",
    trace: "Ejes fijos del modelo: las marcas siguen siendo legibles al girar",
    planes: "",
  };
  if (guide) guide.textContent = GUIDE.volume;
  function placeMarks(cam: THREE.Camera) {
    const placed: Array<[number, number, number, number]> = [];
    const v = new THREE.Vector3();
    for (const essential of [true, false])
      for (const m of marks) {
        if (m.essential !== essential) continue;
        const ok = m.mode === mode && (v.copy(m.pos), m.parent.localToWorld(v), v.project(cam), v.z < 1);
        let hide = !ok;
        if (ok) {
          const bw = m.len * 8.5 + 6, bh = 18, x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h;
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
    label(formatHz(i / 3), scenePl, fixed, new THREE.Vector3(), 0.06, 1); place(scenePl.children.at(-1)!, 0, -0.03, yFor(0, i / 3));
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
  mark("Canal izquierdo", sceneTr, new THREE.Vector3(0, 1.15, 0), "trace", true);
  mark("Retardo 0,5 ms", sceneTr, new THREE.Vector3(0, -1.15, 0), "trace", true);
  mark("−1", sceneTr, new THREE.Vector3(-1.1, 0, 0), "trace", false);
  mark("+1", sceneTr, new THREE.Vector3(1.1, 0, 0), "trace", false);
  let traceEnd = -1;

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
    for (const a of anchors) a.o.position.set(a.fx * qw + a.dx, a.y, 0.3);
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

  const api = {
    load(d: DataSet) {
      for (const f of fileObjs) f.parent.remove(f.o);
      fileObjs = []; quads.length = 0;
      marks = marks.filter((m) => !m.file || (m.el.remove(), false));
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
        mark(t, vol, new THREE.Vector3(-1.05, 0, z), "volume", true, 1, true);
      mark("Tiempo (s)", vol, new THREE.Vector3(-1.05, 0.5, -ZLEN / 2), "volume", false, 1, true);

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
      SPATIAL.forEach(frame); // al cargar archivo se encuadran ambas
      layout();
    },
    view(m: Mode) {
      mode = m;
      activateControls(m, controls);
      if (guide) guide.textContent = GUIDE[m];
    },
    draw(state: State | null) {
      const frames = data?.info.frames ?? 0;
      const frame = Math.min(Math.max(0, state?.frame ?? 0), frames);
      const sec = frame / RATE;
      const dur = Math.max(frames / RATE, 1e-3);
      renderer.setScissorTest(true);
      if (mode === "planes") {
        placeMarks(cameras.volume); // oculta las marcas espaciales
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
      controls[active()].update();
      if (mode === "volume") {
        playPlane.position.z = -(sec / dur) * ZLEN;
        renderer.render(sceneVol, cameras.volume);
        placeMarks(cameras.volume);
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
      guide?.remove();
      file = replaceResources(file, []);
      replaceResources(fixed, []);
      renderer.dispose();
    },
  };
  return api;
}
