import { describe, expect, it, vi } from "vitest";
import type { Api, Info, State } from "./api";
import { createController, describeSource, outputFailed } from "./controller";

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
    const onPoll = vi.fn();
    const c = createController(a, () => {}, onPoll);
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
    expect(onPoll).not.toHaveBeenCalled();
  });

  it("avisa de un sondeo aceptado con sus tiempos", async () => {
    const onPoll = vi.fn();
    const c = createController(fakeApi(), () => {}, onPoll);
    await c.open();
    await c.play();
    await c.poll(100);
    expect(onPoll).toHaveBeenCalledTimes(1);
    const [s, asked, received] = onPoll.mock.calls[0];
    expect(s).toBe(c.state);
    expect(received).toBeGreaterThanOrEqual(asked);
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
    expect(c.lost).toBe(true);
    a.open_audio = async () => null;
    await c.open();
    expect(c.lost).toBe(false); // cancelar no ofrece «Volver a abrir»
  });

  it("conserva datos si el archivo no es válido o se cancela", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    a.open_audio = async () => { throw { code: "format", message: "Este archivo es mono." }; };
    await c.open();
    expect(c.data).not.toBeNull();
    expect(c.error).toBe("Este archivo es mono.");
    expect(c.lost).toBe(false);
    a.open_audio = async () => null;
    await c.open();
    expect(c.data).not.toBeNull();
  });

  it("una orden pendiente bloquea apertura, otra orden e inspección", async () => {
    const a = fakeApi();
    const open = vi.spyOn(a, "open_audio");
    const c = createController(a, () => {});
    await c.open();
    c.inspect(1, c.revision, 24000);
    const late = Promise.withResolvers<State>();
    const play = vi.spyOn(a, "play").mockImplementationOnce(() => late.promise);
    const p = c.play();
    expect(c.pending).toBe("play");
    expect(c.canInspect()).toBe(false);
    await c.open();
    await c.play();
    c.inspect(1, c.revision, 100);
    expect(open).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
    expect(c.selection).toEqual({ id: 1, frame: 24000 });
    late.resolve({ id: 1, run: 1, frame: 0, estimated: false, phase: "playing", underruns: 0, message: null });
    await p;
    expect(c.pending).toBeNull();
    expect(c.state?.run).toBe(1);
    expect(c.selection).toBeNull();

    const old = Promise.withResolvers<State>();
    a.status = () => old.promise;
    const polled = c.poll(100);
    const held = Promise.withResolvers<State>();
    const stop = vi.spyOn(a, "stop").mockImplementationOnce(() => held.promise);
    const s = c.stop();
    expect(c.pending).toBe("stop");
    await c.open();
    await c.play();
    await c.stop();
    c.inspect(1, c.revision, 100);
    expect([open.mock.calls.length, play.mock.calls.length, stop.mock.calls.length]).toEqual([1, 1, 1]);
    expect(c.selection).toBeNull();
    held.resolve({ id: 1, run: 1, frame: 300, estimated: false, phase: "stopped", underruns: 0, message: null });
    await s;
    expect(c.pending).toBeNull();
    c.inspect(1, c.revision, 1000);
    old.resolve({ id: 1, run: 1, frame: 40000, estimated: false, phase: "playing", underruns: 0, message: null });
    await polled;
    expect(c.state?.phase).toBe("stopped");
    expect(c.selection).toEqual({ id: 1, frame: 1000 });
    expect(c.presentation(false)?.frame).toBe(1000);
  });

  it("un fallo de salida no descarta la selección", async () => {
    const a = fakeApi();
    const play = vi.spyOn(a, "play");
    const poll = vi.spyOn(a, "status");
    const c = createController(a, () => {});
    await c.open();
    const rev = c.revision;
    c.inspect(1, rev, 24000);
    expect([play.mock.calls.length, poll.mock.calls.length]).toEqual([0, 0]);
    play.mockRejectedValueOnce({ code: "no_output", message: "Sin salida." });
    poll.mockResolvedValueOnce({ id: 1, run: 0, frame: 0, estimated: false, phase: "error", underruns: 0, message: "Sin salida." });
    await c.play();
    expect(c.presentation(false)?.frame).toBe(24000);
    await c.play();
    expect(c.selection).toBeNull();
    await c.stop();
    c.inspect(1, rev, 30000);
    expect(c.presentation(false)?.frame).toBe(200);
  });

  it("inspección sin dispositivo: limita, redondea y rechaza valores inválidos", async () => {
    const a = fakeApi();
    a.open_audio = async () => ({ id: 1, name: "a.wav", frames: 48000, trimmed: false, available: false, source: SRC });
    const c = createController(a, () => {});
    expect(c.canInspect()).toBe(false);
    await c.open();
    expect(c.canInspect()).toBe(true);
    const r = c.revision;
    c.inspect(1, r, 0);
    expect(c.selection).toEqual({ id: 1, frame: 0 });
    c.inspect(1, r, 99999);
    expect(c.selection?.frame).toBe(48000);
    c.inspect(1, r, -5);
    expect(c.selection?.frame).toBe(0);
    c.inspect(1, r, 10.6);
    expect(c.selection?.frame).toBe(11);
    c.inspect(1, r, NaN);
    c.inspect(1, r, Infinity);
    c.inspect(2, r, 500);
    c.inspect(1, r + 1, 500);
    expect(c.selection?.frame).toBe(11);
    expect(c.state).toBeNull(); // la inspección no escribe State.frame
  });

  it("transferencia corta o rechazada por separado: sin presentación y recuperación al reabrir", async () => {
    for (const broken of ["shortVolume", "rejectedLeft"] as const) {
      const a = fakeApi();
      const c = createController(a, () => {});
      await c.open();
      c.inspect(1, c.revision, 500);
      if (broken === "shortVolume") a.get_volume = async () => new ArrayBuffer(10);
      else a.get_left = async () => { throw { message: "Fallo de lectura." }; };
      await c.open();
      expect(c.data).toBeNull();
      expect(c.presentation(true)).toBeNull();
      expect(c.canInspect()).toBe(false);
      a.get_volume = async () => new ArrayBuffer(16320);
      a.get_left = async () => new ArrayBuffer(96000);
      await c.open();
      expect(c.presentation(true)?.frame).toBe(0);
      expect(c.canInspect()).toBe(true);
    }
  });

  it("cancelar conserva la selección; otro archivo la borra; un error en marcha conserva la trama", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    c.inspect(1, c.revision, 700);
    a.open_audio = async () => null;
    await c.open();
    expect(c.selection).toEqual({ id: 1, frame: 700 });
    a.open_audio = async () => ({ id: 2, name: "b.wav", frames: 48000, trimmed: false, available: true, source: SRC });
    a.play = async (id) => ({ id, run: 1, frame: 0, estimated: false, phase: "playing", underruns: 0, message: null });
    a.status = async (id, run) => ({ id, run, frame: 100, estimated: false, phase: "playing", underruns: 0, message: null });
    await c.open();
    expect(c.selection).toBeNull();
    expect(c.data?.info.id).toBe(2);
    await c.play();
    await c.poll(100);
    a.status = async () => { throw { message: "Sin salida." }; };
    await c.poll(500);
    expect(c.presentation(false)).toMatchObject({ kind: "error", frame: 100 });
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

  it("serializa las aperturas hasta recibir los dos bloques", async () => {
    const a = fakeApi();
    const open = vi.spyOn(a, "open_audio");
    const play = vi.spyOn(a, "play");
    const c = createController(a, () => {});
    await c.open();
    const gate = Promise.withResolvers<ArrayBuffer>();
    a.get_left = () => gate.promise;
    const first = c.open();
    await Promise.resolve();
    expect(c.busy).toBe(true);
    expect(c.data).toBeNull();
    const second = c.open();
    await c.play();
    expect(open).toHaveBeenCalledTimes(2);
    expect(play).not.toHaveBeenCalled();
    gate.resolve(new ArrayBuffer(10));
    await Promise.all([first, second]);
    expect(c.data).toBeNull();
    expect(c.error).toMatch(/abrir/i);
    expect(c.busy).toBe(false);
  });

  it("abrir durante la reproducción se ignora", async () => {
    const a = fakeApi();
    const open = vi.spyOn(a, "open_audio");
    const c = createController(a, () => {});
    await c.open();
    await c.play();
    await c.open();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("reproducir durante el selector se ignora y cancelar conserva todo", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    await c.play();
    await c.stop();
    const { data, state } = c;
    const dialog = Promise.withResolvers<Info | null>();
    a.open_audio = () => dialog.promise;
    const play = vi.spyOn(a, "play");
    const p = c.open();
    await c.play();
    expect(play).not.toHaveBeenCalled();
    dialog.resolve(null);
    await p;
    expect(c.data).toBe(data);
    expect(c.state).toBe(state);
    expect(c.busy).toBe(false);
  });

  it("un fallo de transferencia espera ambas respuestas y deja la escena vacía", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    a.get_volume = async () => { throw { message: "Fallo de lectura." }; };
    let leftDone = false;
    a.get_left = async () => { await Promise.resolve(); await Promise.resolve(); leftDone = true; return new ArrayBuffer(96000); };
    await c.open();
    expect(leftDone).toBe(true);
    expect(c.data).toBeNull();
    expect(c.error).toBe("Fallo de lectura.");
    const play = vi.spyOn(a, "play");
    await c.play();
    expect(play).not.toHaveBeenCalled();
    a.get_volume = async () => new ArrayBuffer(16320); // reapertura posible
    a.get_left = async () => new ArrayBuffer(96000);
    await c.open();
    expect(c.data).not.toBeNull();
  });

  it("sin salida, play reintenta con el mismo id sin reabrir ni transferir", async () => {
    const a = fakeApi();
    const c = createController(a, () => {});
    await c.open();
    a.play = async () => { throw { message: "Sin salida." }; };
    a.status = async () => ({ id: 1, run: 0, frame: 0, estimated: false, phase: "error", underruns: 0, message: "Sin salida." });
    await c.play();
    const open = vi.spyOn(a, "open_audio"), vol = vi.spyOn(a, "get_volume"), left = vi.spyOn(a, "get_left");
    const play = vi.fn(async (id: number) => ({ id, run: 1, frame: 0, estimated: false, phase: "playing" as const, underruns: 0, message: null }));
    a.play = play;
    await c.play();
    expect(play).toHaveBeenCalledWith(1);
    expect([open, vol, left].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    expect(c.state?.phase).toBe("playing");
  });
});

describe("describeSource", () => {
  const info = (source: Info["source"]): Info => ({ id: 1, name: "x", frames: 1, trimmed: false, available: true, source });
  it("describe MP3 con remuestreo y WAV a 48 kHz", () => {
    expect(describeSource(info({ ...SRC, format: "mp3", rate: 44100 }))).toBe("MP3 · estéreo · 44,1 kHz → reproducción a 48 kHz");
    expect(describeSource(info(SRC))).toBe("WAV PCM 16 bits · estéreo · 48 kHz");
  });
});
