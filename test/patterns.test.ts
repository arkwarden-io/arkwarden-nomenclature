// SPDX-License-Identifier: Apache-2.0
//
// Every committed pattern, in all three rule sets. Refactor runs them on names
// from pull requests, and Import reads the same JSON from Go, whose regexp
// package is RE2.

import { describe, expect, it } from "vitest";
import { adjacentRepetition, dialectProblem, nestedRepetition } from "../scripts/aws/parse.ts";
import { aws } from "../src/aws.ts";
import { azure } from "../src/azure.ts";
import { checkName, UNBOUNDED_LENGTH } from "../src/check.ts";
import { google } from "../src/google.ts";
import type { RuleSet } from "../src/types.ts";

const ruleSets: [string, RuleSet][] = [
  ["azure", azure],
  ["google", google],
  ["aws", aws],
];

/**
 * Syntax JavaScript (without the Unicode flag) and RE2 read differently, or RE2 lacks:
 * lookarounds, back-references, Unicode classes and escapes, inline flags, POSIX classes,
 * and `\s`, `\S` and `.` outside the whole `[\s\S]` class.
 */
const portable = (pattern: string): boolean => dialectProblem(pattern) === null;

/**
 * Characters no class takes (and `.` does not take a newline), each placed after the run
 * a pattern backtracks through: one of them fails every pattern at the very end.
 */
const SUFFIXES = ["!", "/", "\n", "\u0000", "\u2028"];

/** Names built to make a backtracking engine try every split: long runs, then a character that fails. */
const hostile = (n: number): string[] =>
  ["a", "a-", "a.", "a_", "A1", "a ", "a/", "-", "ab", "0"].flatMap((unit) =>
    SUFFIXES.map((suffix) => `a${unit.repeat(n / unit.length)}${suffix}`),
  );

describe("every rule set's rules", () => {
  it.each(ruleSets)("state a maximum below the 32-bit limit or none (%s)", (_, ruleSet) => {
    for (const [type, entry] of Object.entries(ruleSet.resources)) {
      const max = entry.rules?.max_length;
      if (max !== null && max !== undefined) expect(max, type).toBeLessThan(UNBOUNDED_LENGTH);
    }
  });

  it.each(ruleSets)("answer unknown, not valid, when nothing can be checked (%s)", (_, ruleSet) => {
    for (const [type, entry] of Object.entries(ruleSet.resources)) {
      const r = entry.rules;
      if (!r) continue;
      const checkable =
        r.min_length !== null ||
        r.max_length !== null ||
        r.pattern !== null ||
        (r.forbidden_prefixes?.length ?? 0) > 0 ||
        (r.forbidden_suffixes?.length ?? 0) > 0;
      if (!checkable) expect(checkName(entry, "any-name-1"), type).toBeNull();
    }
  });
});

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

  it.each(ruleSets)("never repeat two overlapping parts side by side (%s)", (_, ruleSet) => {
    for (const [type, entry] of Object.entries(ruleSet.resources)) {
      const pattern = entry.rules?.pattern;
      if (pattern) expect(adjacentRepetition(pattern), `${type}: ${pattern}`).toBe(false);
    }
  });

  // The AWS generator refuses nested repetition; Google's and Azure's vendor patterns may have it
  // where the bounds keep it linear, and the timing test below is what holds them to account.
  it("never repeat inside a repetition (aws)", () => {
    for (const [type, entry] of Object.entries(aws.resources)) {
      const pattern = entry.rules?.pattern;
      if (pattern) expect(nestedRepetition(pattern), `${type}: ${pattern}`).toBe(false);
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
