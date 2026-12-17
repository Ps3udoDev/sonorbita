import { describe, expect, it, vi } from "vitest";
import { activateControls, replaceResources } from "./scene";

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
