// SPDX-License-Identifier: Apache-2.0
//
// Reads the two AWS inputs: tflint-ruleset-aws's mapping files, which say which
// AWS API model shape each Terraform argument is, and the AWS API models
// themselves (Smithy JSON), whose `length` and `pattern` traits are AWS's rules.

import { UNBOUNDED_LENGTH } from "../../src/check.ts";

/** One `mapping "aws_x" { … }` block: argument → shape name in the imported model. */
export interface Mapping {
  /** The model file, relative to the api-models-aws repository root. */
  model: string;
  attributes: Record<string, string>;
}

/**
 * The mappings of one tflint-ruleset-aws file. Only arguments mapped to a plain
 * shape name are kept; `any`, `list(…)` and `map(…)` carry no shape to read.
 */
export function parseMappings(hcl: string, file: string): Record<string, Mapping> {
  const imported = /^import\s*=\s*"api-models-aws\/([^"]+)"/m.exec(hcl);
  if (!imported) throw new Error(`${file}: imports no api-models-aws model`);
  const out: Record<string, Mapping> = {};
  for (const block of hcl.matchAll(/^mapping\s+"([^"]+)"\s*\{([\s\S]*?)^\}/gm)) {
    const attributes: Record<string, string> = {};
    for (const line of block[2]!.matchAll(
      /^\s*([a-z0-9_]+)\s*=\s*([A-Za-z0-9_]+)\s*(?:\/\/.*)?$/gm,
    )) {
      if (line[2] !== "any") attributes[line[1]!] = line[2]!;
    }
    out[block[1]!] = { model: imported[1]!, attributes };
  }
  return out;
}

/** The part of a Smithy shape the rule set reads. */
export interface Shape {
  type?: string;
  traits?: Record<string, unknown>;
}

export interface Model {
  shapes: Record<string, Shape>;
}

/** The shape a mapping names: shape IDs are `namespace#Name`, mappings use the bare name. */
export function findShape(model: Model, name: string): { id: string; shape: Shape } | null {
  const hits = Object.entries(model.shapes).filter(([id]) => id.endsWith(`#${name}`));
  if (hits.length !== 1) return null;
  const [id, shape] = hits[0]!;
  return { id, shape };
}

/** The service's SDK ID (`Lambda`, `S3`), from the model's service shape. */
export function sdkId(model: Model): string | null {
  for (const shape of Object.values(model.shapes)) {
    if (shape.type !== "service") continue;
    const service = shape.traits?.["aws.api#service"] as { sdkId?: string } | undefined;
    if (service?.sdkId) return service.sdkId;
  }
  return null;
}

/**
 * Why a pattern cannot be used as written, or null when it can. The checker runs
 * patterns in JavaScript without the Unicode flag and Import runs them in Go
 * (RE2), so only the syntax both read the same way is kept: no Unicode classes,
 * `\u` escapes, inline flags, lookarounds, back-references or POSIX classes, and
 * no `\s`, `\S` or `.`, which the two read differently (see {@link explicitClasses}).
 */
export function unportable(pattern: string): string | null {
  const dialect = dialectProblem(pattern);
  if (dialect) return dialect;
  if (!pattern.startsWith("^") || topLevelAlternation(pattern))
    return "no anchor at the start of every alternative, which makes a failing match slow and the rule unclear";
  if (nestedRepetition(pattern))
    return "a repetition inside a repetition, which can backtrack without limit";
  try {
    new RegExp(pattern);
  } catch {
    return "a syntax error";
  }
  if (adjacentRepetition(pattern))
    return "two overlapping repetitions side by side, which take quadratic time to fail";
  return null;
}

/**
 * Why a pattern reads differently in JavaScript (without the Unicode flag) and in RE2, or
 * null when it reads the same: no Unicode classes, `\u` escapes, inline flags, lookarounds,
 * back-references or POSIX classes, and no `\s`, `\S` or `.` (the whole-class forms
 * `[\s\S]` and `[\S\s]`, which mean every character in both, are kept). Every cloud's
 * generator and the portability test use it.
 */
