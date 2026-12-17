import * as THREE from "three";
import { bandHz } from "./geometry";

const nf = new Intl.NumberFormat("es", { maximumFractionDigits: 1 });

/** Etiqueta de frecuencia legible; redondea antes de elegir unidad (20·1000^(1/3) no es exacto en coma flotante). */
export function formatHz(y: number): string {
  const f = bandHz(y);
  return f >= 999.5 ? `${nf.format(f / 1000)} kHz` : `${nf.format(f)} Hz`;
}

/**
 * Encuadre de la caja ±half centrada en el origen, vista desde `direction` (centro → cámara) con perspectiva vertical de 45°:
 * distancia a la que la mayor semiextensión proyectada ocupa el 80 % y desplazamiento NDC que centra la caja proyectada.
 */
export function fitBox(half: THREE.Vector3, direction: THREE.Vector3, aspect: number): { distance: number; shift: THREE.Vector2 } {
  const z = direction.clone().normalize();
  const x = new THREE.Vector3(0, 1, 0).cross(z).normalize(); // misma base que lookAt con up (0,1,0)
  const y = z.clone().cross(x);
  const t = Math.tan(Math.PI / 8);
  const corners: THREE.Vector3[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1])
    corners.push(new THREE.Vector3(sx * half.x, sy * half.y, sz * half.z));
  const bounds = (d: number) => {
    let l = Infinity, r = -Infinity, b = Infinity, tp = -Infinity;
    for (const c of corners) {
      const depth = d - c.dot(z);
      const px = c.dot(x) / (depth * t * aspect), py = c.dot(y) / (depth * t);
      l = Math.min(l, px); r = Math.max(r, px); b = Math.min(b, py); tp = Math.max(tp, py);
    }
    return [l, r, b, tp];
  };
  const extent = (d: number) => { const [l, r, b, tp] = bounds(d); return Math.max(r - l, tp - b) / 2; };
  // la extensión decrece con la distancia; buscar entre el plano cercano (0,1) y el lejano (50) de createCameras
  const reach = half.length();
  let lo = reach + 0.1 + 1e-6, hi = 50 - reach;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (extent(mid) > 0.8) lo = mid; else hi = mid;
  }
  const [l, r, b, tp] = bounds(hi);
  return { distance: hi, shift: new THREE.Vector2(-(l + r) / 2, -(b + tp) / 2) };
}

/** Aplica el desplazamiento NDC de fitBox a la proyección (sustituye el anterior y actualiza la inversa). */
export function applyShift(cam: THREE.PerspectiveCamera, shift: THREE.Vector2): void {
  cam.setViewOffset(cam.aspect, 1, (-shift.x * cam.aspect) / 2, shift.y / 2, cam.aspect, 1);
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
