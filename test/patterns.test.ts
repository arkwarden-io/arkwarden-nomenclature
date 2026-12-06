// SPDX-License-Identifier: Apache-2.0
//
// Every committed pattern, in all three rule sets. Refactor runs them on names
// from pull requests, and Import reads the same JSON from Go, whose regexp
// package is RE2.

import { describe, expect, it } from "vitest";
import { aws } from "../src/aws.ts";
import { azure } from "../src/azure.ts";
import { google } from "../src/google.ts";
import type { RuleSet } from "../src/types.ts";

const ruleSets: [string, RuleSet][] = [
  ["azure", azure],
  ["google", google],
  ["aws", aws],
];

/** Syntax JavaScript (without the Unicode flag) and RE2 read differently, or RE2 lacks. */
const portable = (pattern: string): boolean =>
  !/\(\?[=!<]|\(\?[a-zA-Z]|\\[1-9]|\\p\{|\\u[0-9a-fA-F]{4}|\[:/.test(pattern);

/** Names built to make a backtracking engine try every split: long runs, then a character that fails. */
const hostile = (n: number): string[] =>
  ["a", "a-", "a.", "a_", "A1", "a ", "a/", "-"].map((unit) => `a${unit.repeat(n / unit.length)}!`);

describe("every rule set's patterns", () => {
  it.each(ruleSets)("compile, run in RE2 and order their lengths (%s)", (_, ruleSet) => {
    for (const [type, entry] of Object.entries(ruleSet.resources)) {
      const rules = entry.rules;
      if (!rules) continue;
      if (rules.pattern) {
        expect(() => new RegExp(rules.pattern!), type).not.toThrow();
        expect(portable(rules.pattern), `${type}: ${rules.pattern}`).toBe(true);
      }
      if (rules.min_length !== null && rules.max_length !== null) {
        expect(rules.min_length, type).toBeLessThanOrEqual(rules.max_length);
      }
    }
  });

  it.each(ruleSets)("reject a hostile name quickly (%s)", (_, ruleSet) => {
    const patterns = new Set(
      Object.values(ruleSet.resources).flatMap((e) => (e.rules?.pattern ? [e.rules.pattern] : [])),
    );
    for (const pattern of patterns) {
      const re = new RegExp(pattern);
      for (const name of hostile(20000)) {
        const start = performance.now();
        re.test(name);
        expect(performance.now() - start, pattern).toBeLessThan(250);
      }
    }
  });
});