export function dialectProblem(pattern: string): string | null {
  if (/\\p\{|\\P\{/.test(pattern)) return "a Unicode class";
  if (/\\u[0-9a-fA-F]{4}|\\x\{/.test(pattern)) return "a Unicode escape";
  if (/\(\?[=!<]/.test(pattern)) return "a lookaround";
  if (/\(\?[a-zA-Z]/.test(pattern)) return "an inline flag";
  if (/\\[1-9]/.test(pattern)) return "a back-reference";
  if (/\[:/.test(pattern)) return "a POSIX class";
  if (
    explicitClasses(pattern) !== pattern ||
    /\[(?:[^\]\\]|\\[^S])*\\S/.test(pattern.replaceAll("[\\s\\S]", "").replaceAll("[\\S\\s]", ""))
  )
    return "`\\s`, `\\S` or `.`, which JavaScript and RE2 read differently";
  return null;
}

/** Whether `|` appears outside every group: `^a|b$` anchors each side once, not the whole name. */
export function topLevelAlternation(pattern: string): boolean {
  let depth = 0;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") i++;
    else if (c === "[") {
      let j = i + 1;
      if (pattern[j] === "^") j++;
      if (pattern[j] === "]") j++;
      while (j < pattern.length && pattern[j] !== "]") j += pattern[j] === "\\" ? 2 : 1;
      i = j;
    } else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "|" && depth === 0) return true;
  }
  return false;
}

/**
 * Whether a group that repeats more than once (`*`, `+`, `{n,}`, `{n,m}` with m > 1)
 * holds something that repeats too: `(?:-?[a-z0-9]+)*`. JavaScript backtracks
 * through every way of splitting the text between the two, which takes
 * exponential time on a name built to fail, so such a pattern is not run at all.
 * The check is conservative: it also refuses nested repetition that happens to be
 * unambiguous. A repeated group that can read one text two ways without an
 * inner repetition, `(?:a|aa)*`, counts too (see {@link ambiguousChoice}).
 */
export function nestedRepetition(pattern: string): boolean {
  // For each open group: whether its body so far repeats something.
  const stack: boolean[] = [];
  let repeatsInside = false;
  const repeatAt = (i: number): number => {
    const c = pattern[i];
    if (c === "*" || c === "+") return 1;
    if (c === "{") {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(i));
      if (m && (m[2] === undefined ? Number(m[1]) > 1 : m[3] === "" || Number(m[3]) > 1))
        return m[0].length;
    }
    return 0;
  };
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      i++;
      if (repeatAt(i + 1)) repeatsInside = true;
      continue;
    }
    if (c === "[") {
      // Skip the class: a ] right after [ or [^ is a literal.
      let j = i + 1;
      if (pattern[j] === "^") j++;
      if (pattern[j] === "]") j++;
      while (j < pattern.length && pattern[j] !== "]") j += pattern[j] === "\\" ? 2 : 1;
      i = j;
      if (repeatAt(i + 1)) repeatsInside = true;
      continue;
    }
    if (c === "(") {
      stack.push(repeatsInside);
      repeatsInside = false;
      continue;
    }
    if (c === ")") {
      const inner: boolean = repeatsInside;
      const outer: boolean = stack.pop() ?? false;
      const n = repeatAt(i + 1);
      if (n && inner) return true;
      repeatsInside = outer || inner || n > 0;
      continue;
    }
    if (repeatAt(i + 1) && c !== "?" && c !== "*" && c !== "+" && c !== "}") repeatsInside = true;
  }
  return ambiguousRepeat(pattern);
}

/**
 * Patterns with nested repetition that a person has read and found linear. Google's bucket name
 * rule: each repeated part starts with a dot, which the class after it does not take.
 */
const REVIEWED_NESTING = new Set([
  "^(?:[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]|[a-z0-9][a-z0-9_-]{0,62}(?:\\.[a-z0-9_-]{1,63})*\\.[a-z0-9_-]{0,62}[a-z0-9])$",
]);

/** {@link nestedRepetition}, for the Google and Azure rules, which may use a reviewed pattern. */
export function unreviewedNesting(pattern: string): boolean {
  return !REVIEWED_NESTING.has(pattern) && nestedRepetition(pattern);
}

/** One element of a pattern's sequence: a character, escape, class, `.` or group, with its quantifier. */
interface Atom {
  source: string;
  /** The smallest number of times it must match. */
  min: number;
  /** Whether it carries a quantifier at all. */
  quantified: boolean;
  /** Whether it can repeat without bound (`*`, `+`, `{n,}`). */
  unbounded: boolean;
  /** Every UTF-16 unit it can match (a group: all its parts' units together). */
  set: Set<number>;
  /** The alternatives of a group, each a sequence. */
  inner?: Atom[][] | undefined;
}

const unitSets = new Map<string, Set<number>>();

/** The UTF-16 units one class, escape or `.` matches, read by the engine itself. */
function unitsOf(source: string): Set<number> {
  const known = unitSets.get(source);
  if (known) return known;
  const re = new RegExp(`^(?:${source})$`);
  const set = new Set<number>();
  for (let c = 0; c < 0x10000; c++) if (re.test(String.fromCharCode(c))) set.add(c);
  unitSets.set(source, set);
  return set;
}

/** The index just past the class that opens at `i`. */
function classEnd(pattern: string, i: number): number {
  let j = i + 1;
  if (pattern[j] === "^") j++;
  if (pattern[j] === "]") j++;
  while (j < pattern.length && pattern[j] !== "]") j += pattern[j] === "\\" ? 2 : 1;
  return j + 1;
}

/** The index just past the group that opens at `i`. */
function groupEnd(pattern: string, i: number): number {
  let depth = 0;
  for (let j = i; j < pattern.length; j++) {
    const c = pattern[j];
    if (c === "\\") j++;
    else if (c === "[") j = classEnd(pattern, j) - 1;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return j + 1;
  }
  return pattern.length;
}

/** The alternatives of a group's body, split on the `|` outside nested groups and classes. */
function alternatives(body: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "\\") i++;
    else if (c === "[") i = classEnd(body, i) - 1;
    else if (c === "(") i = groupEnd(body, i) - 1;
    else if (c === "|") {
      out.push(body.slice(from, i));
      from = i + 1;
    }
  }
  out.push(body.slice(from));
  return out;
}

