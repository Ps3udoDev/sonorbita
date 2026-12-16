import "./style.css";
import firma from "../docs/brand/sonorbita-inverso.svg?url";
import simbolo from "../docs/brand/simbolo-inverso.svg?url";
import { api } from "./api";
import { createController } from "./controller";

document.body.innerHTML = `
  <main>
    <header>
      <img class="firma" src="${firma}" alt="Sonórbita" width="144" />
      <img class="simbolo" src="${simbolo}" alt="Sonórbita" width="32" height="32" />
    </header>
    <section class="controles">
      <button type="button" id="abrir">Abrir WAV</button>
      <button type="button" id="tocar" disabled>Reproducir</button>
      <button type="button" id="parar" disabled>Detener</button>
    </section>
    <p id="nombre"></p>
    <p id="aviso"></p>
    <p id="tiempo" class="dato" aria-live="off">00:00,000</p>
    <progress id="progreso" max="1" value="0" aria-label="Progreso"></progress>
    <p id="sync"></p>
    <p id="error" role="alert"></p>
  </main>`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const abrir = $<HTMLButtonElement>("abrir");
const tocar = $<HTMLButtonElement>("tocar");
const parar = $<HTMLButtonElement>("parar");
const RATE = 48000;

function fmt(frame: number): string {
  const ms = Math.floor((frame / RATE) * 1000);
  const p = (n: number, w: number) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 60000), 2)}:${p(Math.floor(ms / 1000) % 60, 2)},${p(ms % 1000, 3)}`;
}

function render() {
  const { data, state, busy, error } = controller;
  const playing = state?.phase === "playing";
  const failed = state?.phase === "error" || data?.info.available === false;
  abrir.disabled = busy;
  tocar.disabled = busy || !data;
  tocar.textContent = failed ? "Reintentar salida" : "Reproducir";
  parar.disabled = !playing;
  $("nombre").textContent = data ? data.info.name : "";
  $("aviso").textContent = data?.info.trimmed ? "Vista previa de los primeros 30 s" : "";
  $("tiempo").textContent = fmt(state?.frame ?? 0);
  $<HTMLProgressElement>("progreso").value = data ? (state?.frame ?? 0) / data.info.frames : 0;
  $("sync").textContent = state?.estimated ? "Sincronía estimada" : "";
  $("error").textContent = error ?? state?.message ?? "";
}

const controller = createController(api, render);
abrir.onclick = () => void controller.open();
tocar.onclick = () => void controller.play();
parar.onclick = () => void controller.stop();

// T8 extends this single loop with the 3D scene.
function animationLoop(now: number) {
  void controller.poll(now);
  requestAnimationFrame(animationLoop);
}
requestAnimationFrame(animationLoop);
render();
