import "./style.css";
import firma from "../docs/brand/sonorbita-inverso.svg?url";
import simbolo from "../docs/brand/simbolo-inverso.svg?url";
import { api, type State } from "./api";
import { createController, describeSource, outputFailed } from "./controller";
import { createScene, type Mode } from "./scene";
import { createPanel } from "./metrics";
import { bindInspection } from "./inspection";
import { formatFrame, formatSpan } from "./presentation";
import { createSpectrum } from "./spectrum";
import { legendGradient } from "./energy";
import { createTraceSettings, traceLegend, type Delay, type Length } from "./traceSettings";
import { cutoff } from "./viewSettings";

document.body.innerHTML = `
  <main>
    <header>
      <img class="firma" src="${firma}" alt="Sonórbita" width="144" />
      <img class="simbolo" src="${simbolo}" alt="Sonórbita" width="32" height="32" />
      <button type="button" id="abrir" class="primario">Abrir audio</button>
      <div class="descripcion"><p id="nombre" aria-live="polite"></p><p id="aviso" aria-live="polite"></p></div>
    </header>
    <section class="controles">
      <button type="button" id="tocar" disabled>Reproducir</button>
      <button type="button" id="parar" disabled>Detener</button>
      <span id="modo" class="dato" role="status"></span>
      <p id="tiempo" class="dato" aria-live="off">—</p>
    </section>
    <div class="barra">
      <progress id="progreso" max="1" value="0" aria-label="Progreso"></progress>
      <input type="range" id="inspeccion" min="0" max="0" step="1" value="0" aria-label="Inspeccionar instante" hidden />
    </div>
    <section class="vistas" aria-label="Vistas">
      <button type="button" data-vista="volume" aria-pressed="true">Volumen 3D</button>
      <button type="button" data-vista="planes" aria-pressed="false">Proyecciones 2D</button>
      <button type="button" data-vista="trace" aria-pressed="false">Microscopio</button>
      <button type="button" id="reset">Restablecer</button>
    </section>
    <section class="espectro" id="espectro" aria-label="Filtro de energía">
      <label for="nivel">Nivel mínimo</label>
      <input type="range" id="nivel" min="-60" max="0" step="1" value="-60" list="marca-nivel" />
      <datalist id="marca-nivel"><option value="-45" label="−45"></option></datalist>
      <output id="nivel-valor" class="dato" for="nivel">−60 dB</output>
      <button type="button" id="nivel-45">−45 dB</button>
      <button type="button" id="todo">Ver todo</button>
      <button type="button" id="enfoque" aria-pressed="false">Enfocar instante</button>
      <span id="sin-puntos" class="aviso-nivel" role="status" hidden>Sin puntos a este nivel</span>
    </section>
    <section class="espectro" id="trazo" aria-label="Trazo" hidden>
      <label for="retardo">Retardo</label>
      <select id="retardo"><option value="12">0,25 ms</option><option value="24" selected>0,5 ms</option><option value="48">1 ms</option></select>
      <label for="persistencia">Persistencia</label>
      <select id="persistencia"><option value="1200">25 ms</option><option value="2400">50 ms</option><option value="4800" selected>100 ms</option></select>
      <span id="valores-trazo" class="dato" role="status"></span>
    </section>
    <div class="lienzo"><canvas id="escena" tabindex="0" aria-label="Escena del modelo. Flechas para rotar, más y menos para acercar, R para restablecer."></canvas><div id="marcas" aria-hidden="true"></div></div>
    <p id="guia-escena" class="guia"></p>
    <div class="leyenda">
      <span>Energía relativa</span>
      <span class="dato">−60 dB</span>
      <span class="gradiente" aria-hidden="true"></span>
      <span class="dato">0 dB</span>
      <span class="ausente" aria-hidden="true"></span>
      <span>Sin energía: fondo</span>
      <span>Más brillo, más energía</span>
      <span id="bloque" class="dato"></span>
      <span id="estado-enfoque" class="dato"></span>
    </div>
    <p id="diagnostico" role="alert"></p>
    <p id="sync" aria-live="polite"></p>
    <p id="error" role="alert"></p>
    <div id="medidas"></div>
  </main>`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const abrir = $<HTMLButtonElement>("abrir");
