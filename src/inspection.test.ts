import { describe, it, expect, vi } from "vitest"
import { frameAt, stepFrame, bindInspection, THUMB, type Gesture } from "./inspection"

describe("frameAt y stepFrame", () => {
  it("ajusta una trama por fracción y un milisegundo por flecha", () => {
    expect([-.1,0,.5,1,1.1].map(x=>frameAt(x,50400))).toEqual([0,0,25200,50400,50400])
    expect(frameAt(.5,48001)).toBe(24001)
    expect(stepFrame(595200,1440000,"ArrowRight",false)).toBe(595248)
    expect(stepFrame(595200,1440000,"ArrowDown",true)).toBe(590400)
    expect(stepFrame(20,50400,"ArrowLeft",false)).toBe(0)
    expect(stepFrame(0,50400,"End",false)).toBe(50400)
    expect(stepFrame(50400,50400,"Home",false)).toBe(0)
    expect(stepFrame(100,50400,"r",false)).toBeNull()
  })
})

// Doble de <input type="range">: pista útil de 100 px entre los centros del tirador en ambos extremos.
function setup() {
  const el = Object.assign(new EventTarget(), {
    value: "0",
    getBoundingClientRect: () => ({ left: 0, width: 100 + THUMB }),
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    focus: vi.fn(),
  })
  let g: Gesture | null = { id: 7, revision: 3, frames: 1000 }
  const select = vi.fn()
  const b = bindInspection(el as unknown as HTMLInputElement, () => g, select)
  const fire = (type: string, props: object = {}) => {
    const e = Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, isPrimary: true, button: 0, ...props })
    el.dispatchEvent(e)
    return e
  }
  const at = (px: number) => ({ clientX: THUMB / 2 + px })
  return { el, b, select, fire, at, set: (n: Gesture | null) => (g = n) }
}

describe("bindInspection", () => {
  it("consolida movimientos y aplica solo el último por cuadro", () => {
    const { b, select, fire, at, el } = setup()
    fire("pointerdown", at(10))
    expect(el.setPointerCapture).toHaveBeenCalledWith(1)
    fire("pointermove", at(20)); fire("pointermove", at(30)); fire("pointermove", at(40))
    b.flush()
    expect(select).toHaveBeenCalledTimes(1)
    expect(select).toHaveBeenCalledWith(7, 3, 400)
    b.flush()
    expect(select).toHaveBeenCalledTimes(1)
    fire("pointermove", at(-50)); b.flush()
    fire("pointermove", at(500)); b.flush()
    expect(select.mock.calls.slice(1).map(c => c[2])).toEqual([0, 1000])
  })

  it("descarta el gesto si cambia solo revision o solo id antes del cuadro", () => {
    const { b, select, fire, at, set } = setup()
    fire("pointerdown", at(10)); b.flush()
    expect(select).toHaveBeenCalledTimes(1)
    fire("pointermove", at(60))
    set({ id: 7, revision: 4, frames: 1000 }); b.flush()
    expect(select).toHaveBeenCalledTimes(1)
    fire("pointermove", at(70)); b.flush() // el gesto ya quedó invalidado
    expect(select).toHaveBeenCalledTimes(1)

    fire("pointerdown", at(10)); fire("pointermove", at(60))
    set({ id: 8, revision: 4, frames: 1000 }); b.flush()
    expect(select).toHaveBeenCalledTimes(1)
    set(null); fire("pointerdown", at(10)); b.flush()
    expect(select).toHaveBeenCalledTimes(1)
  })

  it("conserva el punto final si se suelta antes del primer cuadro", () => {
    const { b, select, fire, at, el } = setup()
    fire("pointerdown", at(10)); fire("pointermove", at(25)); fire("pointerup", at(25))
    fire("lostpointercapture") // liberación normal tras soltar
    expect(el.releasePointerCapture).toHaveBeenCalledWith(1)
    b.flush()
    expect(select).toHaveBeenCalledExactlyOnceWith(7, 3, 250)
    fire("pointermove", at(90)); b.flush()
    expect(select).toHaveBeenCalledTimes(1)
  })

  it("en pérdida involuntaria o cancelación descarta solo lo pendiente", () => {
    const { b, select, fire, at } = setup()
    fire("pointerdown", at(10)); b.flush()
    fire("pointermove", at(80)); fire("lostpointercapture"); b.flush()
    expect(select).toHaveBeenCalledExactlyOnceWith(7, 3, 100)
    fire("pointerdown", at(20)); b.flush()
    fire("pointermove", at(80)); fire("pointercancel"); b.flush()
    fire("pointermove", at(90)); b.flush()
    expect(select.mock.calls.map(c => c[2])).toEqual([100, 200])
  })

  it("ignora botones secundarios y punteros no primarios", () => {
    const { b, select, fire, at } = setup()
    fire("pointerdown", { ...at(10), button: 2 }); b.flush()
    fire("pointerdown", { ...at(10), isPrimary: false }); b.flush()
    expect(select).not.toHaveBeenCalled()
  })

  it("teclado: aplica un paso, evita el nativo y respeta modificadores", () => {
    const { select, fire, el } = setup()
    el.value = "500"
    const e = fire("keydown", { key: "ArrowRight", shiftKey: false })
    expect(e.defaultPrevented).toBe(true)
    expect(select).toHaveBeenCalledWith(7, 3, 548)
    expect(fire("keydown", { key: "PageUp" }).defaultPrevented).toBe(true)
    expect(fire("keydown", { key: "ArrowLeft", ctrlKey: true }).defaultPrevented).toBe(false)
    expect(fire("keydown", { key: "Tab" }).defaultPrevented).toBe(false)
    expect(select).toHaveBeenCalledTimes(1)
  })

  it("blur y dispose liberan la captura y quitan escuchas", () => {
    const { b, select, fire, at, el } = setup()
    fire("pointerdown", at(10)); fire("pointermove", at(50)); fire("blur"); b.flush()
    expect(select).not.toHaveBeenCalled()
    expect(el.releasePointerCapture).toHaveBeenCalled()
    b.dispose()
    fire("pointerdown", at(10)); b.flush()
    expect(select).not.toHaveBeenCalled()
  })
})
