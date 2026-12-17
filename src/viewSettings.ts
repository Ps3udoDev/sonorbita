import * as THREE from "three";
import { bandHz } from "./geometry";

const nf = new Intl.NumberFormat("es", { maximumFractionDigits: 1 });

/** Etiqueta de frecuencia legible; redondea antes de elegir unidad (20·1000^(1/3) no es exacto en coma flotante). */
export function formatHz(y: number): string {
  const f = bandHz(y);
  return f >= 999.5 ? `${nf.format(f / 1000)} kHz` : `${nf.format(f)} Hz`;
}

/** Distancia para que una esfera de `radius` quepa en un campo vertical de 45° (margen 0,84; el ancho manda si aspect < 1). */
export function fitDistance(radius: number, aspect: number): number {
  return radius / Math.sin(Math.atan(0.84 * Math.tan(Math.PI / 8) * Math.min(1, aspect)));
}

/** Una cámara por vista espacial: volumen y microscopio nunca comparten posición, vertical ni zoom. */
export function createCameras(): Record<"volume" | "trace", THREE.PerspectiveCamera> {
  const mk = () => {
    const c = new THREE.PerspectiveCamera(45, 1, 0.1, 50);
    c.position.set(3.2, 1.7, 5.2);
    return c;
  };
  return { volume: mk(), trace: mk() };
}

/** Byte mínimo visible para un umbral en dB enteros [−60, 0]; el cero nunca se muestra. */
export function cutoff(db: number): number {
  return 1 + Math.ceil((254 * (db + 60)) / 60);
}

/** El mismo corte para 3D y 2D: por debajo del umbral el byte desaparece (0), sin renormalizar. */
export function visibleLevel(byte: number, db: number): number {
  return byte >= cutoff(db) ? byte : 0;
}

/** Bloques [primero, último] inclusivos: el actual y dos vecinos a cada lado; null si no hay datos. */
export function focusRange(frame: number, frames: number): [number, number] | null {
  if (frames <= 0) return null;
  const last = Math.ceil(frames / 4800) - 1;
  const c = Math.min(last, Math.max(0, Math.floor(frame / 4800)));
  return [Math.max(0, c - 2), Math.min(last, c + 2)];
}
