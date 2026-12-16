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