/** The sequence of atoms of a pattern body, without `^` and `$`. */
function atomsOf(body: string): Atom[] {
  const out: Atom[] = [];
  let i = 0;
  while (i < body.length) {
    const c = body[i]!;
    let end: number;
    let inner: Atom[][] | undefined;
    if (c === "^" || c === "$") {
      i++;
      continue;
    }
    if (c === "\\") end = /^\\x[0-9a-fA-F]{2}/.test(body.slice(i)) ? i + 4 : i + 2;
    else if (c === "[") end = classEnd(body, i);
    else if (c === "(") {
      end = groupEnd(body, i);
      const open = /^\((?:\?:)?/.exec(body.slice(i))![0];
      inner = alternatives(body.slice(i + open.length, end - 1)).map(atomsOf);
    } else end = i + 1;
    const source = body.slice(i, end);
    let min = 1;
    let unbounded = false;
    let quantified = false;
    const rest = body.slice(end);
    const q = /^(?:([*+?])|\{(\d+)(?:(,)(\d*))?\})[?+]?/.exec(rest);
    if (q) {
      quantified = true;
      end += q[0].length;
      if (q[1] === "*") [min, unbounded] = [0, true];
      else if (q[1] === "+") unbounded = true;
      else if (q[1] === "?") min = 0;
      else {
        min = Number(q[2]);
        unbounded = q[3] !== undefined && q[4] === "";
      }
    }
    const set = inner
      ? new Set(inner.flatMap((alt) => alt.flatMap((a) => [...a.set])))
      : unitsOf(source);
    out.push({ source: body.slice(i, end), min, quantified, unbounded, set, inner });
    i = end;
  }
  return out;
}

const overlap = (a: Set<number>, b: Set<number>): Set<number> =>
  new Set([...a].filter((u) => b.has(u)));

/**
 * Whether two unbounded repeats in one sequence can split a run of text between
 * them in many ways: `X*X*`, `X+Y*` with `Y` inside `X`, or `X*Y X*` with `Y` inside
 * `X` (`^.*\S.*$`). A failing match then tries every split, which takes quadratic
 * time or worse. Only what lies between the two matters: an optional part never
 * separates them, and a required part separates them unless it can match a unit
 * both repeats match.
 */
function ambiguousSequence(atoms: Atom[]): boolean {
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i]!;
    if (a.inner?.some(ambiguousSequence)) return true;
    if (!a.unbounded) continue;
    for (let j = i + 1; j < atoms.length; j++) {
      const b = atoms[j]!;
      if (b.unbounded) {
        const shared = overlap(a.set, b.set);
        if (
          shared.size > 0 &&
          atoms.slice(i + 1, j).every((m) => m.min === 0 || overlap(m.set, shared).size > 0)
        )
          return true;
      }
      // A required part that cannot match what `a` matches ends the search.
      if (b.min > 0 && overlap(b.set, a.set).size === 0) break;
    }
  }
  return false;
}

