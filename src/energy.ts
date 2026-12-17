import * as THREE from "three";

export const NOCHE = 0x15152d, NIEBLA = 0xf6f7fc, LAVANDA = 0xada5ff;
/** Peso del color fuera de la franja de enfoque; la mezcla con Noche se hace en lineal en 2D y 3D. */
export const CONTEXT = 0.15;

const BG = new THREE.Color(NOCHE); // lineal
// Brillo = energía: Noche→Lavanda (0…0,6) y Lavanda→Niebla (0,6…1). Índice = byte 1…255; el cero es fondo.
const LUT: THREE.Color[] = Array.from({ length: 256 }, (_, v) => {
  if (!v) return BG.clone();
  const t = (v - 1) / 254;
  return t < 0.6
    ? new THREE.Color(NOCHE).lerp(new THREE.Color(LAVANDA), 0.3 + (t / 0.6) * 0.7)
    : new THREE.Color(LAVANDA).lerp(new THREE.Color(NIEBLA), (t - 0.6) / 0.4);
});

const encode = (c: THREE.Color): [number, number, number] => {
  const s = c.clone().convertLinearToSRGB();
  return [Math.round(s.r * 255), Math.round(s.g * 255), Math.round(s.b * 255)];
};
const ACTIVE = LUT.map(encode);
const OUTSIDE = LUT.map((c, v) => (v ? encode(BG.clone().lerp(c, CONTEXT)) : ACTIVE[0]));

/** Color lineal compartido (atributos 3D); no modificar el resultado. */
export function linearLevel(byte: number): THREE.Color {
  return LUT[byte];
}

/** sRGB de 8 bits para la textura 2D: mezcla lineal con Noche fuera del enfoque y una sola codificación. */
export function encodedLevel(byte: number, outside: boolean): [number, number, number] {
  return (outside ? OUTSIDE : ACTIVE)[byte];
}

/** Gradiente CSS de la leyenda con la misma tabla (bytes 1…255). */
export function legendGradient(): string {
  const bytes = [...Array.from({ length: 16 }, (_, i) => 1 + i * 16), 153, 255].sort((a, b) => a - b); // 153 ≈ Lavanda
  const stops = bytes.map((b) => `rgb(${encodedLevel(b, false).join(" ")}) ${(((b - 1) / 254) * 100).toFixed(1)}%`);
  return `linear-gradient(to right, ${stops.join(", ")})`;
}
