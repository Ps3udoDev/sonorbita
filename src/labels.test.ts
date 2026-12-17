import { describe, expect, it } from "vitest";
import { placeLabel, planeMargins, type Rect } from "./labels";

const area = { x: 0, y: 0, w: 320, h: 160 };
const apart = (p: Rect, q: Rect) => p.x + p.w + 4 <= q.x || q.x + q.w + 4 <= p.x || p.y + p.h + 4 <= q.y || q.y + q.h + 4 <= p.y;
const inside = (r: Rect, b: Rect) => r.x >= b.x && r.y >= b.y && r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h;

describe("placeLabel", () => {
  it("separa las marcas esenciales o las deriva a la guía", () => {
    const a = { x: 120, y: 60, w: 60, h: 16 };
    const b = placeLabel(a, area, [a])!;
    expect(b).not.toBeNull();
    expect(Math.abs(b.y - a.y) >= 20 || Math.abs(b.x - a.x) >= 64).toBe(true);
    expect(placeLabel(a, { ...area, w: 35 }, [])).toBeNull();
    expect(planeMargins([43, 74, 55]).left).toBeGreaterThanOrEqual(82);
  });

  it("prueba original, arriba, abajo y ambos lados, siempre dentro y a 4 px", () => {
    const free = { x: 10, y: 10, w: 40, h: 16 };
    expect(placeLabel(free, area, [])).toEqual(free);
    const top = { x: 120, y: 2, w: 60, h: 16 }; // arriba se sale: abajo
    expect(placeLabel(top, area, [top])).toEqual({ ...top, y: 22 });
    const strip = { x: 0, y: 0, w: 320, h: 18 }; // sin arriba ni abajo: izquierda
    expect(placeLabel(top, strip, [top])).toEqual({ ...top, x: 56 });
    const edge = { ...top, x: 0 }; // sin izquierda: derecha
    expect(placeLabel(edge, strip, [edge])).toEqual({ ...edge, x: 64 });
    const used = [top, { ...top, x: 56 }, { ...top, x: 184 }];
    expect(placeLabel(top, strip, used)).toBeNull();
    for (const c of [top, edge, { x: 300, y: 150, w: 30, h: 16 }]) {
      const r = placeLabel(c, area, [c]);
      if (r) expect(inside(r, area) && apart(r, c)).toBe(true);
    }
  });
});

describe("planeMargins", () => {
  it("reserva el rótulo más ancho y media anchura de cada extremo temporal con 8 px de más", () => {
    expect(planeMargins([43, 74, 55], [30, 50])).toEqual({ left: 86, right: 37 });
    expect(planeMargins([10], [200, 0]).left).toBeGreaterThanOrEqual(108);
    expect(planeMargins([]).right).toBeGreaterThanOrEqual(8);
  });
});
