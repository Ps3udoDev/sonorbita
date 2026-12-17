import { describe, expect, it } from "vitest";
import { project } from "./geometry";
import { createCameras, cutoff, fitDistance, focusRange, formatHz, visibleLevel } from "./viewSettings";

describe("viewSettings", () => {
  it("conserva cámaras independientes y etiquetas legibles", () => {
    const { volume, trace } = createCameras();
    const before = volume.position.clone();
    trace.position.set(1, 2, 0);
    trace.up.set(1, 0, 0);
    trace.zoom = 2;
    expect(volume.position.equals(before)).toBe(true);
    expect(volume.zoom).toBe(1);
    expect([0, 1 / 3, 2 / 3, 1].map(formatHz)).toEqual(["20 Hz", "200 Hz", "2 kHz", "20 kHz"]);
    expect(fitDistance(1, 0.7)).toBeGreaterThan(fitDistance(1, 2));
  });

  it("aplica el mismo corte a 2D y 3D y limita la franja", () => {
    expect([-60, -45, 0].map(cutoff)).toEqual([1, 65, 255]);
    expect([0, 1, 64, 65, 255].map((b) => visibleLevel(b, -45))).toEqual([0, 0, 0, 65, 255]);
    expect(focusRange(0, 0)).toBeNull();
    expect(focusRange(0, 50400)).toEqual([0, 2]);
    expect(focusRange(24000, 50400)).toEqual([3, 7]);
    expect(focusRange(50400, 50400)).toEqual([8, 10]);
  });

  it("filtrar proyecta igual que proyectar y filtrar, sin tocar el volumen", () => {
    const v = new Uint8Array(2 * 96 * 17);
    v[5] = 64; v[40] = 65; v[96 * 17 + 3 * 17 + 2] = 200;
    const copy = v.slice();
    const f = project(v.map((b) => visibleLevel(b, -45)));
    expect(f.bands).toEqual(project(v).bands.map((b) => visibleLevel(b, -45)));
    expect(f.sides).toEqual(project(v).sides.map((b) => visibleLevel(b, -45)));
    expect(v).toEqual(copy);
  });
});
