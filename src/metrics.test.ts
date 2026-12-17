import { describe, expect, it } from 'vitest'
import { createIntervals, createTrace, summarize, syncVerdict } from './metrics'

describe('summarize', () => {
  const offsets = [...Array(28).fill(0), -50, 90]
  const intervals = [...Array(19).fill(33.4), 42]

  it('aplica las tres reglas de rendimiento', () => {
    expect(summarize([2200, 1800, 1900, 2100, 2000], intervals, offsets))
      .toEqual({ medianMs: 2000, smooth: 0.95, p95Ms: 50 })
    expect(() => summarize([1, 2, 3, 4, 5], intervals, offsets.slice(1))).toThrow(RangeError)
  })

  it('rechaza datos incompletos o no válidos', () => {
    expect(() => summarize([1, 2, 3, 4], intervals, offsets)).toThrow(RangeError)
    expect(() => summarize([1, 2, 3, 4, 5], [], offsets)).toThrow(RangeError)
    expect(() => summarize([1, 2, 3, 4, 5], [33, 0], offsets)).toThrow(RangeError)
    expect(() => summarize([1, 2, 3, 4, 5], intervals, [...offsets.slice(1), NaN])).toThrow(RangeError)
  })

  it('ordena antes de elegir el 29.º', () => {
    const shuffled = [90, ...Array(28).fill(0), -50]
    expect(summarize([1, 2, 3, 4, 5], intervals, shuffled).p95Ms).toBe(50)
  })
})

describe("createIntervals", () => {
  it("deja fuera el reposo y separa pasadas", () => {
    const m = createIntervals()
    m.frame(0)
    m.start()
    for (const t of [100, 116, 150]) m.frame(t)
    expect(m.stop()).toEqual([16, 34])
    m.frame(900)
    m.start()
    m.frame(950)
    expect(m.stop()).toEqual([])
  })
})

describe('createTrace', () => {
  const row = (frame: number) => ({ id: 2, run: 3, frame, clock: 'device' as const, asked: 1, received: 2, drawn: frame + 3 })

  it('conserva la pasada hasta detener y reinicia sin historial', () => {
    const t = createTrace(2)
    t.append(row(0))
    t.start()
    ;[1, 2, 3].forEach((f) => t.append(row(f)))
    expect(t.overflowed()).toBe(true)
    expect(t.stop().map((s) => s.frame)).toEqual([2, 3])
    t.start()
    expect(t.overflowed()).toBe(false)
    expect(t.stop()).toEqual([])
    expect([syncVerdict(45, 5), syncVerdict(50, 5), syncVerdict(56, 5)]).toEqual(['pass', 'pending', 'fail'])
  })

  it('cabe una pasada de 30 s a 500 cuadros/s y no registra detenida', () => {
    const t = createTrace()
    t.append(row(0))
    t.start()
    for (let i = 0; i < 15000; i++) t.append(row(i))
    expect(t.overflowed()).toBe(false)
    expect(t.stop()).toHaveLength(15000)
    t.append(row(1))
    expect(t.stop()).toEqual([])
  })

  it('syncVerdict da pending con entrada inválida', () => {
    expect([syncVerdict(NaN, 1), syncVerdict(10, -1), syncVerdict(10, Infinity)]).toEqual(['pending', 'pending', 'pending'])
  })
})
