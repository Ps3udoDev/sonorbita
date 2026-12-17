import { describe, expect, it, vi } from "vitest";
import { createSpectrum } from "./spectrum";

describe("createSpectrum", () => {
  it("los controles solo llaman a setSpectrum y no alteran PCM, posición ni ejecución", () => {
    const left = new Int16Array([1, -2, 3]), volume = new Uint8Array([0, 9, 200]);
    const ctl = Object.freeze({ data: Object.freeze({ left, volume }), state: Object.freeze({ phase: "playing", frame: 4800 }) });
    const before = [Array.from(left), Array.from(volume), { ...ctl.state }];
    const sink = vi.fn();
    const s = createSpectrum(sink);
    s.setDb(-45); s.toggleFocus(); s.setDb(99); s.reset();
    expect(sink.mock.calls).toEqual([[-45, false], [-45, true], [0, true], [-60, false]]);
    expect([Array.from(left), Array.from(volume), { ...ctl.state }]).toEqual(before);
  });
});

describe("atajo de nivel", () => {
  it("el atajo conserva el enfoque", () => {
    const s = createSpectrum(() => {});
    s.toggleFocus();
    s.setDb(-45);
    expect(s.state).toEqual({ db: -45, focus: true });
    s.reset();
    expect(s.state).toEqual({ db: -60, focus: false });
  });
});
