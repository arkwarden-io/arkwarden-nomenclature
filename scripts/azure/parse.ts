// SPDX-License-Identifier: Apache-2.0
//
// Parsers for Microsoft's two naming pages, read as the Markdown source they are
// published from (MicrosoftDocs on GitHub). They are the authority for every
// abbreviation, length, character rule and scope this package ships.

import type { Scope } from "../../src/types.ts";

/** One row of the Cloud Adoption Framework abbreviation table. */
export interface AbbreviationRow {
  /** The "Resource" column, e.g. "Storage account". Curation picks rows by it. */
  label: string;
  /** ARM type as Microsoft writes it, e.g. "Microsoft.Storage/storageAccounts". */
  armType: string;
  /** A qualifier such as `(kind: OpenAI)` or `(mode: System)`, if the row has one. */
  qualifier: { attribute: string; value: string } | null;
  abbreviation: string;
}

/** One row of the resource name rules page. */
export interface NameRuleRow {
  /** Full ARM type, e.g. "Microsoft.Storage/storageAccounts/blobServices/containers". */
  armType: string;
  scopeText: string;
  lengthText: string;
  charactersText: string;
}

const stripTicks = (s: string): string => s.replace(/`/g, "").trim();

/**
 * Splits a Markdown table row into trimmed cells, without the outer pipes. A pipe
 * escaped as `\|` or inside a code span belongs to the cell (the character rules
 * list `|` among the forbidden characters).
 */
export function cells(line: string): string[] {
  const body = line.trim().replace(/^>\s*/, "").trim();
  if (!body.startsWith("|")) return [];
  const out: string[] = [];
  let cell = "";
  let inCode = false;
  for (let i = 1; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === "\\" && body[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (ch === "`") {
      inCode = !inCode;
      cell += ch;
    } else if (ch === "|" && !inCode) {
      out.push(cell.trim());
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.trim() !== "") out.push(cell.trim());
  return out;
}

const isSeparator = (row: string[]): boolean => row.every((c) => /^:?-+:?$/.test(c));

const QUALIFIED = /^`([^`]+)`\s*\((\w+):\s*`([^`]+)`\)$/;
const PLAIN = /^`([^`]+)`$/;

export function parseAbbreviations(markdown: string): AbbreviationRow[] {
  const rows: AbbreviationRow[] = [];
  for (const line of markdown.split("\n")) {
    const c = cells(line);
    if (c.length === 0 || isSeparator(c)) continue;
    if (c.length !== 3) throw new Error(`abbreviation row without three cells: ${line.trim()}`);
    const [label, namespace, abbreviation] = c as [string, string, string];
    if (label === "Resource") continue;
    // `<*descriptive*>` and `<*DNS domain name*>`: Microsoft recommends a name, not
    // an abbreviation, for these types.
    if (/^\\?<\*[^*]+\*>$/.test(abbreviation)) continue;
    const qualified = QUALIFIED.exec(namespace);
    const plain = PLAIN.exec(namespace);
    const armType = qualified?.[1] ?? plain?.[1];
    if (!armType || !/^`[^`]+`$/.test(abbreviation)) {
      throw new Error(`unrecognised abbreviation row: ${line.trim()}`);
    }
    rows.push({
      label,
      armType: armType.trim(),
      qualifier: qualified ? { attribute: qualified[2]!, value: qualified[3]! } : null,
      abbreviation: stripTicks(abbreviation),
    });
  }
  if (rows.length === 0) throw new Error("no abbreviation rows found: has the page changed shape?");
  return rows;
}

export function parseNameRules(markdown: string): NameRuleRow[] {
  const rows: NameRuleRow[] = [];
  let namespace: string | null = null;
  for (const line of markdown.split("\n")) {
    const heading = /^##\s+(Microsoft\.\w+|[A-Za-z]+\.[\w.]+)\s*$/.exec(line);
    if (heading) {
      namespace = heading[1]!;
      continue;
    }
    if (!line.startsWith(">")) {
      if (cells(line).length > 0)
        throw new Error(`name rule table row outside a quoted table: ${line.trim()}`);
      continue;
    }
    const c = cells(line);
    if (c.length === 0 || isSeparator(c) || c[0] === "Entity") continue;
    if (c.length !== 4) throw new Error(`name rule row without four cells: ${line.trim()}`);
    if (!namespace) throw new Error(`name rule row before any namespace heading: ${line.trim()}`);
    const [entity, scopeText, lengthText, charactersText] = c as [string, string, string, string];
    const path = entity
      .split("/")
      .map((s) => stripTicks(s))
      .join("/");
    rows.push({ armType: `${namespace}/${path}`, scopeText, lengthText, charactersText });
  }
  if (rows.length === 0) throw new Error("no name rule rows found: has the page changed shape?");
  return rows;
}

const BREAK = "\u0000";

/**
 * Turns the page's inline Markdown into plain text a finding can quote. A line break in a
 * table cell (`<br>`, `<br><br>`) separates sentences: the fragment before it gets a full
 * stop unless it already ends in `. ! ? : ;`, so the text never runs one sentence into the next.
 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/<br\s*\/?>(\s*<br\s*\/?>)*/gi, BREAK)
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .split(BREAK)
    .map((fragment) => fragment.trim())
    .filter((fragment) => fragment !== "")
    .reduce((text, fragment) => (text === "" ? fragment : `${endSentence(text)} ${fragment}`), "");
}

// A line that ends in a comma runs on into the next one.
const endSentence = (text: string): string => (/[.!?:;,]$/.test(text) ? text : `${text}.`);

/** Reads "3-24" and "1-80" style lengths; anything richer is left to curation. */
export function parseLength(text: string): { min: number; max: number } | null {
  const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(plainText(text));
  if (!m) return null;
  const min = Number(m[1]);
  const max = Number(m[2]);
  return min <= max ? { min, max } : null;
}

/** All the numbers a length cell mentions, to anchor a curated override to the page. */
export function lengthNumbers(text: string): number[] {
  return [...plainText(text).matchAll(/\d+/g)].map((m) => Number(m[0]));
}

export function normaliseScope(text: string): Scope {
  const t = plainText(text).toLowerCase();
  if (t === "global") return "global";
  if (t === "tenant") return "tenant";
  if (t === "subscription") return "subscription";
  if (t === "resource group") return "resource_group";
  if (t === "region" || t === "azure region") return "region";
  if (t === "" || t.includes(" or ") || t.includes(",") || t.includes("&") || t.includes("see")) {
    return "other";
  }
  return "parent";
}

/**
 * Microsoft's "consecutive hyphens aren't allowed" is not in the AVM utility's regular
 * expressions. They all have one shape, `^(?:S|S[C]*E)$` (a first class, a middle class
 * with the hyphen, a last class), and this rewrites it to `^(?:S|S(?:N|-N)*)$`, where N is
 * the middle class without the hyphen. Every hyphen is then followed by a letter or digit,
 * so there are no consecutive hyphens and the name cannot end in one, which is what
 * Microsoft's page says of each of these types. No lookarounds, so RE2 reads it the same.
 * Null when the pattern has any other shape: the caller must not guess.
 */
export function withoutConsecutiveHyphens(pattern: string): string | null {
  const m = /^\^\(\?:(\[[^\]]+\])\|\1(\[[^\]]+\])\*(\[[^\]]+\])\)\$$/.exec(pattern);
  if (!m) return null;
  const [, first, middle] = m as unknown as [string, string, string];
  if (!middle.includes("\\-")) return null;
  const word = middle.replace("\\-", "");
  if (word === "[]") return null;
  return `^(?:${first}|${first}(?:${word}|-${word})*)$`;
}
