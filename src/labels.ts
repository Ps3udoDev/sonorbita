/** Rectángulo en px CSS de la capa de marcas. */
export type Rect = { x: number; y: number; w: number; h: number };

const GAP = 4; // separación mínima entre marcas

const clash = (a: Rect, b: Rect) =>
  a.x < b.x + b.w + GAP && b.x < a.x + a.w + GAP && a.y < b.y + b.h + GAP && b.y < a.y + a.h + GAP;
const within = (r: Rect, b: Rect) => r.x >= b.x && r.y >= b.y && r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h;

/** Primera posición libre entre original, arriba, abajo, izquierda y derecha, con la caja entera dentro de `bounds`; null si no cabe. */
export function placeLabel(candidate: Rect, bounds: Rect, used: readonly Rect[]): Rect | null {
  const dx = candidate.w + GAP, dy = candidate.h + GAP;
  for (const [ox, oy] of [[0, 0], [0, -dy], [0, dy], [-dx, 0], [dx, 0]]) {
    const r = { ...candidate, x: candidate.x + ox, y: candidate.y + oy };
    if (within(r, bounds) && !used.some((u) => clash(r, u))) return r;
  }
  return null;
}

/** Márgenes compartidos de las filas 2D: el rótulo lateral más ancho y media anchura de cada extremo temporal (inicio, fin). */
export function planeMargins(widths: readonly number[], ends: readonly [number, number] = [0, 0]): { left: number; right: number } {
  const pad = 12; // 8 px entre texto y datos (cabe el rombo de selección) + 4 px al borde
  return { left: Math.max(0, ...widths, ends[0] / 2) + pad, right: ends[1] / 2 + pad };
}