/** The units a sequence can start with, and whether it can match nothing. */
function firstUnits(atoms: Atom[]): { units: Set<number>; empty: boolean } {
  const units = new Set<number>();
  for (const a of atoms) {
    const inner = a.inner?.map(firstUnits);
    for (const u of inner ? inner.flatMap((f) => [...f.units]) : a.set) units.add(u);
    if (a.min > 0 && !inner?.some((f) => f.empty)) return { units, empty: false };
  }
  return { units, empty: true };
}

/**
 * Whether the body of a repeated group leaves a choice that the next character does
 * not settle: two alternatives that can start alike, or an optional part that can
 * start like what follows it (`follow` is what may come after the body).
 */
function ambiguousChoice(alts: Atom[][], follow: Set<number>): boolean {
  const taken = new Set<number>();
  for (const atoms of alts) {
    const first = firstUnits(atoms);
    if (alts.length > 1 && (first.empty || overlap(first.units, taken).size > 0)) return true;
    for (const u of first.units) taken.add(u);
    for (const [i, a] of atoms.entries()) {
      const rest = firstUnits(atoms.slice(i + 1));
      const next = rest.empty ? new Set([...rest.units, ...follow]) : rest.units;
      if (a.min === 0 && overlap(firstUnits([{ ...a, min: 1 }]).units, next).size > 0) return true;
      if (a.inner && ambiguousChoice(a.inner, next)) return true;
    }
  }
  return false;
}

/** Whether any group that repeats more than once has an ambiguous body. */
function ambiguousRepeat(pattern: string): boolean {
  const walk = (atoms: Atom[]): boolean =>
    atoms.some((a) => {
      if (!a.inner) return false;
      const repeats = a.quantified && !/(?<![*+?}])(\?|\{[01](,1)?\})\??$/.test(a.source);
      const start = firstUnits([{ ...a, min: 1 }]).units;
      return (repeats && ambiguousChoice(a.inner, start)) || a.inner.some(walk);
    });
  try {
    return alternatives(pattern).some((alt) => walk(atomsOf(alt)));
  } catch {
    // A syntax error, which the callers report.
    return false;
  }
}

/** Whether a pattern repeats two overlapping parts next to each other (see {@link ambiguousSequence}). */
export function adjacentRepetition(pattern: string): boolean {
  return alternatives(pattern).some((alt) => ambiguousSequence(atomsOf(alt)));
}

/** The class of every unit, which JavaScript and RE2 read alike. */
const ANYTHING = /^\[(?:\\s\\S|\\S\\s)\]$/;

/** Whitespace as RE2 reads `\s`; JavaScript's `\s` also takes U+000B, U+00A0, U+2028 and more. */
const SPACE = " \\t\\n\\r\\f";

