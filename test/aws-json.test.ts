// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import { stringifyData } from "../scripts/aws/json.ts";

describe("stringifyData", () => {
  it("keeps an array of strings on one line when it fits, as Biome does", () => {
    const text = stringifyData({
      rules: { forbidden_prefixes: ["xn--", "sthree-"], pattern: "a" },
    });
    expect(text).toBe(
      '{\n  "rules": {\n    "forbidden_prefixes": ["xn--", "sthree-"],\n    "pattern": "a"\n  }\n}',
    );
  });

  it("leaves an array that does not fit on one line, and arrays of objects", () => {
    const long = ["a".repeat(60), "b".repeat(60)];
    expect(stringifyData({ x: long })).toBe(JSON.stringify({ x: long }, null, 2));
    expect(stringifyData({ x: [{ a: 1 }] })).toBe(JSON.stringify({ x: [{ a: 1 }] }, null, 2));
  });

  it("round-trips strings with commas, quotes and escapes", () => {
    const value = { a: ['x, "y"', "z\\n,w", "-s3alias"] };
    expect(JSON.parse(stringifyData(value))).toEqual(value);
  });
});
