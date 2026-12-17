import { describe, expect, it } from "vitest";
import { bandHz, points, project, trace } from "./geometry";

describe("geometry", () => {
  it("conserva el máximo de cada eje sin volver a normalizar", () => {
    const v = new Uint8Array(96 * 17);
    v[43 * 17] = 82;
    v[43 * 17 + 16] = 200;
    v[52 * 17] = 91;
    const p = project(v);
    expect([p.bands[43], p.sides[0], p.sides[16]]).toEqual([200, 91, 200]);
    expect(points(v, 4800).xyz.length).toBe(9);
  });
  it("respeta el retardo, la ventana y la posición presentada", () => {
    const l = new Int16Array(6000);
    l[0] = 8192;
    l[24] = -16384;
    l[48] = 4096;
    expect(trace(l, 48).length).toBe(0);
    expect([...trace(l, 49)]).toEqual([0.125, -0.5, 0.25]);
    expect(trace(l, 6000).length).toBe(4800 * 3);
  });
  it("coloca puntos con Z recortado a la duración y etiqueta Hz", () => {
    const v = new Uint8Array(2 * 96 * 17);
    v[(1 * 96 + 0) * 17 + 8] = 5;
    const p = points(v, 7200);
    expect(p.levels[0]).toBe(5);
    expect([p.xyz[0], p.xyz[1], p.xyz[2]]).toEqual([0, 0.5 / 96, 0.1 + 0.025].map(Math.fround));
    expect(bandHz(0)).toBeCloseTo(20);
    expect(bandHz(1)).toBeCloseTo(20000);
  });
  it("recalcula el trazo detenido sin utilizar el futuro", () => {
    for (const d of [12, 24, 48]) for (const n of [1200, 2400, 4800]) {
      const a = new Int16Array(5100);
      a[4999] = 8192;
      a[4999 - d] = -16384;
      a[4999 - 2 * d] = 4096;
      a[5000] = 32767;
      const v = trace(a, 5000, d, n);
      expect(v.length).toBe(3 * n);
      expect([...v.slice(-3)]).toEqual([0.25, -0.5, 0.125]);
      expect(trace(a, 2 * d, d, n).length).toBe(0);
      expect(trace(a, 0, d, n).length).toBe(0);
      const b = new Int16Array(5100);
      b[0] = 4096;
      b[d] = -16384;
      b[2 * d] = 8192;
      expect([...trace(b, 2 * d + 1, d, n)]).toEqual([0.25, -0.5, 0.125]); // primera terna
      expect(trace(new Int16Array(5100), 5000, d, n).every((x) => x === 0)).toBe(true);
    }
  });
  it("R2: el último medio intervalo de 1,05 s centra Z en 1,025 s", () => {
    const v = new Uint8Array(11 * 96 * 17);
    v[10 * 96 * 17] = 9;
    expect(points(v, 50400).xyz[2]).toBeCloseTo(1.025);
  });
});
