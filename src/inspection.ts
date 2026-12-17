/** Ancho CSS del tirador de la barra; debe coincidir con style.css. */
export const THUMB = 16

export type Gesture = { id: number; revision: number; frames: number }

/** Trama entera más próxima a N × x, con x limitada a [0, 1]. */
export function frameAt(x: number, frames: number): number {
  return Math.round(frames * Math.min(1, Math.max(0, x)))
}

/** 1 ms (48 tramas) o 100 ms con Mayús; Inicio y Fin van a los extremos. null si la tecla no aplica. */
export function stepFrame(f: number, frames: number, key: string, shift: boolean): number | null {
  const d = shift ? 4800 : 48
  const next =
    key === "Home" ? 0 :
    key === "End" ? frames :
    key === "ArrowLeft" || key === "ArrowDown" ? f - d :
    key === "ArrowRight" || key === "ArrowUp" ? f + d : null
  return next === null ? null : Math.min(frames, Math.max(0, next))
}

/**
 * Barra de inspección silenciosa: arrastre con captura y teclado, sin audio ni llamadas nativas.
 * El gesto guarda el token (id, revision) al empezar; `flush` aplica el último movimiento una vez por cuadro
 * y lo descarta si el token ya no coincide con `current()`.
 */
export function bindInspection(
  el: HTMLInputElement,
  current: () => Gesture | null,
  select: (id: number, revision: number, frame: number) => void,
) {
  let token: Gesture | null = null
  let pointer: number | null = null // puntero capturado mientras se arrastra
  let pending: number | null = null

  const frameOf = (e: PointerEvent, frames: number) => {
    const r = el.getBoundingClientRect()
    return frameAt((e.clientX - r.left - THUMB / 2) / Math.max(1, r.width - THUMB), frames)
  }
  const release = () => {
    const id = pointer
    pointer = null
    if (id !== null && el.hasPointerCapture(id)) el.releasePointerCapture(id)
  }
  /** Descarta lo pendiente; el último valor aplicado se conserva. */
  const cancel = () => {
    pending = null
    token = null
    release()
  }

  const on: Record<string, (e: Event) => void> = {
    pointerdown(e) {
      const p = e as PointerEvent
      if (!p.isPrimary || p.button !== 0) return
      p.preventDefault() // sin arrastre nativo que duplique la selección
      cancel()
      const g = current()
      if (!g) return
      el.focus()
      token = g
      pointer = p.pointerId
      el.setPointerCapture(p.pointerId)
      pending = frameOf(p, g.frames)
    },
    pointermove(e) {
      const p = e as PointerEvent
      if (token && p.pointerId === pointer) pending = frameOf(p, token.frames)
    },
    pointerup(e) {
      const p = e as PointerEvent
      if (p.pointerId !== pointer) return
      pending = frameOf(p, token!.frames)
      release() // el punto final queda pendiente hasta el próximo flush
    },
    pointercancel: cancel,
    lostpointercapture(e) {
      if ((e as PointerEvent).pointerId === pointer) cancel() // pérdida involuntaria durante el arrastre
    },
    blur: cancel,
    keydown(e) {
      const k = e as KeyboardEvent
      if (k.ctrlKey || k.metaKey || k.altKey) return
      if (k.key === "PageUp" || k.key === "PageDown") return k.preventDefault() // sin paso nativo fuera de escala
      const g = current()
      const next = g && stepFrame(Number(el.value), g.frames, k.key, k.shiftKey)
      if (next === null || next === undefined || !g) return
      k.preventDefault()
      cancel()
      el.value = String(next)
      select(g.id, g.revision, next)
    },
  }
  for (const [t, f] of Object.entries(on)) el.addEventListener(t, f)

  return {
    flush() {
      if (!token || pending === null) return
      const g = current()
      const t = token
      const f = pending
      pending = null
      if (!g || g.id !== t.id || g.revision !== t.revision) return cancel()
      if (pointer === null) token = null // gesto terminado: ya no acepta movimientos
      el.value = String(f)
      select(t.id, t.revision, f)
    },
    cancel,
    dispose() {
      cancel()
      for (const [t, f] of Object.entries(on)) el.removeEventListener(t, f)
    },
  }
}
