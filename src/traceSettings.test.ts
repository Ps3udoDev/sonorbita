import { describe, expect, it, vi } from "vitest";
import { createTraceSettings } from "./traceSettings";

describe("createTraceSettings", () => {
  it("emite solo el ajuste y restaura 0,5 ms / 100 ms", () => {
    const sink = vi.fn();
    const t = createTraceSettings(sink);
    t.setDelay(12); t.setLength(1200); t.reset();
    expect(sink.mock.calls).toEqual([[12, 4800], [12, 1200], [24, 4800]]);
  });
});