const tocar = $<HTMLButtonElement>("tocar");
const parar = $<HTMLButtonElement>("parar");
function render() {
  const { data, state, busy, error, pending } = controller;
  const playing = state?.phase === "playing";
  const failed = outputFailed(data, state);
  abrir.disabled = busy || playing || !!pending;
  abrir.textContent = controller.lost ? "Volver a abrir" : "Abrir audio";
  tocar.disabled = busy || !data || !!pending;
  tocar.textContent = failed ? "Reintentar salida" : "Reproducir desde el inicio";
  tocar.classList.toggle("primario", !!data && !playing);
  parar.disabled = !playing || !!pending;
  $("nombre").textContent = $("nombre").title = data ? data.info.name : "";
  $("aviso").title = $("aviso").textContent = data
    ? [
        describeSource(data.info),
        data.info.trimmed ? "primeros 30 s" : formatFrame(data.info.frames),
        data.info.source.gapless === false ? "inicio aproximado: el MP3 no declara su retardo" : "",
      ].filter(Boolean).join(" · ")
    : "";
  $("sync").textContent = state?.estimated ? "Sincronía estimada" : "";
  $("error").textContent = error ?? state?.message ?? "";
}

// Solo con VITE_METRICS: último sondeo aceptado, para asociarlo por identidad al dibujo.
let lastPoll: { s: State; asked: number; received: number } | null = null;
const controller = createController(api, render, import.meta.env.VITE_METRICS === "1" ? (s, asked, received) => (lastPoll = { s, asked, received }) : undefined);
abrir.onclick = () => void controller.open();
tocar.onclick = () => void controller.play();
parar.onclick = () => void controller.stop();

let scene: ReturnType<typeof createScene> | null = null;
try {
  scene = createScene($<HTMLCanvasElement>("escena"), $("marcas"), $("guia-escena"));
} catch {
  $("diagnostico").textContent =
    "Esta ventana no puede dibujar con WebGL 2. Actualiza el controlador de vídeo; el audio sigue disponible.";
  $("escena").hidden = true;
  document.querySelectorAll<HTMLElement>(".leyenda, .vistas, .lienzo, .espectro, #guia-escena").forEach((el) => (el.hidden = true));
  document.querySelectorAll<HTMLButtonElement>(".vistas button").forEach((b) => (b.disabled = true));
}

// Filtro y enfoque: solo cambian el dibujo; nunca tocan PCM, posición ni ejecución.
let maxByte = 255;
const nivel = $<HTMLInputElement>("nivel");
const spectrum = createSpectrum((db, enfoque) => {
  nivel.value = String(db);
  scene?.setLevel(db);
  $("nivel-valor").textContent = `${db} dB`.replace("-", "−");
  $("enfoque").setAttribute("aria-pressed", String(enfoque));
  $("sin-puntos").hidden = !controller.data || cutoff(db) <= maxByte;
});
const resetSpectrum = () => spectrum.reset();
nivel.oninput = () => spectrum.setDb(Number(nivel.value));
$("todo").onclick = resetSpectrum;
// Por CSSOM: la CSP de producción (style-src 'self') bloquea atributos style en el HTML.
document.querySelector<HTMLElement>(".gradiente")!.style.background = legendGradient();
$("nivel-45").onclick = () => spectrum.setDb(-45); // conserva el enfoque, el tiempo y la cámara
$("enfoque").onclick = () => spectrum.toggleFocus();

const retardo = $<HTMLSelectElement>("retardo"), persistencia = $<HTMLSelectElement>("persistencia");
const trazo = createTraceSettings((d, l) => {
  retardo.value = String(d);
  persistencia.value = String(l);
  scene?.setTrace(d, l);
  $("valores-trazo").textContent = traceLegend(d, l);
});
retardo.onchange = () => trazo.setDelay(Number(retardo.value) as Delay);
persistencia.onchange = () => trazo.setLength(Number(persistencia.value) as Length);
trazo.reset(); // texto inicial

function setView(mode: Mode) {
  scene?.view(mode);
  $("espectro").hidden = mode === "trace"; // los valores se conservan
  $("trazo").hidden = mode !== "trace";
  document.querySelector<HTMLElement>(".leyenda")!.hidden = mode === "trace"; // dB no aplica al microscopio
  $("reset").hidden = mode === "planes";
  document.querySelectorAll<HTMLButtonElement>("[data-vista]").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.vista === mode)),
  );
}
document.querySelectorAll<HTMLButtonElement>("[data-vista]").forEach((b) => {
  b.onclick = () => setView(b.dataset.vista as Mode);
});
$("reset").onclick = () => scene?.reset();

// Barra de inspección: mismo hueco que el progreso; solo cambia la selección local, nunca el audio.
const inspeccion = $<HTMLInputElement>("inspeccion");
const inspection = bindInspection(
  inspeccion,
  () =>
    scene && controller.canInspect()
      ? { id: controller.data!.info.id, revision: controller.revision, frames: controller.data!.info.frames }
      : null,
  (id, revision, frame) => controller.inspect(id, revision, frame),
);