/**
 * The pattern with `\s`, `\S` and `.` written as the explicit classes RE2 means by them
 * (`[ \t\n\r\f]`, `[^ \t\n\r\f]`, `[^\n]`). JavaScript and Go read those three differently
 * (U+000B, U+2028 and U+2029 above all), so the committed pattern says what Go does and
 * the checker agrees with it. `\S` inside a class cannot be spelled out and stays for
 * {@link unportable} to refuse.
 */
export function explicitClasses(pattern: string): string {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === "\\") {
      const next = pattern[i + 1];
      out += next === "s" ? `[${SPACE}]` : next === "S" ? `[^${SPACE}]` : `\\${next ?? ""}`;
      i++;
    } else if (c === "[") {
      const end = classEnd(pattern, i);
      const whole = pattern.slice(i, end);
      // `[\s\S]` is every unit in both engines: the usual way to say "anything, newlines too".
      out += ANYTHING.test(whole)
        ? whole
        : whole.replace(/\\\\|\\s/g, (m) => (m === "\\s" ? SPACE : m));
      i = end - 1;
    } else out += c === "." ? "[^\\n]" : c;
  }
  return out;
}

/** A unit as it is written in a class: the escapes RE2 and JavaScript share, else `\xNN`. */
const spelled = (u: number): string =>
  u === 0x20
    ? " "
    : u === 0x09
      ? "\\t"
      : u === 0x0a
        ? "\\n"
        : u === 0x0d
          ? "\\r"
          : u === 0x0c
            ? "\\f"
            : `\\x${u.toString(16).padStart(2, "0")}`;

/**
 * `^A*B A*$` with `B` inside `A` takes quadratic time to fail, and says the same as
 * `^[A without B]*B A*$`, which reads the text once. Rewrites that one shape (what
 * AWS writes for "has a character that is not a space") when the units left over are few
 * and below U+0100; any other pattern comes back as it was.
 */
