// SPDX-License-Identifier: Apache-2.0
//
// Reads Google's naming rules out of the descriptions in its API discovery
// documents: the text Google publishes as the API reference for each field.
// Google writes the rules as sentences, not a table, so this parser recognises
// the sentence forms Google repeats across its APIs and nothing else. A sentence
// it does not recognise adds no rule: the entry keeps Google's wording in
// `allowed_characters` and no pattern, because a guessed pattern could reject a
// name Google accepts.

import type { NameRules, Scope } from "../../src/types.ts";
import { dialectProblem, unreviewedNesting } from "../aws/parse.ts";

/** Collapses whitespace, unwraps Markdown links and splits words Google's generator runs together. */
export function plain(text: string): string {
  return (
    text
      // Only links to a URL: `[a-z]([-a-z0-9]*[a-z0-9])?` must survive.
      .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)\s]*\)/g, "$1")
      .replace(/\bwithRFC/g, "with RFC")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** Sentences of a description. A full stop inside a code span does not end one. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let current = "";
  let inCode = false;
  const t = plain(text);
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    current += ch;
    if (ch === "`") inCode = !inCode;
    else if (
      !inCode &&
      (ch === "." || ch === ";") &&
      t[i + 1] === " " &&
      /[A-Z*`"]/.test(t.charAt(i + 2))
    ) {
      out.push(current.trim());
      current = "";
    }
  }
  if (current.trim() !== "") out.push(current.trim());
  return out;
}

const RULE_WORDS =
  /charact|letter|digit|numbers?\b|numeric|hyphen|dash|underscore|period|regular expression|regexp|\bregex\b|RFC ?-?103[45]|alphanumeric|lower ?-?case|upper ?-?case/i;

/** The sentences that state a naming rule. */
export function ruleSentences(text: string): string[] {
  return sentences(text).filter(
    (s) =>
      RULE_WORDS.test(s) &&
      // Field-level boilerplate about other things.
      !/label|request ID|requestId|UUID|display name|description/i.test(s),
  );
}

/** Google's own reading of RFC 1035, as its Compute Engine reference states it. */
export const RFC1035_PATTERN = "^[a-z]([-a-z0-9]*[a-z0-9])?$";

interface Length {
  min: number | null;
  max: number | null;
  text: string;
}

const N = String.raw`(\d{1,4})`;
const LENGTH_FORMS: [RegExp, (m: RegExpMatchArray) => [number | null, number | null]][] = [
  [
    new RegExp(String.raw`\b${N} ?(?:-|–|to) ?${N} (?:\w+ ){0,5}?characters`, "i"),
    (m) => [+m[1]!, +m[2]!],
  ],
  [
    new RegExp(String.raw`between ${N} and ${N} (?:\w+ ){0,3}?characters`, "i"),
    (m) => [+m[1]!, +m[2]!],
  ],
  [new RegExp(`(?:fewer|less) than ${N} characters`, "i"), (m) => [null, +m[1]! - 1]],
  [
    new RegExp(
      `(?:up to|at most|no (?:longer|more) than|cannot exceed|limited to|a maximum of|maximum length of|maximum length is|max length is|length limit of) ${N} characters`,
      "i",
    ),
    (m) => [null, +m[1]!],
  ],
  [
    new RegExp(String.raw`(?:maximum length|maximum) (?:of |is )?${N}(?! bytes)\b`, "i"),
    (m) => [null, +m[1]!],
  ],
  [new RegExp(`(?:a|the) ${N}[- ]character maximum`, "i"), (m) => [null, +m[1]!]],
];

/** Every length the sentences state, or null when they state none or disagree. */
export function parseLength(rules: string[]): Length | null | "conflict" {
  const found: Length[] = [];
  for (const s of rules) {
    for (const [re, read] of LENGTH_FORMS) {
      const m = s.match(re);
      if (!m) continue;
      const [min, max] = read(m);
      found.push({ min, max, text: s });
      break;
    }
  }
  if (found.length === 0) return null;
  const distinct = new Set(found.map((f) => `${f.min}-${f.max}`));
  if (distinct.size > 1) {
    // "1-63 characters long … must be 1-63 characters long" states one length twice;
    // a sentence with only a maximum next to a full range is the same rule if it agrees.
    const full = found.filter((f) => f.min !== null);
    const maxes = new Set(found.map((f) => f.max));
    if (full.length > 0 && maxes.size === 1) return full[0]!;
    return "conflict";
  }
  return found[0]!;
}

/** A character class built from Google's words, or null when a word is not understood. */
function charsetFrom(list: string): { cls: string; lower: boolean } | null {
  let rest = ` ${list.toLowerCase()} `;
  const parts = new Set<string>();
  let lower = false;
  const take = (re: RegExp, add: string[]): void => {
    if (re.test(rest)) {
      for (const a of add) parts.add(a);
      rest = rest.replace(new RegExp(re.source, "gi"), " ");
    }
  };
  if (/lower ?-?case (?:letters|alphanumeric)/.test(rest)) lower = true;
  take(/lower ?-?case alphanumeric(?: characters)?/, ["a-z", "0-9"]);
  take(/lower ?-?case(?: ascii)? letters(?: \(a-z\))?/, ["a-z"]);
  take(/upper ?-?case letters(?: \(a-z\))?/, ["A-Z"]);
  take(/alphanumeric(?: characters)?/, ["a-z", "A-Z", "0-9"]);
  take(/\bletters(?: \(a-z, a-z\))?/, ["a-z", "A-Z"]);
  take(/(?:numbers|digits|numeric characters)(?: \(0-9\))?/, ["0-9"]);
  take(/(?:hyphens?|dashes?)(?: \(`?-`?\))?|`-`/, ["-"]);
  take(/underscores?(?: \(`?_`?\))?|`_`/, ["_"]);
  take(/(?:periods?|dots?)(?: \(`?\.`?\))?|`\.`/, ["."]);
  // What may remain is punctuation and joining words; anything else is a character
  // this parser does not know (tildes, spaces, Unicode letters), so give up.
  if (rest.replace(/\b(?:and|or|the|only|characters?|,|\.)\b|[,.()]/g, " ").trim() !== "")
    return null;
  if (parts.size === 0) return null;
  // `-` last, so the class reads as a literal hyphen.
  const order = ["a-z", "A-Z", "0-9", "_", ".", "-"];
  return { cls: order.filter((p) => parts.has(p)).join(""), lower };
}

/**
 * A pattern from "contain only …" sentences with the first and last character rules Google
 * adds. `cls` is a character class Google gave as a regular expression, used in place of
 * the "contain only" words.
 */
function patternFromWords(rules: string[], cls?: string): string | null {
  const text = rules.join(" ");
  let set: { cls: string; lower: boolean } | null = cls ? { cls, lower: false } : null;
  if (!set) {
    const only = text.match(
      /(?:must (?:only )?contain only|must only contain|can only contain|contain only|containing only|consist(?:s)? of|can include only|may only contain|restricted to)\s+((?:[a-z0-9() ,`._-]|\bor\b|\band\b)+?)(?=,? with the first|\.|;|, and (?:must|should|cannot|can not)|, and a \d|, the first|$)/i,
    );
    if (!only) return null;
    set = charsetFrom(only[1]!);
  }
  if (!set) return null;
  const letter = set.cls.includes("A-Z") && !set.lower ? "a-zA-Z" : "a-z";
  const firstLetter =
    /(?:first character (?:must be )?an? (?:lower ?-?case )?letter(?! or)|(?:start|begin)s? with an? (?:lower ?-?case )?letter(?! or)|(?:should|must) not start with a number|first character cannot be a number)/i.test(
      text,
    );
  const edgesNotHyphen =
    /first and last characters? (?:cannot|must not|can ?not|may not) be an? (?:hyphen|dash)/i.test(
      text,
    );
  const lastAlnum =
    edgesNotHyphen ||
    /(?:last (?:character )?(?:must be )?an? (?:lower ?-?case )?letter or (?:a )?(?:number|digit)|(?:cannot|must not|can ?not|may not) end with an? (?:hyphen|dash)|(?:start|begin) and end with an? (?:alphanumeric|letter or (?:a )?number)|(?:must|should) end with an? (?:lower ?-?case )?(?:letter or (?:a )?(?:number|digit)|(?:number|digit) or (?:a )?letter|alphanumeric))/i.test(
      text,
    );
  const firstAlnum =
    edgesNotHyphen ||
    /(?:(?:start|begin) and end with an? (?:alphanumeric|letter or (?:a )?number)|(?:start|begin)s? with an? alphanumeric|first character (?:has to be|must be|is) (?:an? )?alphanumeric)/i.test(
      text,
    );
  // A first-character rule in a form not read above (a letter "or underscore") would be
  // dropped, leaving a pattern that accepts names Google rejects: keep Google's words.
  if (!firstLetter && !firstAlnum && /first character|(?:start|begin)s? with/i.test(text))
    return null;
  const first = firstLetter
    ? text.match(/(?:should|must) not start with a number|first character cannot be a number/i)
      ? `[${
          /first character cannot be a number or (?:a )?(?:hyphen|dash)/i.test(text)
            ? set.cls.replace("0-9", "").replace(/-$/, "")
            : set.cls.replace("0-9", "")
        }]`
      : `[${letter}]`
    : firstAlnum
      ? `[${letter}0-9]`
      : `[${set.cls}]`;
  if (lastAlnum) return `^${first}([${set.cls}]*[${letter}0-9])?$`;
  return `^${first}[${set.cls}]*$`;
}

