import { describe, expect, it } from 'vitest'
import { createIntervals, summarize } from './metrics'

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
