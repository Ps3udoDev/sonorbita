import type { Api, Info, State } from "./api";

export type DataSet = { info: Info; volume: Uint8Array; left: Int16Array };

const POLL_MS = 1000 / 30;

// Rust rejects with {code, message}; the message is Spanish and safe to show.
function text(e: unknown): string {
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === "string" && m ? m : "No se pudo completar la acción. Inténtalo de nuevo.";
}

export function createController(api: Api, changed: () => void) {
  let epoch = 0; // bumped on open/play/stop: any in-flight status older than this is discarded
  let polling = false;
  let lastPoll = -Infinity;

  const c = {
    data: null as DataSet | null,
    state: null as State | null,
    busy: false,
    error: null as string | null,

    async open() {
      c.busy = true;
      c.error = null;
      changed();
      try {
        const info = await api.open_wav();
        if (!info) return; // cancelled: keep what was there
        epoch++;
        // The new session is already installed natively: never keep showing the old one.
        c.data = null;
        c.state = null;
        const [v, l] = await Promise.all([api.get_volume(info.id), api.get_left(info.id)]);
        if (
          v.byteLength !== Math.ceil(info.frames / 4800) * 96 * 17 ||
          l.byteLength !== info.frames * 2
        ) {
          throw { message: "Los datos del archivo llegaron incompletos. Vuelve a abrirlo." };
        }
        c.data = { info, volume: new Uint8Array(v), left: new Int16Array(l) };
      } catch (e) {
        c.error = text(e);
      } finally {
        c.busy = false;
        changed();
      }
    },

    async play() {
      if (!c.data) return;
      epoch++;
      c.error = null;
      try {
        c.state = await api.play(c.data.info.id);
      } catch (e) {
        c.error = text(e);
      }
      changed();
    },

    async stop() {
      if (!c.data || !c.state) return;
      epoch++;
      try {
        c.state = await api.stop(c.data.info.id, c.state.run);
      } catch (e) {
        c.error = text(e);
      }
      changed();
    },

    async poll(nowMs: number) {
      if (!c.data || c.state?.phase !== "playing") return;
      if (polling || nowMs - lastPoll < POLL_MS) return;
      polling = true;
      lastPoll = nowMs;
      const mine = epoch;
      const { id } = c.data.info;
      const run = c.state.run;
      try {
        const s = await api.status(id, run);
        if (mine === epoch && s.id === id && s.run === run) {
          c.state = s;
          changed();
        }
      } catch (e) {
        if (mine === epoch) {
          c.error = text(e);
          changed();
        }
      } finally {
        polling = false;
      }
    },
  };
  return c;
}
