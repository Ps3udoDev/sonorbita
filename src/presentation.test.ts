import { describe, it, expect } from "vitest"
import { present, formatFrame, formatSpan } from "./presentation"
import type { State } from "./api"

const st = (o: Partial<State>): State => ({ id: 7, run: 1, frame: 0, estimated: false, phase: "stopped", underruns: 0, message: null, ...o })

describe("present", () => {
  it("distingue cero explícito, frontera y fin parcial", () => {
    const at = (frame: number) => present(7, 50400, null, { id: 7, frame }, true)!
    expect(present(7, 0, null, null, true)).toBeNull()
    expect(present(7, 50400, null, null, true)?.focus).toBeNull()
    expect(at(0)).toMatchObject({ kind: "inspection", focus: [0, 14400] })
    expect([47999, 48000, 48001, 50400].map(f => at(f).block)).toEqual([9, 10, 10, 10])
    expect(at(50400)).toMatchObject({ span: [48000, 50400], focus: [38400, 50400] })
    expect(formatFrame(50400)).toBe("00:01,050")
    expect(formatSpan(at(50400).focus!)).toBe("0,800–1,050 s")
    const p = present(7, 1440000, null, { id: 7, frame: 595200 }, true)!
    expect(p).toMatchObject({ block: 124, span: [595200, 600000], focus: [585600, 609600] })
    expect(formatFrame(p.frame)).toBe("00:12,400")
  })
  it("limita al final y descarta otros ids", () => {
    expect(present(7, 1440000, null, { id: 7, frame: 1440000 }, true)?.focus).toEqual([1425600, 1440000])
    expect(present(7, 50400, null, { id: 8, frame: 250 }, true)?.kind).toBe("ready")
    expect(present(7, 50400, st({ id: 8, phase: "playing", frame: 900 }), null, true)?.kind).toBe("ready")
  })
  it("reproducción vigente gana a la selección", () => {
    const p = present(7, 50400, st({ phase: "playing", frame: 9600 }), { id: 7, frame: 100 }, true)!
    expect(p).toMatchObject({ kind: "playing", frame: 9600, block: 2 })
    expect(p.focus).not.toBeNull()
  })
  it("estados detenido, fin y error; foco solo si procede", () => {
    expect(present(7, 50400, st({ phase: "stopped", frame: 0 }), null, true)).toMatchObject({ kind: "stopped", focus: null })
    expect(present(7, 50400, st({ phase: "stopped", frame: 100 }), null, true)?.focus).not.toBeNull()
    expect(present(7, 50400, st({ phase: "ended", frame: 99999 }), null, true)).toMatchObject({ kind: "ended", frame: 50400 })
    expect(present(7, 50400, st({ phase: "error", frame: 5 }), null, true)?.kind).toBe("error")
    expect(present(7, 50400, st({ phase: "stopped", frame: 100 }), { id: 7, frame: 0 }, true)).toMatchObject({ kind: "inspection", frame: 0 })
    expect(present(7, 50400, null, { id: 7, frame: 10 }, false)?.focus).toBeNull()
  })
})
