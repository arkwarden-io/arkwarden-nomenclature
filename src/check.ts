// SPDX-License-Identifier: Apache-2.0
//
// Evaluates a name against a rule set entry. No I/O and no dependencies, so the
// same functions run in the Action, the Cloud and a browser.

import type { Condition, NameRules, ResourceEntry } from "./types.ts";

export type ViolationCode = "too_short" | "too_long" | "characters" | "reserved";

export interface Violation {
  code: ViolationCode;
  /** Text for a person. It carries part of a name from a pull request, so treat it as untrusted. */
  message: string;
}

/** The most characters of a name a message repeats. */
export const MAX_SHOWN_NAME = 64;

/**
 * A name as a message shows it: cut to {@link MAX_SHOWN_NAME} characters with an ellipsis,
 * with control characters replaced by U+FFFD and backticks by apostrophes, so a hostile name
 * cannot flood a comment or break out of the Markdown around it.
 */
function shown(name: string): string {
  const chars = [...name];
  const cut = chars.length > MAX_SHOWN_NAME ? `${chars.slice(0, MAX_SHOWN_NAME).join("")}…` : name;
  return cut.replace(/[\p{Cc}\u2028\u2029]/gu, "\uFFFD").replaceAll("`", "'");
}

/**
 * The longest name a pattern is run on. A name is never this long, and a pattern
 * that backtracks takes time that grows with the length of the text, so the
 * checker does not hand it more.
 */
export const MAX_PATTERN_INPUT = 4096;

/**
 * A maximum length at or above this (a signed 32-bit integer's limit) is the API's type
 * bound, not a rule about names: it is read as no maximum.
 */
export const UNBOUNDED_LENGTH = 2 ** 31 - 1;

/** The largest length that is a rule, or null when the rules set none. */
const maxLength = (rules: NameRules): number | null =>
  rules.max_length !== null && rules.max_length < UNBOUNDED_LENGTH ? rules.max_length : null;

/** Whether the rules state anything a name can be checked against. */
const hasRule = (rules: NameRules): boolean =>
  rules.min_length !== null ||
  maxLength(rules) !== null ||
  rules.pattern !== null ||
  (rules.forbidden_prefixes?.length ?? 0) > 0 ||
  (rules.forbidden_suffixes?.length ?? 0) > 0;

/**
 * Checks a literal name against the vendor's validity rules.
 *
 * Returns null when the entry has no rules to check against: the vendor publishes
 * none, the Terraform name is not the vendor's resource name, or the rules only
 * describe the name in words (every machine-readable field null, as for most Azure
 * and Google entries that carry a scope or a description alone). "Unknown" must not
 * read as "valid". An empty array means every published rule holds.
 *
 * The length is checked first. A name over the maximum is rejected without running the
 * pattern, and a name over {@link MAX_PATTERN_INPUT} is never run through it: with no
 * violation found, the answer is then null, because the characters were not checked.
 */
export function checkName(entry: ResourceEntry, name: string): Violation[] | null {
  const rules = entry.rules;
  if (!rules || !hasRule(rules)) return null;
  const max = maxLength(rules);
  const out: Violation[] = [];
  const length = [...name].length;
  if (rules.min_length !== null && length < rules.min_length) {
    out.push({
      code: "too_short",
      message: `"${shown(name)}" has ${length} characters; the minimum is ${rules.min_length}.`,
    });
  }
  if (max !== null && length > max) {
    out.push({
      code: "too_long",
      message: `"${shown(name)}" has ${length} characters; the maximum is ${max}.`,
    });
  }
  // A name over the maximum is rejected already; the pattern is not run on it.
  const tooLong = out.some((v) => v.code === "too_long");
  const unchecked = rules.pattern !== null && !tooLong && length > MAX_PATTERN_INPUT;
  if (rules.pattern !== null && !tooLong && !unchecked && !new RegExp(rules.pattern).test(name)) {
    out.push({
      code: "characters",
      message: `"${shown(name)}" breaks the character rule: ${rules.allowed_characters || rules.note || rules.pattern}`,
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
        message: `"${shown(name)}" starts with "${prefix}", a prefix the vendor reserves.`,
      });
    }
  }
  for (const suffix of rules.forbidden_suffixes ?? []) {
    if (folded.endsWith(fold(suffix))) {
      out.push({
        code: "reserved",
        message: `"${shown(name)}" ends with "${suffix}", a suffix the vendor reserves.`,
      });
    }
  }
  return unchecked && out.length === 0 ? null : out;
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
