// SPDX-License-Identifier: Apache-2.0
//
// Reads the two AWS inputs: tflint-ruleset-aws's mapping files, which say which
// AWS API model shape each Terraform argument is, and the AWS API models
// themselves (Smithy JSON), whose `length` and `pattern` traits are AWS's rules.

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
 * `\u` escapes, inline flags, lookarounds, back-references or POSIX classes.
 */
export function unportable(pattern: string): string | null {
  if (/\\p\{|\\P\{/.test(pattern)) return "a Unicode class";
  if (/\\u[0-9a-fA-F]{4}|\\x\{/.test(pattern)) return "a Unicode escape";
  if (/\(\?[=!<]/.test(pattern)) return "a lookaround";
  if (/\(\?[a-zA-Z]/.test(pattern)) return "an inline flag";
  if (/\\[1-9]/.test(pattern)) return "a back-reference";
  if (/\[:/.test(pattern)) return "a POSIX class";
  if (!pattern.startsWith("^") || topLevelAlternation(pattern))
    return "no anchor at the start of every alternative, which makes a failing match slow and the rule unclear";
  if (nestedRepetition(pattern))
    return "a repetition inside a repetition, which can backtrack without limit";
  try {
    new RegExp(pattern);
  } catch {
    return "a syntax error";
  }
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
 * unambiguous.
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
  return false;
}

/** AWS's length and pattern for a string shape, with what was dropped and why. */
export interface ShapeRules {
  min: number | null;
  max: number | null;
  pattern: string | null;
  /** Why the model's pattern was not kept, when it was not. */
  dropped: string | null;
}

export function shapeRules(shape: Shape): ShapeRules | null {
  const length = shape.traits?.["smithy.api#length"] as { min?: number; max?: number } | undefined;
  const raw = shape.traits?.["smithy.api#pattern"] as string | undefined;
  if (!length && raw === undefined) return null;
  const why = raw === undefined ? null : unportable(raw);
  return {
    // A minimum of 0 states no minimum a name can break.
    min: length?.min ? length.min : null,
    max: length?.max ?? null,
    pattern: raw !== undefined && why === null ? raw : null,
    dropped: why,
  };
}

/** Documentation as plain words: AWS writes it as HTML. */
export const docText = (html: string): string =>
  html
    // Inline tags sit inside sentences (`hyphens (<code>-</code>)`); others separate them.
    .replace(/<\/?(?:code|i|b|em|strong|a|span|sup|sub|var)\b[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * A structure member by its Smithy ID (`com.amazonaws.sqs#CreateQueueRequest$QueueName`),
 * looked up in every model read, with its documentation and its service's SDK ID.
 */
export function findMember(
  models: Record<string, Model>,
  id: string,
): { documentation: string; service: string | null } | null {
  const [shapeId, member] = id.split("$");
  if (!shapeId || !member) return null;
  for (const model of Object.values(models)) {
    const shape = model.shapes[shapeId] as
      | (Shape & { members?: Record<string, { traits?: Record<string, unknown> }> })
      | undefined;
    const m = shape?.members?.[member];
    if (!m) continue;
    const documentation = m.traits?.["smithy.api#documentation"];
    return {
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
