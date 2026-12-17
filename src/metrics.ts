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

export type Sample = {
  id: number; run: number; frame: number
  clock: "device" | "estimated" | "manual"
  asked: number | null; received: number | null; drawn: number
}

/** Anillo en memoria de una pasada: solo registra entre start() y stop(); al desbordar conserva lo último y lo señala. */
export function createTrace(capacity = 16384) {
  const buf: Sample[] = new Array(capacity)
  let n = 0
  let on = false
  let over = false
  return {
    start() { n = 0; over = false; on = true },
    append(s: Sample) {
      if (!on) return
      if (n >= capacity) over = true
      buf[n++ % capacity] = s
    },
    stop(): readonly Sample[] {
      if (!on) return []
      on = false
      const len = Math.min(n, capacity)
      return Array.from({ length: len }, (_, i) => buf[(n - len + i) % capacity])
    },
    /** La pasada perdió filas: no sirve como evidencia. */
    overflowed: () => over,
  }
}

/** pass si p+U ≤ 50, fail si p−U > 50, pending en el resto o con datos inválidos. */
export function syncVerdict(p95: number, uncertainty: number): "pass" | "fail" | "pending" {
  if (!Number.isFinite(p95) || !Number.isFinite(uncertainty) || uncertainty < 0) return "pending"
  if (p95 + uncertainty <= 50) return "pass"
  return p95 - uncertainty > 50 ? "fail" : "pending"
}

/** Panel local (solo VITE_METRICS=1): intervalos por pasada y contadores; plegable, en una fila reservada de main; no escribe ni envía nada. */
export function createPanel(host: HTMLElement) {
  const box = document.createElement("details")
  box.id = "metricas"
  box.innerHTML = `<summary>Mediciones</summary><div class="metricas-botones"><button type="button" data-m="start">Iniciar pasada</button><button type="button" data-m="stop">Terminar pasada</button></div><pre></pre>`
  host.append(box)
  const pre = box.querySelector("pre") as HTMLPreElement
  const rec = createIntervals()
  const trace = createTrace()
  const tsv = document.createElement("details")
  tsv.innerHTML = `<summary>Filas</summary><textarea readonly rows="6" aria-label="Filas de la pasada"></textarea>`
  box.append(tsv)
  const area = tsv.querySelector("textarea") as HTMLTextAreaElement
  let trows: readonly Sample[] = []
  let incomplete = false
  let recording = false
  let pass: number[] = []
  let shown = 0
  box.querySelector("[data-m=start]")!.addEventListener("click", () => ((recording = true), rec.start(), trace.start(), (trows = []), (incomplete = false), (area.value = "")))
  box.querySelector("[data-m=stop]")!.addEventListener("click", () => {
    incomplete = trace.overflowed()
    trows = trace.stop()
    pass = rec.stop()
    recording = false
    // Se construye una sola vez al detener, no por cuadro.
    area.value = ["id\trun\ttrama\treloj\tpedido\trecibido\tdibujo", ...trows.map((r) => [r.id, r.run, r.frame, r.clock, r.asked ?? "", r.received ?? "", r.drawn].join("\t"))].join("\n")
  })
  return {
    frame: (now: number) => rec.frame(now),
    record: (s: Sample) => trace.append(s),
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
        filas: recording ? "grabando" : incomplete ? "incompleta (desbordó, descartar)" : trows.length,
        "dibujo − recibido p95": (() => {
          const d = trows.filter((r) => r.received !== null).map((r) => r.drawn - r.received!).sort((a, b) => a - b)
          return !recording && !incomplete && d.length ? `${d[Math.floor(d.length * 0.95)].toFixed(1)} ms` : "–"
        })(),
        ...extra,
      }
      pre.textContent = Object.entries(rows).map(([k, v]) => `${k}: ${v}`).join("\n")
    },
  }
}
