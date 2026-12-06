// SPDX-License-Identifier: Apache-2.0
//
// Rewrites the coverage table in README.md from the committed rules.json files.
//
//   pnpm generate:readme

import { readFileSync, writeFileSync } from "node:fs";
import type { RuleSet } from "../src/types.ts";
import { renderCoverage, withCoverage } from "./readme.ts";

const root = new URL("..", import.meta.url).pathname;
const rules = (cloud: string): RuleSet =>
  JSON.parse(readFileSync(`${root}data/${cloud}/rules.json`, "utf8")) as RuleSet;

const path = `${root}README.md`;
const readme = readFileSync(path, "utf8");
writeFileSync(
  path,
  withCoverage(readme, renderCoverage(rules("azure"), rules("google"), rules("aws"))),
);
console.log("wrote the coverage table in README.md");
