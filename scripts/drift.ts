// SPDX-License-Identifier: Apache-2.0
//
// The logic of the weekly upstream drift run (scripts/upstream-drift.ts), apart from
// the network and the process exit, so the tests can drive it. Uses only Node built-ins.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

export interface Input {
  repository: string;
  commit: string;
  path: string;
  /** Pinned to the provider release: the provider check covers it. */
  follows_provider?: true;
  /** Read from a committed copy, as its repository is no longer public; compared with `page`. */
  copy?: string;
  page: string;
}

export interface Sources {
  provider: { source: string; version: string };
  inputs: Record<string, Input>;
  pages?: Record<string, { url: string }>;
}

/** The `resources` of a rules.json: what the package publishes, without the source links. */
export type Rules = Record<string, unknown>;

/**
 * One line for each resource type whose entry differs, is new or is gone. A newer source
 * that leaves every entry as it was gives no lines, whatever else moved in its files.
 */
export function ruleChanges(before: Rules, after: Rules): string[] {
  const out: string[] = [];
  for (const type of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const [old, now] = [before[type], after[type]];
    if (isDeepStrictEqual(old, now)) continue;
    if (old === undefined) out.push(`${type}: new, ${JSON.stringify(now)}`);
    else if (now === undefined) out.push(`${type}: gone`);
    else out.push(`${type}: ${JSON.stringify(old)} → ${JSON.stringify(now)}`);
  }
  return out;
}

/** A page as Microsoft Learn serves it in Markdown, with the angle brackets its source has. */
export const learnMarkdown = (text: string): string =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">");

/** The table rows of a Markdown page, which are all a rule set reads from a committed copy. */
export const tableRows = (markdown: string): string[] =>
  markdown
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replaceAll("\\<", "<")
        .replace(/\s*\|\s*/g, "|"),
    )
    .filter((line) => line.startsWith("|") && !/^[|:-]+$/.test(line));

/** Page text as the drift run compares it: markup, code marks and runs of space gone. */
export const words = (text: string): string =>
  text
    // Inline tags sit inside words (`fldr-<var>environment</var>`); others separate them.
    .replace(/<\/?(?:var|code|span|a|b|i|em|strong|sup|sub)\b[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();

interface CurationFile {
  resources: Record<string, { rules?: { page?: string; quote: string } }>;
}

function readCuration(dir: string): CurationFile | null {
  const path = join(dir, "curation.json");
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as CurationFile) : null;
}

/** What a rule set quotes from a page: curated rules and the abbreviation table's conventions. */
export function quotesFor(dir: string, page: string): string[] {
  const out: string[] = [];
  const curation = readCuration(dir);
  if (curation) {
    for (const entry of Object.values(curation.resources)) {
      if (entry.rules?.page !== page) continue;
      // A quote may join sentences from separate list items; each must be on the page.
      out.push(...entry.rules.quote.split(/(?<=\.) (?=[A-Z])/));
    }
  }
  const abbreviationsPath = join(dir, "abbreviations.json");
  if (existsSync(abbreviationsPath)) {
    const table = JSON.parse(readFileSync(abbreviationsPath, "utf8")) as {
      page: string;
      rows: { convention: string }[];
    };
    if (table.page === page)
      out.push(...table.rows.map((r) => r.convention.replace(/\{[^}]*\}/g, "")));
  }
  return out;
}

/**
 * The pages a rule set's curation cites that its sources.json does not list. The drift run
 * only visits listed pages, so a quote from an unlisted one would never be checked.
 */
export function unlistedPages(dir: string, sources: Pick<Sources, "pages">): string[] {
  const cited = new Set<string>();
  for (const entry of Object.values(readCuration(dir)?.resources ?? {})) {
    if (entry.rules?.page !== undefined) cited.add(entry.rules.page);
  }
  return [...cited].filter((page) => !(page in (sources.pages ?? {}))).sort();
}

/** The quotes the page text no longer contains. */
export function missingFrom(pageText: string, quotes: string[]): string[] {
  const page = words(pageText);
  return quotes.filter((q) => !page.includes(words(q)));
}