/** Names every Google naming rule accepts in some form: one has to match an explicit pattern. */
const ORDINARY_NAMES = [
  "a",
  "ab",
  "abcd",
  "abcdef",
  "my-name-1",
  "my_name_1",
  "myname1",
  "MyName1",
];

/** An explicit regular expression Google gives for the name, anchored. */
function explicitPattern(text: string): string | null {
  const re =
    /(?:regular expression|regexp|regex|pattern|match(?:es)?|valid characters are)(?: of)?:?\s*`([^`]+)`/gi;
  for (const m of text.matchAll(re)) {
    let p = m[1]!.trim();
    if (!p.includes("[") || p.includes("/") || p.includes("{project")) continue;
    // The checker runs patterns without the Unicode flag and Go runs them as RE2:
    // whatever the two read differently (Unicode classes, lookarounds, back-references,
    // `\s`, `\S`, `.`) is left to the words.
    if (dialectProblem(p) !== null) continue;
    p = p.replace(/^\^/, "").replace(/\$$/, "");
    // "valid characters are `[a-z0-9_]`" names a class, not a whole name.
    if (/^\[[^\]]+\]$/.test(p)) p = `${p}+`;
    const anchored = `^(?:${p})$`;
    // It runs on names from pull requests: one that can backtrack without limit is left out.
    if (unreviewedNesting(anchored)) continue;
    let re: RegExp;
    try {
      re = new RegExp(anchored);
    } catch {
      continue;
    }
    // A pattern no ordinary name matches is a typo in Google's text (one reads
    // "^a-z{0,30}[a-z\d]$", a class without its brackets); it would reject every name.
    if (!ORDINARY_NAMES.some((n) => re.test(n))) continue;
    return anchored;
  }
  return null;
}

/** "^X{m,n}$" with a single class: the length the pattern itself states. */
function patternLength(pattern: string): [number, number] | null {
  const m = pattern.match(/^\^\(\?:\[[^\]]+\]\{(\d+),(\d+)\}\)\$$/);
  return m ? [+m[1]!, +m[2]!] : null;
}

/** Whether a name in the sentence form "start with a lowercase letter followed by up to N …". */
function followedByUpTo(text: string): { pattern: string; max: number } | null {
  const m = text.match(
    /must (?:start|begin) with a lower ?-?case letter followed by up to (\d+) (lower ?-?case letters, numbers,? (?:or|and) hyphens|lower ?-?case letters, numbers, hyphens,? (?:or|and) underscores),? and (?:cannot|must not|can ?not) end with a hyphen/i,
  );
  if (!m) return null;
  const n = +m[1]!;
  const cls = /underscore/i.test(m[2]!) ? "a-z0-9_-" : "a-z0-9-";
  return { pattern: `^[a-z]([${cls}]{0,${n - 1}}[a-z0-9])?$`, max: n + 1 };
}

const SCOPES: [RegExp, Scope][] = [
  [/globally unique|unique globally|unique across (?:all of )?Google Cloud/i, "global"],
  [
    /unique (?:within|per|in) (?:the |a |this |its )?project,? and (?:the )?(?:location|region|zone)|unique per-project per-location/i,
    "region",
  ],
  [/unique (?:within|per|in) (?:the |a |this |its )?project\b/i, "project"],
  [/unique (?:within|per|in) (?:the |a |this |its )?(?:location|region)/i, "region"],
  [/unique (?:within|per|in) (?:the |a |this |its )?(?:parent|\w+)/i, "parent"],
];

function parseScope(text: string): { scope: Scope; scope_text: string } {
  for (const s of sentences(text)) {
    for (const [re, scope] of SCOPES) if (re.test(s)) return { scope, scope_text: s };
  }
  return { scope: "other", scope_text: "" };
}

export interface ParsedRules {
  rules: NameRules | null;
  /** Google states a length twice and the two disagree. */
  lengthConflict: boolean;
}

/**
 * The naming rules in a field description, or null rules when it states none.
 * Length comes from Google's numbers; the pattern only from an explicit regular
 * expression, from RFC 1035 (as Google defines it), or from a recognised sentence.
 */
export function parseRuleText(text: string): ParsedRules {
  const rules = ruleSentences(text);
  if (rules.length === 0) return { rules: null, lengthConflict: false };
  const joined = rules.join(" ");
  const length = parseLength(rules);
  const lengthConflict = length === "conflict";
  let min = length && length !== "conflict" ? length.min : null;
  let max = length && length !== "conflict" ? length.max : null;
  let lengthText = length && length !== "conflict" ? length.text : "";

  let pattern = explicitPattern(joined);
  // "valid characters are `[a-z0-9-]`" gives only the characters: a first or last
  // character rule Google adds in words still applies.
  const cls = pattern?.match(/^\^\(\?:\[([^\]]+)\]\+\)\$$/)?.[1];
  if (cls) {
    const words = patternFromWords(rules, cls);
    if (words && words !== `^[${cls}][${cls}]*$`) pattern = words;
  }
  const upTo = pattern ? null : followedByUpTo(joined);
  if (upTo) {
    pattern = upTo.pattern;
    if (max === null && !lengthConflict) {
      min = 1;
      max = upTo.max;
      lengthText = rules.find((s) => /followed by up to/i.test(s))!;
    }
  }
  if (!pattern && /RFC ?-?1035/i.test(joined)) {
    pattern = RFC1035_PATTERN;
    if (max === null && !lengthConflict) {
      min = 1;
      max = 63;
      lengthText = rules.find((s) => /RFC ?-?1035/i.test(s))!;
    }
  }
  pattern ??= patternFromWords(rules);
  if (pattern && max === null && !lengthConflict) {
    const own = patternLength(pattern);
    if (own) [min, max] = own;
  }
  // "0-61 characters": a minimum of nothing is no minimum.
  if (min === 0) min = null;
  if (min !== null && max !== null && min > max) {
    min = null;
    max = null;
  }
  return {
    rules: {
      min_length: min,
      max_length: max,
      length_text: lengthText,
      pattern,
      allowed_characters: joined,
      ...parseScope(text),
    },
    lengthConflict,
  };
}

export interface MetaEntry {
  service: string;
  version: string;
  kind: string;
}

/** The API a provider resource calls, from its `*_meta.yaml`; null when the file names none. */
export function parseMeta(yaml: string): { resource: string; meta: MetaEntry | null } {
  const field = (key: string): string | undefined =>
    yaml.match(new RegExp(`^${key}:\\s*'?([^'\\n]+?)'?\\s*$`, "m"))?.[1];
  const resource = field("resource");
  if (!resource) throw new Error(`a provider meta file names no resource:\n${yaml.slice(0, 200)}`);
  const service = field("api_service_name");
  const version = field("api_version");
  const kind = field("api_resource_type_kind");
  return {
    resource,
    meta: service && version && kind ? { service, version, kind } : null,
  };
}
