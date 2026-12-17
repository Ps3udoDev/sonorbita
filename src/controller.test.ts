import { describe, expect, it, vi } from "vitest";
import type { Api, Info, State } from "./api";
import { createController, outputFailed } from "./controller";

const SRC: Info["source"] = { format: "wavPcm16", rate: 48000, channels: 2, saturated: 0, gapless: null };

function fakeApi(): Api {
  let run = 0;
  const st = (phase: State["phase"], frame: number): State => ({
    id: 1, run, frame, estimated: false, phase, underruns: 0, message: null,
  });
  return {
    open_audio: async () => ({ id: 1, name: "a.wav", frames: 48000, trimmed: false, available: true, source: SRC }),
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
    a.open_audio = async () => { throw { code: "wav", message: "Este archivo es mono." }; };
    await c.open();
    expect(c.data).not.toBeNull();
    expect(c.error).toBe("Este archivo es mono.");
    a.open_audio = async () => null;
    await c.open();
    expect(c.data).not.toBeNull();
  });

  it("descarta play tardío si open termina antes", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    const late = Promise.withResolvers<State>();
    a.play = () => late.promise;
    const p = c.play();
    a.open_audio = async () => ({ id: 2, name: "b.wav", frames: 48000, trimmed: false, available: true, source: SRC });
    await c.open();
    late.resolve({ id: 1, run: 1, frame: 5, estimated: false, phase: "playing", underruns: 0, message: null });
    await p;
    expect(c.data?.info.id).toBe(2);
    expect(c.state).toBeNull();
  });

  it("un status rechazado deja la fase en error y detiene las consultas", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    await c.play();
    a.status = async () => { throw { code: "x", message: "Sin salida." }; };
    await c.poll(100);
    expect(c.state?.phase).toBe("error");
    expect(c.state?.message).toBe("Sin salida.");
    vi.spyOn(a, "status");
    await c.poll(500);
    expect(a.status).not.toHaveBeenCalled();
  });

  it("outputFailed: el estado vivo manda sobre info.available", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    const d = { ...c.data!, info: { ...c.data!.info, available: false } };
    expect(outputFailed(d, null)).toBe(true);
    await c.play();
    expect(outputFailed(d, c.state)).toBe(false);
    expect(outputFailed(d, { ...c.state!, phase: "error" })).toBe(true);
  });

  it("play rechazado refresca el estado y ofrece reintentar", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    a.play = async () => { throw { code: "no_output", message: "Sin salida." }; };
    a.status = async () => ({ id: 1, run: 0, frame: 0, estimated: false, phase: "error", underruns: 0, message: "Sin salida." });
    await c.play();
    expect(outputFailed(c.data, c.state)).toBe(true);
    expect(c.error).toBe("Sin salida.");
  });
});