export function disambiguate(pattern: string): string {
  // Only a pattern of plain classes and groups: a lookaround or flag is for `unportable` to refuse.
  const m = /^\^(.+)\$$/.exec(pattern);
  if (!m || /\(\?[^:]/.test(pattern)) return pattern;
  let atoms: Atom[];
  try {
    atoms = atomsOf(m[1]!);
  } catch {
    return pattern;
  }
  const [first, middle, last] = atoms;
  if (atoms.length !== 3 || !first || !middle || !last) return pattern;
  if (first.inner || middle.inner || middle.quantified || first.source !== last.source)
    return pattern;
  if (first.min !== 0 || !first.unbounded || !first.source.endsWith("*")) return pattern;
  if ([...middle.set].some((u) => !first.set.has(u))) return pattern;
  const body = first.source.slice(0, -1);
  // The space first, as people write whitespace.
  const rest = [...first.set]
    .filter((u) => !middle.set.has(u))
    .sort((a, b) => (a === 0x20 ? -1 : b === 0x20 ? 1 : a - b));
  if (rest.length === 0) return `^${body}+$`;
  if (rest.length > 16 || rest.some((u) => u > 0xff)) return pattern;
  return `^[${rest.map(spelled).join("")}]*${middle.source}${first.source}$`;
}

/** AWS's length and pattern for a string shape, with what was dropped and why. */
export interface ShapeRules {
  min: number | null;
  max: number | null;
  pattern: string | null;
  /** Why the model's pattern was not kept, when it was not. */
  dropped: string | null;
  /** True when `pattern` is the model's pattern written another way (see {@link explicitClasses}). */
  rewritten: boolean;
}

export function shapeRules(shape: Shape): ShapeRules | null {
  const length = shape.traits?.["smithy.api#length"] as { min?: number; max?: number } | undefined;
  const raw = shape.traits?.["smithy.api#pattern"] as string | undefined;
  if (!length && raw === undefined) return null;
  // Written as RE2 reads it, and with its one common ambiguity removed, before it is judged.
  const written = raw === undefined ? undefined : disambiguate(explicitClasses(raw));
  const why = written === undefined ? null : unportable(written);
  return {
    // A minimum of 0 states no minimum a name can break.
    min: length?.min ? length.min : null,
    // A bound of the API's integer type (Redshift's 2147483647) is no rule about names.
    max: length?.max !== undefined && length.max < UNBOUNDED_LENGTH ? length.max : null,
    pattern: written !== undefined && why === null ? written : null,
    dropped: why,
    rewritten: written !== undefined && why === null && written !== raw,
  };
}

/**
 * Markdown emphasis in documentation (`*word*`, `**word**`): a pair of asterisks that
 * wrap text, with space or punctuation outside them. A lone `*` is a character the
 * documentation quotes (`{}!$*`, `an asterisk (*)`) and stays.
 */
const EMPHASIS = /(^|[\s(])(\*{1,2})(?=\S)([^*]*?\S)\2(?=$|[\s).,;:])/g;

const BREAK = "\u0000";

/**
 * Documentation as plain words: AWS writes it as HTML. Inline tags sit inside sentences
 * (`hyphens (<code>-</code>)`); any other tag (`<p>`, `<li>`, `<br>`) separates them, and the
 * text before it gets a full stop unless it already ends in `. ! ? : ;`, so one list item
 * never runs into the next.
 */
export const docText = (html: string): string =>
  html
    .replace(/<\/?(?:code|i|b|em|strong|a|span|sup|sub|var)\b[^>]*>/g, "")
    .replace(/<[^>]+>/g, ` ${BREAK} `)
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/`/g, "")
    .replace(EMPHASIS, "$1$3")
    .replace(/\s+/g, " ")
    .split(BREAK)
    .map((fragment) => fragment.trim())
    .filter((fragment) => fragment !== "")
    .reduce((text, fragment) => (text === "" ? fragment : `${endSentence(text)} ${fragment}`), "");

const endSentence = (text: string): string => (/[.!?:;]$/.test(text) ? text : `${text}.`);

/**
 * A structure member by its Smithy ID (`com.amazonaws.sqs#CreateQueueRequest$QueueName`),
 * looked up in every model read, with its documentation and its service's SDK ID.
 */
export function findMember(
  models: Record<string, Model>,
  id: string,
): { path: string; documentation: string; service: string | null } | null {
  const [shapeId, member] = id.split("$");
  if (!shapeId || !member) return null;
  for (const [path, model] of Object.entries(models)) {
    const shape = model.shapes[shapeId] as
      | (Shape & { members?: Record<string, { traits?: Record<string, unknown> }> })
      | undefined;
    const m = shape?.members?.[member];
    if (!m) continue;
    const documentation = m.traits?.["smithy.api#documentation"];
    return {
      path,
      documentation: typeof documentation === "string" ? documentation : "",
      service: sdkId(model),
    };
  }
  return null;
}

/**
 * The string shape a structure member is sent as, with the length and pattern
 * the member itself states laid over the target's (Smithy lets a member
 * override its target's traits). Many create-call members carry no rule in
 * their documentation; their rule is a trait of this shape. Null when the
 * member, its target or the target's model is not among the models read, or
 * when the target is not a string.
 */
export function findMemberShape(
  models: Record<string, Model>,
  id: string,
): { id: string; shape: Shape } | null {
  const [shapeId, member] = id.split("$");
  if (!shapeId || !member) return null;
  for (const model of Object.values(models)) {
    const struct = model.shapes[shapeId] as
      | (Shape & {
          members?: Record<string, { target?: string; traits?: Record<string, unknown> }>;
        })
      | undefined;
    const m = struct?.members?.[member];
    if (!m) continue;
    const targetId = m.target;
    if (!targetId) return null;
    // A member targets a shape of its own model; model ids carry the namespace.
    const target = model.shapes[targetId];
    if (target?.type !== "string") return null;
    const traits: Record<string, unknown> = { ...target.traits };
    for (const key of ["smithy.api#length", "smithy.api#pattern"]) {
      if (m.traits?.[key] !== undefined) traits[key] = m.traits[key];
    }
    return { id: targetId, shape: { type: "string", traits } };
  }
  return null;
}
