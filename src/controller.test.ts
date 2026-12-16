import { describe, expect, it, vi } from "vitest";
import type { Api, State } from "./api";
import { createController } from "./controller";

function fakeApi(): Api {
  let run = 0;
  const st = (phase: State["phase"], frame: number): State => ({
    id: 1, run, frame, estimated: false, phase, underruns: 0, message: null,
  });
  return {
    open_wav: async () => ({ id: 1, name: "a.wav", frames: 48000, trimmed: false, available: true }),
    get_volume: async () => new ArrayBuffer(16320),
    get_left: async () => new ArrayBuffer(96000),
    play: async () => { run++; return st("playing", 0); },
    stop: async () => st("stopped", 200),
    status: async () => st("playing", 100),
  };
}

describe("controller", () => {
  it("ignora la posición de una ejecución anterior", async () => {
    const a = fakeApi();
    const delayed = Promise.withResolvers<State>();
    a.status = () => delayed.promise;
    const c = createController(a, () => {});
    await c.open();
    await c.play();
    const old = c.state!;
    const pending = c.poll(100);
    await c.stop();
    await c.play();
    delayed.resolve({ ...old, frame: 47000 });
    await pending;
    expect(c.state?.run).toBe(2);
    expect(c.state?.frame).toBe(0);
  });

  it("limita_consultas", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    await c.play();
    vi.spyOn(a, "status");
    await Promise.all([c.poll(100), c.poll(110), c.poll(120)]);
    expect(a.status).toHaveBeenCalledTimes(1);
  });

  it("no muestra datos viejos si falla la transferencia", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    a.get_left = async () => new ArrayBuffer(10);
    await c.open();
    expect(c.data).toBeNull();
    expect(c.error).not.toBeNull();
    expect(c.busy).toBe(false);
  });

  it("conserva datos si el WAV es inválido o se cancela", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    a.open_wav = async () => { throw { code: "wav", message: "Este archivo es mono." }; };
    await c.open();
    expect(c.data).not.toBeNull();
    expect(c.error).toBe("Este archivo es mono.");
    a.open_wav = async () => null;
    await c.open();
    expect(c.data).not.toBeNull();
  });
});
