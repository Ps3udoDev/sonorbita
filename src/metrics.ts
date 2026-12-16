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

/** Panel local (solo VITE_METRICS=1): intervalos entre cuadros y contadores; no escribe ni envía nada. */
export function createPanel() {
  const el = document.createElement('pre')
  el.id = 'metricas'
  el.style.cssText = 'position:fixed;right:8px;bottom:8px;margin:0;padding:8px;background:#15152dd9;color:#f6f7fc;font:12px/16px "IBM Plex Mono",Consolas,monospace;z-index:9;pointer-events:none'
  document.body.append(el)
  const iv: number[] = []
  let last = 0
  return {
    frame(now: number) {
      if (last) iv.push(now - last)
      last = now
      if (iv.length > 3600) iv.shift()
    },
    show(extra: Record<string, string | number>) {
      const ok = iv.filter((i) => i <= 33.4).length
      const s = [...iv].sort((a, b) => a - b)
      const rows: Record<string, string | number> = {
        'intervalos': iv.length,
        '≤ 33,4 ms': iv.length ? `${((100 * ok) / iv.length).toFixed(1)} %` : '–',
        'p95 intervalo': s.length ? `${s[Math.floor(s.length * 0.95)].toFixed(1)} ms` : '–',
        ...extra,
      }
      el.textContent = Object.entries(rows).map(([k, v]) => `${k}: ${v}`).join('\n')
    },
    reset: () => ((iv.length = 0), (last = 0)),
  }
}
