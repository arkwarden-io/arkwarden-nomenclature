// SPDX-License-Identifier: Apache-2.0
//
// Evaluates a name against a rule set entry. No I/O and no dependencies, so the
// same functions run in the Action, the Cloud and a browser.

import type { Condition, ResourceEntry } from "./types.ts";

export type ViolationCode = "too_short" | "too_long" | "characters" | "reserved";

export interface Violation {
  code: ViolationCode;
  message: string;
}

/**
 * Checks a literal name against the vendor's validity rules.
 *
 * Returns null when the entry has no rules to check against (the vendor publishes
 * none, or the Terraform name is not the vendor's resource name): "unknown" must
 * not read as "valid". An empty array means every published rule holds.
 */
export function checkName(entry: ResourceEntry, name: string): Violation[] | null {
  const rules = entry.rules;
  if (!rules) return null;
  const out: Violation[] = [];
  const length = [...name].length;
  if (rules.min_length !== null && length < rules.min_length) {
    out.push({
      code: "too_short",
      message: `"${name}" has ${length} characters; the minimum is ${rules.min_length}.`,
    });
  }
  if (rules.max_length !== null && length > rules.max_length) {
    out.push({
      code: "too_long",
      message: `"${name}" has ${length} characters; the maximum is ${rules.max_length}.`,
    });
  }
  if (rules.pattern !== null && !new RegExp(rules.pattern).test(name)) {
    out.push({
      code: "characters",
      message: `"${name}" breaks the character rule: ${rules.allowed_characters}`,
    });
  }
  const fold = rules.affixes_case_insensitive
    ? (s: string): string => s.toLowerCase()
    : (s: string): string => s;
  const folded = fold(name);
  for (const prefix of rules.forbidden_prefixes ?? []) {
    if (folded.startsWith(fold(prefix))) {
      out.push({
        code: "reserved",
        message: `"${name}" starts with "${prefix}", a prefix the vendor reserves.`,
      });
    }
  }
  for (const suffix of rules.forbidden_suffixes ?? []) {
    if (folded.endsWith(fold(suffix))) {
      out.push({
        code: "reserved",
        message: `"${name}" ends with "${suffix}", a suffix the vendor reserves.`,
      });
    }
  }
  return out;
}

/** Every value a dotted path reaches, descending into nested blocks (arrays). */
function valuesAt(args: unknown, path: string[]): unknown[] {
  if (Array.isArray(args)) return args.flatMap((item) => valuesAt(item, path));
  if (path.length === 0) return args === undefined || args === null ? [] : [args];
  if (typeof args !== "object" || args === null) return [];
  const [head, ...rest] = path;
  return valuesAt((args as Record<string, unknown>)[head!], rest);
}

export function conditionHolds(condition: Condition, args: Record<string, unknown>): boolean {
  const values = valuesAt(args, condition.path.split("."));
  if ("present" in condition) return values.some((v) => v !== "");
  return values.some((v) => v === condition.equals);
}

/**
 * The vendor's abbreviation for a resource with these Terraform arguments, or null
 * when the vendor publishes none. Variants are tried in order before the default.
 */
export function abbreviationFor(
  entry: ResourceEntry,
  args: Record<string, unknown> = {},
): string | null {
  for (const variant of entry.abbreviation_variants ?? []) {
    if (conditionHolds(variant.when, args)) return variant.abbreviation;
  }
  return entry.abbreviation;
}
