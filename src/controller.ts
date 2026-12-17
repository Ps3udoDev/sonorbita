import type { Api, Info, State } from "./api";

export type DataSet = { info: Info; volume: Uint8Array; left: Int16Array };

const POLL_MS = 1000 / 30;

// Rust rejects with {code, message}; the message is Spanish and safe to show.
function text(e: unknown): string {
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === "string" && m ? m : "No se pudo completar la acción. Inténtalo de nuevo.";
}

// The live state wins over the static Info.available captured at open time.
export function outputFailed(data: DataSet | null, state: State | null): boolean {
  return state ? state.phase === "error" : data?.info.available === false;
}

export function describeSource(info: Info): string {
  const { format, rate } = info.source;
  const khz = `${rate / 1000}`.replace(".", ",") + " kHz";
  const head = format === "mp3" ? "MP3" : "WAV PCM 16 bits";
  return `${head} · estéreo · ${khz}${rate === 48000 ? "" : " → reproducción a 48 kHz"}`;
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
      if (c.busy || c.state?.phase === "playing") return;
      c.busy = true;
      c.error = null;
      changed();
      try {
        const info = await api.open_audio();
        if (!info) return; // cancelled: keep what was there
        epoch++;
        // The new session is already installed natively: never keep showing the old one.
        c.data = null;
        c.state = null;
        changed();
        // Wait for both even if one fails: no transfer may outlive this call.
        const [rv, rl] = await Promise.allSettled([api.get_volume(info.id), api.get_left(info.id)]);
        if (rv.status === "rejected") throw rv.reason;
        if (rl.status === "rejected") throw rl.reason;
        const v = rv.value, l = rl.value;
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
      if (c.busy || !c.data) return;
      const mine = ++epoch;
      c.error = null;
      try {
        const s = await api.play(c.data.info.id);
        if (mine !== epoch) return; // another open/play/stop superseded this call
        c.state = s;
      } catch (e) {
        if (mine !== epoch) return;
        c.error = text(e);
        // Rust keeps the Error phase in `last`; refresh so the button offers «Reintentar salida».
        try {
          const s = await api.status(c.data.info.id, c.state?.run ?? 0);
          if (mine === epoch) c.state = s;
        } catch {
          /* keep the existing state */
        }
      }
      changed();
    },

    async stop() {
      if (!c.data || !c.state) return;
      const mine = ++epoch;
      try {
        const s = await api.stop(c.data.info.id, c.state.run);
        if (mine !== epoch) return;
        c.state = s;
      } catch (e) {
        if (mine !== epoch) return;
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
      const prev = c.state;
      const run = prev.run;
      try {
        const s = await api.status(id, run);
        if (mine === epoch && s.id === id && s.run === run) {
          c.state = s;
          changed();
        }
      } catch (e) {
        if (mine === epoch) {
          // Stop polling and offer the retry button instead of repeating the error at 30 Hz.
          c.state = { ...prev, phase: "error", message: text(e) };
          changed();
        }
      } finally {
        polling = false;
      }
    },
  };
  return c;
}
