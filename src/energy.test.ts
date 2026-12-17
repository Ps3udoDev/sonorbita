import { describe, expect, it } from "vitest";
import { encodedLevel } from "./energy";
import { visibleLevel } from "./viewSettings";

describe("energy", () => {
  it("mezcla en lineal antes de codificar la textura", () => {
    expect(encodedLevel(0, true)).toEqual([21, 21, 45]);
    expect(encodedLevel(255, false)).toEqual([246, 247, 252]);
    expect(encodedLevel(255, true)).toEqual([106, 107, 114]);
    const values = [0, 1, 64, 65, 255];
    expect([-60, -45, 0].map((db) => values.filter((b) => visibleLevel(b, db) > 0).length))
      .toEqual([4, 2, 1]);
  });
});
