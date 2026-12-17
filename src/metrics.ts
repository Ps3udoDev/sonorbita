const ok = (xs: number[], n: number | null, pos: boolean) =>
  (n === null ? xs.length > 0 : xs.length === n) && xs.every((x) => Number.isFinite(x) && (!pos || x > 0))

/** Resume cargas (5), intervalos de órbita activa y desfases (30) según §5.B. Lanza RangeError si faltan datos. */
export function summarize(loadMs: number[], intervalsMs: number[], offsetsMs: number[]) {
  if (!ok(loadMs, 5, true) || !ok(intervalsMs, null, true) || !ok(offsetsMs, 30, false))
    throw new RangeError('Datos incompletos: se requieren 5 cargas, intervalos positivos y 30 desfases')
  const load = [...loadMs].sort((a, b) => a - b)
  const abs = offsetsMs.map(Math.abs).sort((a, b) => a - b)
  return {
    medianMs: load[2],
    smooth: intervalsMs.filter((i) => i <= 33.4).length / intervalsMs.length,
    p95Ms: abs[28], // 29.º de 30
  }
}

/** Registra intervalos solo entre start() y stop(); el reposo y las pasadas anteriores no cuentan. */
export function createIntervals() {
  let iv: number[] | null = null
  let last: number | null = null
  return {
    start() {
      iv = []
      last = null // el primer cuadro tras start() solo fija la referencia
    },
    frame(ms: number) {
      if (iv && last !== null) iv.push(ms - last)
      last = ms
    },
    stop(): number[] {
      const out = iv ?? []
      iv = null
      return out
    },
    /** Copia de lo registrado hasta ahora (sin cerrar la pasada). */
    peek: (): number[] => (iv ? [...iv] : []),
  }
}

/** Panel local (solo VITE_METRICS=1): intervalos por pasada y contadores; plegable, en una fila reservada de main; no escribe ni envía nada. */
export function createPanel(host: HTMLElement) {
  const box = document.createElement("details")
  box.id = "metricas"
  box.innerHTML = `<summary>Mediciones</summary><div class="metricas-botones"><button type="button" data-m="start">Iniciar pasada</button><button type="button" data-m="stop">Terminar pasada</button></div><pre></pre>`
  host.append(box)
  const pre = box.querySelector("pre") as HTMLPreElement
  const rec = createIntervals()
  let recording = false
  let pass: number[] = []
  let shown = 0
  box.querySelector("[data-m=start]")!.addEventListener("click", () => ((recording = true), rec.start()))
  box.querySelector("[data-m=stop]")!.addEventListener("click", () => ((pass = rec.stop()), (recording = false)))
  return {
    frame: (now: number) => rec.frame(now),
    show(extra: Record<string, string | number>) {
      const now = performance.now()
      if (now - shown < 250) return // como mucho 4 actualizaciones por segundo
      shown = now
      if (!box.open) return
      const iv = recording ? rec.peek() : pass
      const ok = iv.filter((i) => i <= 33.4).length
      const s = [...iv].sort((a, b) => a - b)
      const rows: Record<string, string | number> = {
        pasada: recording ? "grabando" : iv.length ? "terminada" : "sin datos",
        intervalos: iv.length,
        "≤ 33,4 ms": iv.length ? `${((100 * ok) / iv.length).toFixed(1)} %` : "–",
        "p95 intervalo": s.length ? `${s[Math.floor(s.length * 0.95)].toFixed(1)} ms` : "–",
        ...extra,
      }
      pre.textContent = Object.entries(rows).map(([k, v]) => `${k}: ${v}`).join("\n")
    },
  }
}
