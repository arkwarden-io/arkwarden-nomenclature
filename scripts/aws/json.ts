// SPDX-License-Identifier: Apache-2.0
//
// Writes the rule set as Biome formats it: JSON.stringify puts every array item on
// its own line, while Biome keeps an array of strings on one line when it fits in
// the line width, and CI fails on a file Biome would change.

const LINE_WIDTH = 100;

/** `JSON.stringify(value, null, 2)` with each array of strings that fits on one line collapsed. */
export function stringifyData(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(
    /^( *)((?:"(?:[^"\\\n]|\\.)*": )?)\[\n((?: +"(?:[^"\\\n]|\\.)*",?\n)+) *\](,?)$/gm,
    (whole, indent: string, key: string, items: string, comma: string) => {
      const line = `${indent}${key}[${items
        .trim()
        .split(/,?\n\s*/)
        .join(", ")}]${comma}`;
      return line.length <= LINE_WIDTH ? line : whole;
    },
  );
}
