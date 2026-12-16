import { describe, expect, it, vi } from "vitest";
import { replaceResources } from "./scene";

describe("replaceResources", () => {
  it("libera una vez los recursos exclusivos de cada archivo", () => {
    const dispose = vi.fn();
    let group: Array<{ dispose(): void }> = [];
    for (let i = 0; i < 10; i++) group = replaceResources(group, [{ dispose }]);
    expect(dispose).toHaveBeenCalledTimes(9);
    group = replaceResources(group, []);
    expect(dispose).toHaveBeenCalledTimes(10);
    expect(group).toHaveLength(0);
  });
});
