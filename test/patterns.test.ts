// SPDX-License-Identifier: Apache-2.0
//
// Every committed pattern, in all three rule sets. Refactor runs them on names
// from pull requests, and Import reads the same JSON from Go, whose regexp
// package is RE2.

import { describe, expect, it } from "vitest";
import {
  adjacentRepetition,
  dialectProblem,
  nestedRepetition,
  unreviewedNesting,
} from "../scripts/aws/parse.ts";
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

/** One character of each class and each literal of a pattern. */
const unitsIn = (pattern: string): string[] => {
  const printable = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
  const units = new Set<string>();
  const literals = pattern.replace(/\[(?:\\.|[^\]\\])*\]/g, (cls) => {
    const re = new RegExp(cls);
    const hit = ["a", "0", "-", ...printable].find((c) => re.test(c));
    if (hit) units.add(hit);
    return " ";
  });
  for (const c of literals.replace(/\{[\d,]*\}|\\[a-zA-Z]|\(\?:|[\\^$()|?*+ ]/g, "")) units.add(c);
  return [...units];
};

/** Runs built from the pattern's own characters, so that every branch is reached. */
const pumps = (pattern: string, n: number): string[] => {
  const units = unitsIn(pattern);
  return ["", ...units].flatMap((head) =>
    units.flatMap((unit) => SUFFIXES.map((suffix) => `${head}${unit.repeat(n)}${suffix}`)),
  );
};

/** Short first, in small steps: exponential backtracking then fails the test instead of hanging it. */
const PUMP_LENGTHS = [12, 16, 20, 24, 28, 32];

/** The first name the pattern takes too long to refuse or accept, or null. */
const slowName = (pattern: string): string | null => {
  const re = new RegExp(pattern);
  const names = [...PUMP_LENGTHS.flatMap((n) => pumps(pattern, n)), ...hostile(20000)];
  for (const name of names) {
    const start = performance.now();
    re.test(name);
    if (performance.now() - start >= 250) return name;
  }
  return null;
};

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

  // Every generator refuses nested repetition, apart from the patterns a person has reviewed.
  it("never repeat inside a repetition (aws)", () => {
    for (const [type, entry] of Object.entries(aws.resources)) {
      const pattern = entry.rules?.pattern;
      if (pattern) expect(nestedRepetition(pattern), `${type}: ${pattern}`).toBe(false);
    }
  });

  it.each(ruleSets)("never repeat inside a repetition unless reviewed (%s)", (_, ruleSet) => {
    for (const [type, entry] of Object.entries(ruleSet.resources)) {
      const pattern = entry.rules?.pattern;
      if (pattern) expect(unreviewedNesting(pattern), `${type}: ${pattern}`).toBe(false);
    }
  });

  it.each(ruleSets)(
    "reject a hostile name quickly (%s)",
    (_, ruleSet) => {
      const patterns = new Set(
        Object.values(ruleSet.resources).flatMap((e) =>
          e.rules?.pattern ? [e.rules.pattern] : [],
        ),
      );
      for (const pattern of patterns) expect(slowName(pattern), pattern).toBeNull();
    },
    60_000,
  );

  it("times names that reach a branch not starting with `a`", () => {
    const bad = "^(?:[a-z]|z([z]+)+)$";
    expect(unreviewedNesting(bad)).toBe(true);
    expect(slowName(bad)).toMatch(/^z+/);
  });
});
