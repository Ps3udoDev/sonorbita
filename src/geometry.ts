const BANDS = 96;
const SIDES = 17;
const RATE = 48000;
const BLOCK = 4800;
const CELL = BANDS * SIDES;

/** Máximo sobre el eje que desaparece; el tiempo es el primer índice. */
export function project(v: Uint8Array): { bands: Uint8Array; sides: Uint8Array } {
  const blocks = Math.floor(v.length / CELL);
  const bands = new Uint8Array(blocks * BANDS);
  const sides = new Uint8Array(blocks * SIDES);
  for (let t = 0; t < blocks; t++) {
    for (let b = 0; b < BANDS; b++) {
      for (let s = 0; s < SIDES; s++) {
        const x = v[(t * BANDS + b) * SIDES + s];
        if (x > bands[t * BANDS + b]) bands[t * BANDS + b] = x;
        if (x > sides[t * SIDES + s]) sides[t * SIDES + s] = x;
      }
    }
  }
  return { bands, sides };
}

/** Solo celdas visibles (byte > 0): XYZ plano y el byte crudo de cada una. */
export function points(v: Uint8Array, frames: number): { xyz: Float32Array; levels: Uint8Array } {
  const blocks = Math.floor(v.length / CELL);
  let n = 0;
  for (let i = 0; i < blocks * CELL; i++) if (v[i]) n++;
  const xyz = new Float32Array(n * 3);
  const levels = new Uint8Array(n);
  let k = 0;
  for (let t = 0; t < blocks; t++) {
    const start = t * BLOCK;
    const z = (start + Math.min(start + BLOCK, frames)) / 2 / RATE;
    for (let b = 0; b < BANDS; b++) {
      for (let s = 0; s < SIDES; s++) {
        const x = v[(t * BANDS + b) * SIDES + s];
        if (!x) continue;
        xyz[k * 3] = s / 8 - 1;
        xyz[k * 3 + 1] = (b + 0.5) / BANDS;
        xyz[k * 3 + 2] = z;
        levels[k++] = x;
      }
    }
  }
  return { xyz, levels };
}

/** Inverso de Y = log2(f/20)/log2(1000). */
export function bandHz(y: number): number {
  return 20 * Math.pow(1000, y);
}

/** Ternas (s[n], s[n-d], s[n-2d]) / 32768 de los últimos `length` puntos válidos; solo usa muestras anteriores a `endExclusive`. */
export function trace(left: Int16Array, endExclusive: number, delay = 24, length = BLOCK): Float32Array {
  const end = Math.min(Math.max(0, Math.floor(endExclusive)), left.length);
  const from = Math.max(2 * delay, end - length);
  const out = new Float32Array(Math.max(0, end - from) * 3);
  for (let n = from, k = 0; n < end; n++, k += 3) {
    out[k] = left[n] / 32768;
    out[k + 1] = left[n - delay] / 32768;
    out[k + 2] = left[n - 2 * delay] / 32768;
  }
  return out;
}
