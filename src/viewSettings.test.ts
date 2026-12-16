import { describe, expect, it } from "vitest";
import { createCameras, fitDistance, formatHz } from "./viewSettings";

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
});
