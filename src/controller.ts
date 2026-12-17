import type { Api, Info, State } from "./api";
import { present, type Presentation, type Selection } from "./presentation";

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

export function createController(api: Api, changed: () => void, onPoll?: (s: State, asked: number, received: number) => void) {
  let epoch = 0; // bumped on open/play/stop: any in-flight status older than this is discarded
  let polling = false;
  let lastPoll = -Infinity;

  const c = {
    data: null as DataSet | null,
    state: null as State | null,
    busy: false,
    error: null as string | null,
    lost: false, // la última apertura instaló una sesión y falló su transferencia: ofrecer «Volver a abrir»
    selection: null as Selection | null,
    pending: null as "play" | "stop" | null,
    revision: 0, // bumped on open/install/play/stop: a gesture started before is stale

    canInspect(): boolean {
      return !!c.data && !c.busy && !c.pending && c.state?.phase !== "playing";
    },

    inspect(id: number, revision: number, frame: number) {
      if (!c.canInspect() || id !== c.data!.info.id || revision !== c.revision || !Number.isFinite(frame)) return;
      c.selection = { id, frame: Math.min(c.data!.info.frames, Math.max(0, Math.round(frame))) };
      changed();
    },

    presentation(focus: boolean): Presentation | null {
      return c.data && present(c.data.info.id, c.data.info.frames, c.state, c.selection, focus);
    },

    async open() {
      if (c.busy || c.pending || c.state?.phase === "playing") return;
      c.busy = true;
      c.revision++;
      c.error = null;
      c.lost = false;
      changed();
      let installed = false;
      try {
        const info = await api.open_audio();
        if (!info) return; // cancelled: keep what was there
        installed = true;
        epoch++;
        c.revision++;
        // The new session is already installed natively: never keep showing the old one.
        c.data = null;
        c.state = null;
        c.selection = null;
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
        c.lost = installed;
      } finally {
        c.busy = false;
        changed();
      }
    },

    async play() {
      // Restarting while already playing is allowed; a second order while one is in flight is not.
      if (c.busy || c.pending || !c.data) return;
      const mine = ++epoch;
      const { id } = c.data.info;
      c.pending = "play";
      c.revision++;
      c.error = null;
      changed(); // la interfaz bloquea los botones mientras la orden está en curso
      try {
        const s = await api.play(id);
        if (mine !== epoch) return; // another open/play/stop superseded this call
        c.state = s;
        // Only a confirmed start of this session drops the manual inspection.
        if (s.id === id && s.phase === "playing") c.selection = null;
      } catch (e) {
        if (mine !== epoch) return;
        c.error = text(e);
        // Rust keeps the Error phase in `last`; refresh so the button offers «Reintentar salida».
        try {
          const s = await api.status(id, c.state?.run ?? 0);
          if (mine === epoch) c.state = s;
        } catch {
          /* keep the existing state */
        }
      } finally {
        c.pending = null;
        changed();
      }
    },

    async stop() {
      if (c.pending || !c.data || !c.state) return;
      const mine = ++epoch;
      c.pending = "stop";
      c.revision++;
      changed();
      try {
        const s = await api.stop(c.data.info.id, c.state.run);
        if (mine !== epoch) return;
        c.state = s;
      } catch (e) {
        if (mine !== epoch) return;
        c.error = text(e);
      } finally {
        c.pending = null;
        changed();
      }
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
        const asked = performance.now();
        const s = await api.status(id, run);
        const received = performance.now();
        if (mine === epoch && s.id === id && s.run === run) {
          c.state = s;
          onPoll?.(s, asked, received);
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
