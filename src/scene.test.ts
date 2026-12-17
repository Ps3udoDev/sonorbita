import { describe, expect, it, vi } from "vitest";
import { activateControls, clearFile, replaceResources } from "./scene";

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
