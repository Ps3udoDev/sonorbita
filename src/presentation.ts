import type { State } from "./api"
import { focusRange } from "./viewSettings"

export type Selection = { id: number; frame: number }
/** Tramas a 48 kHz, fin exclusivo. */
export type Span = [number, number]
export type Presentation = {
  frame: number
  frames: number
  kind: "ready" | "playing" | "stopped" | "ended" | "error" | "inspection"
  block: number
  span: Span
  focus: Span | null
}

const B = 4800

/** Posición común de las tres vistas: reproducción vigente > selección del mismo id > posición nativa o cero. */
export function present(id: number, frames: number, state: State | null, selection: Selection | null, enabled: boolean): Presentation | null {
  if (frames <= 0) return null
  const s = state && state.id === id ? state : null
  const sel = selection !== null && selection.id === id ? selection : null
  let raw = 0
  let kind: Presentation["kind"] = "ready"
  let active = false
  if (s && s.phase === "playing") { raw = s.frame; kind = "playing"; active = true }
  else if (sel) { raw = sel.frame; kind = "inspection"; active = true }
  else if (s) {
    raw = s.phase === "ended" ? frames : s.frame
    kind = s.phase
    active = s.phase === "ended" || raw > 0
  }
  const frame = Math.min(frames, Math.max(0, Math.floor(raw)))
  const block = Math.min(Math.floor(frame / B), Math.ceil(frames / B) - 1)
  const r = enabled && active ? focusRange(frame, frames) : null
  return {
    frame, frames, kind, block,
    span: [block * B, Math.min(frames, (block + 1) * B)],
    focus: r ? [r[0] * B, Math.min(frames, (r[1] + 1) * B)] : null,
  }
}

const p = (n: number, w = 2) => String(n).padStart(w, "0")

export function formatFrame(f: number): string {
  const ms = Math.floor(f / 48)
  return `${p(Math.floor(ms / 60000))}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`
}

export function formatSpan(s: Span): string {
  const sec = (f: number) => (Math.floor(f / 48) / 1000).toFixed(3).replace(".", ",")
  return `${sec(s[0])}–${sec(s[1])} s`
}
