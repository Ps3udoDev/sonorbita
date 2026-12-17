import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { project } from "./geometry";
import { applyShift, createCameras, cutoff, fitBox, focusRange, formatHz, visibleLevel } from "./viewSettings";

/** Encuadra con fitBox como la escena y mide las ocho esquinas proyectadas: [xmin, xmax, ymin, ymax] en NDC. */
function projectBounds(half: THREE.Vector3, aspect: number): number[] {
  const dir = new THREE.Vector3(3.2, 1.7, 5.2).normalize();
  const { distance, shift } = fitBox(half, dir, aspect);
  const cam = new THREE.PerspectiveCamera(45, aspect, 0.1, 50);
  cam.position.copy(dir).multiplyScalar(distance);
  cam.lookAt(0, 0, 0);
  applyShift(cam, shift);
  cam.updateMatrixWorld();
  const b = [Infinity, -Infinity, Infinity, -Infinity];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const p = new THREE.Vector3(sx * half.x, sy * half.y, sz * half.z).project(cam);
    b[0] = Math.min(b[0], p.x); b[1] = Math.max(b[1], p.x); b[2] = Math.min(b[2], p.y); b[3] = Math.max(b[3], p.y);
  }
  return b;
}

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
  });

  it("encuadra por caja y deja al menos el ocho por ciento por lado", () => {
    for (const half of [new THREE.Vector3(1, .5, 1.5), new THREE.Vector3(1, 1, 1)]) {
      for (const aspect of [.7, 1, 2, 3]) {
        const [l, r, b, t] = projectBounds(half, aspect);
        expect(Math.max(-l, r, -b, t)).toBeLessThanOrEqual(.84001);
        expect(Math.max(r - l, t - b) / 2).toBeGreaterThanOrEqual(.75);
        expect(Math.abs(l + r) + Math.abs(b + t)).toBeLessThan(.001);
      }
    }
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