// Space plays/stops only outside interactive controls; buttons keep native Enter/Space.
function onKey(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (t.closest("input, select, textarea")) return; // el deslizador conserva sus flechas
  if (e.key === " ") {
    if (e.repeat) return e.preventDefault();
    if (t.closest("button, a, input, select, textarea, summary")) return;
    e.preventDefault();
    if (controller.state?.phase === "playing") void controller.stop();
    else if (!tocar.disabled) void controller.play();
  } else if (scene?.key(e.key)) e.preventDefault();
}
window.addEventListener("keydown", onKey);

// One animation loop, one renderer: poll state, then draw the same presentation everywhere.
let raf = 0;
let loaded: unknown = null;
let refocus = false;
const shown = new Map<string, string | number | null>();
/** Escribe en el DOM solo cuando cambia el valor. */
function put(id: string, v: string | number | null) {
  if (shown.get(id) === v) return;
  shown.set(id, v);
  const el = $(id);
  if (el instanceof HTMLProgressElement) v === null ? el.removeAttribute("value") : (el.value = v as number);
  else el.textContent = v as string;
}
const panel = import.meta.env.VITE_METRICS === "1" ? createPanel($("medidas")) : null;
function animationLoop(now: number) {
  if (panel) {
    panel.frame(now);
    const s = controller.state;
    panel.show({
      reloj: s ? (s.estimated ? "estimado" : "dispositivo") : "–",
      "faltas de datos": s?.underruns ?? 0,
      geometrías: scene?.stats().geometries ?? 0,
      texturas: scene?.stats().textures ?? 0,
      programas: scene?.stats().programs ?? 0,
      saturaciones: controller.data?.info.source.saturated ?? "–",
    });
  }
  void controller.poll(now);
  if (controller.data !== loaded) {
    loaded = controller.data;
    if (!controller.data) scene?.clear();
    else {
      scene?.load(controller.data);
      inspeccion.max = String(controller.data.info.frames);
      maxByte = controller.data.volume.reduce((m, b) => (b > m ? b : m), 0);
      resetSpectrum();
      trazo.reset();
    }
  }
  inspection.flush(); // el último gesto, antes de resolver la presentación
  // Una sola presentación por cuadro, tras sustituir archivo y ajustes: contador, barra, intervalos y escena.
  const p = controller.presentation(spectrum.state.focus);
  scene?.draw(p);
  if (panel && p && p.kind !== "ready") {
    const s = controller.state;
    const polled = lastPoll && lastPoll.s === s ? lastPoll : null; // sin coincidencia no se hereda nada
    const manual = p.kind === "inspection";
    if (manual || s)
      panel.record({
        id: controller.data!.info.id,
        run: s && s.id === controller.data!.info.id ? s.run : 0,
        frame: p.frame,
        clock: manual ? "manual" : s!.estimated ? "estimated" : "device",
        asked: manual ? null : polled?.asked ?? null,
        received: manual ? null : polled?.received ?? null,
        drawn: performance.now(), // envío al renderizador, no presentación física
      });
  }
  put("tiempo", p ? `${formatFrame(p.frame)} / ${formatFrame(p.frames)}` : "—");
  put("progreso", controller.busy ? null : p ? p.frame / p.frames : 0); // indeterminada mientras se prepara
  // Un solo hueco: barra de inspección en reposo; progreso de lectura al sonar, preparar, sin datos o sin WebGL.
  const inspecting = !!p && !!scene && controller.canInspect();
  if (inspeccion.hidden === inspecting) {
    if (!inspecting && inspeccion === document.activeElement) refocus = true;
    inspeccion.hidden = !inspecting;
    $("progreso").hidden = inspecting;
  }
  if (inspecting) refocus = false;
  if (refocus && !parar.disabled) {
    parar.focus(); // el foco no cae al cuerpo al ocultarse la barra
    refocus = false;
  }
  if (p && inspecting) {
    const v = String(p.frame);
    if (inspeccion.value !== v) inspeccion.value = v; // también deshace un paso nativo
    const t = `${formatFrame(p.frame)} de ${formatFrame(p.frames)}, sin audio`;
    if (inspeccion.getAttribute("aria-valuetext") !== t) inspeccion.setAttribute("aria-valuetext", t);
  }
  put(
    "modo",
    [
      p?.kind === "inspection" ? "Inspección sin audio" : "",
      outputFailed(controller.data, controller.state) ? "Sin salida de audio: al recuperarla, la escucha empieza desde el inicio" : "",
    ].filter(Boolean).join(" · "),
  );
  put("bloque", p ? `Bloque ${formatSpan(p.span)}` : "");
  put("estado-enfoque", p?.focus ? `Enfoque ${formatSpan(p.focus)}` : "");
  raf = requestAnimationFrame(animationLoop);
}
raf = requestAnimationFrame(animationLoop);
render();

window.addEventListener("pagehide", () => {
  cancelAnimationFrame(raf);
  window.removeEventListener("keydown", onKey);
  inspection.dispose();
  scene?.dispose();
});
