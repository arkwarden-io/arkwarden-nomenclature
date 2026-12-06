// SPDX-License-Identifier: Apache-2.0
//
// The coverage table in README.md, rendered from the committed rule sets so the
// counts cannot drift from data/<cloud>/REPORT.md. `pnpm generate:readme` rewrites
// it; test/readme.test.ts fails when the committed README differs.

import type { RuleSet } from "../src/types.ts";

export const START = "<!-- coverage:start -->";
export const END = "<!-- coverage:end -->";

const number = new Intl.NumberFormat("en-US");

/** The table between the markers, for the three rule sets. */
export function renderCoverage(azure: RuleSet, google: RuleSet, aws: RuleSet): string {
  const entries = (r: RuleSet) => Object.values(r.resources);
  const withRules = (r: RuleSet) => entries(r).filter((e) => e.rules !== null).length;
  const provider = (r: RuleSet): string => `\`${r.provider.source}\` ${r.provider.version}`;
  const total = (r: RuleSet): string => number.format(entries(r).length);
  const abbreviations = (r: RuleSet): number =>
    entries(r).filter((e) => e.abbreviation !== null || !!e.abbreviation_variants).length;
  const tagged = entries(aws).filter((e) => e.name_attribute === "tags.Name").length;
  return [
    "| Cloud | Provider | Status |",
    "| --- | --- | --- |",
    `| Azure | ${provider(azure)} | Available: ${total(azure)} resource types, ${withRules(azure)} with Microsoft's naming rules, ${abbreviations(azure)} with an abbreviation ([report](data/azure/REPORT.md)) |`,
    `| Google Cloud | ${provider(google)} | Available: ${total(google)} resource types, ${withRules(google)} with Google's naming rules, ${abbreviations(google)} with an abbreviation ([report](data/google/REPORT.md)) |`,
    `| AWS | ${provider(aws)} | Available: ${total(aws)} resource types, ${withRules(aws)} with AWS's naming rules, ${tagged} named by their \`Name\` tag; AWS publishes no abbreviations ([report](data/aws/REPORT.md)) |`,
  ].join("\n");
}

/** The README with the text between the markers replaced by `table`. */
export function withCoverage(readme: string, table: string): string {
  const start = readme.indexOf(START);
  const end = readme.indexOf(END);
  if (start < 0 || end < start) throw new Error(`README.md needs ${START} and ${END}`);
  return `${readme.slice(0, start + START.length)}\n${table}\n${readme.slice(end)}`;
}
