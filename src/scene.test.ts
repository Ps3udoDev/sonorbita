import { describe, expect, it, vi } from "vitest";
import { activateControls, clearFile, indicators, replaceResources } from "./scene";
import { present } from "./presentation";

describe("replaceResources", () => {
  it("libera una vez los recursos exclusivos de cada archivo", () => {
    const dispose = vi.fn();
    let group: Array<{ dispose(): void }> = [];
    for (let i = 0; i < 10; i++) group = replaceResources(group, [{ dispose }]);
    expect(dispose).toHaveBeenCalledTimes(9);
    group = replaceResources(group, []);
    expect(dispose).toHaveBeenCalledTimes(10);
    expect(group).toHaveLength(0);
  });
});

describe("activateControls", () => {
  it("habilita solo el modo espacial activo y nunca restablece (R1)", () => {
    const reset = vi.fn();
    const volume = { enabled: true, reset }, trace = { enabled: false, reset };
    const on = () => [volume.enabled, trace.enabled];
    activateControls("trace", { volume, trace });
    expect(on()).toEqual([false, true]);
    activateControls("planes", { volume, trace });
    expect(on()).toEqual([false, false]);
    activateControls("volume", { volume, trace });
    expect(on()).toEqual([true, false]);
    expect(reset).not.toHaveBeenCalled();
  });

  it("el estado inicial (controles recién creados, ambos activos) queda en [true,false]", () => {
    const volume = { enabled: true }, trace = { enabled: true };
    activateControls("volume", { volume, trace });
    expect([volume.enabled, trace.enabled]).toEqual([true, false]);
  });
});

describe("clearFile", () => {
  it("cargar → limpiar dos veces → cargar libera una vez cada recurso y no deja restos", () => {
    const mk = (file: boolean) => ({ dispose: vi.fn(), remove: vi.fn(), file });
    const slot = (res: { dispose(): void }[], o: object[], m: ReturnType<typeof mk>[]) => ({
      res, objs: o.map((x) => ({ parent: { remove: vi.fn() }, o: x })), marks: m.map((x) => ({ el: x, file: x.file })),
    });
    const r1 = [mk(true), mk(true)], fixedMark = mk(false), fileMark = mk(true);
    let f = slot(r1, [{}, {}], [fixedMark, fileMark]);
    const parents = f.objs.map((x) => x.parent);
    f = clearFile(f);
    f = clearFile(f);
    r1.forEach((r) => expect(r.dispose).toHaveBeenCalledTimes(1));
    parents.forEach((p) => expect(p.remove).toHaveBeenCalledTimes(1));
    expect(fileMark.remove).toHaveBeenCalledTimes(1);
    expect(fixedMark.remove).not.toHaveBeenCalled();
    expect([f.res.length, f.objs.length, f.marks.length]).toEqual([0, 0, 1]);
    const r2 = [mk(true)];
    f = clearFile({ ...f, res: r2 }); // un archivo nuevo ocupa el hueco; limpiar lo libera una sola vez
    expect(r2[0].dispose).toHaveBeenCalledTimes(1);
  });
});

describe("indicators", () => {
  it("oculta la punta hasta la primera terna y limpia todos los marcadores", () => {
    const at = (frame: number) => present(1, 50400, null, { id: 1, frame }, true);
    expect(indicators(null, 24)).toEqual({ marker: "none", tip: false, range: null });
    expect(indicators(at(0), 24)).toEqual({ marker: "selection", tip: false, range: [0, 14400] });
    expect(indicators(at(48), 24).tip).toBe(false);
    expect(indicators(at(49), 24).tip).toBe(true);
    expect(indicators(at(50400), 24).range).toEqual([38400, 50400]);
  });

  it("sin selección ni escucha no hay marcador; tras escuchar, el de audio", () => {
    const st = (phase: "playing" | "stopped" | "ended" | "error", frame: number) =>
      ({ id: 1, run: 1, frame, estimated: false, phase, underruns: 0, message: null });
    expect(indicators(present(1, 50400, null, null, true), 24)).toEqual({ marker: "none", tip: false, range: null });
    expect(indicators(present(1, 50400, st("error", 0), null, true), 24).marker).toBe("none");
    expect(indicators(present(1, 50400, st("playing", 0), null, true), 24).marker).toBe("audio");
    expect(indicators(present(1, 50400, st("stopped", 4800), null, false), 24)).toEqual({ marker: "audio", tip: true, range: null });
    expect(indicators(present(1, 50400, st("ended", 0), null, true), 24).marker).toBe("audio");
  });
});
