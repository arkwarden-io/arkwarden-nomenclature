// SPDX-License-Identifier: Apache-2.0
//
// Tells whether the vendors have changed a rule since the pinned inputs were taken. For
// each cloud with a newer input it regenerates the rule set from the latest commits and
// compares every resource type with the committed rules.json, then puts the files back.
// It also checks that the docs pages a rule set quotes (sources.json `pages`) still say
// what it quotes. Exits 1 when a rule would change, a generator refuses the newer inputs
// or a quoted page moved, so a scheduled run fails as the reminder to bump
// data/<cloud>/sources.json. Newer inputs that change no rule, and newer provider
// releases, are only reported: the pinned providers and the hashes in each
// data/<cloud>/.terraform.lock.hcl are moved by hand, after the release is vetted.
// Needs git and terraform on PATH, for the generators. Uses only Node built-ins.

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type Input,
  learnMarkdown,
  missingFrom,
  quotesFor,
  type Rules,
  ruleChanges,
  type Sources,
  tableRows,
  unlistedPages,
} from "./drift.ts";

const root = new URL("..", import.meta.url).pathname;
const token = process.env.GITHUB_TOKEN;

async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { "user-agent": "arkwarden-nomenclature", ...headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function latestCommit(input: Input): Promise<string> {
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const url = `https://api.github.com/repos/${input.repository}/commits?per_page=1`;
  const [latest] = await getJson<{ sha: string }[]>(url, headers);
  if (!latest) throw new Error(`${input.repository}: no commits`);
  return latest.sha;
}

/** What the rules would become with `sources` and newer `copies` (file name to text). */
function changesWith(cloud: string, sources: Sources, copies: Record<string, string>): string[] {
  const files = ["sources.json", "rules.json", "REPORT.md", ...Object.keys(copies)].map((f) =>
    join(root, "data", cloud, f),
  );
  const [sourcesPath, rulesPath] = files as [string, string, string];
  const committed = files.map((path) => readFileSync(path, "utf8"));
  const rules = (): Rules =>
    (JSON.parse(readFileSync(rulesPath, "utf8")) as { resources: Rules }).resources;
  const before = rules();
  try {
    writeFileSync(sourcesPath, `${JSON.stringify(sources, null, 2)}\n`);
    for (const [file, text] of Object.entries(copies))
      writeFileSync(join(root, "data", cloud, file), text);
    const run = spawnSync(process.execPath, [join(root, "scripts", `generate-${cloud}.ts`)], {
      encoding: "utf8",
    });
    if (run.status !== 0)
      // The message comes first; what follows is Node dumping the error object.
      return [
        `the generator failed with the newer inputs:\n${(run.stderr || String(run.error)).slice(0, 1500)}`,
      ];
    return ruleChanges(before, rules());
  } finally {
    for (const [i, path] of files.entries()) writeFileSync(path, committed[i] as string);
  }
}

/** The live page behind a committed copy, in Markdown. Fails if it has no table to compare. */
async function livePage(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "user-agent": "arkwarden-nomenclature", accept: "text/markdown" },
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const text = learnMarkdown(await res.text());
  if (tableRows(text).length === 0) throw new Error(`${url}: no Markdown table`);
  return text;
}

async function missingQuotes(url: string, quotes: string[]): Promise<string[]> {
  // Docs sites pick a translation from the client; the quotes are English.
  const english = new URL(url);
  english.hash = "";
  english.searchParams.set("hl", "en");
  const res = await fetch(english, {
    headers: { "user-agent": "arkwarden-nomenclature", "accept-language": "en" },
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return missingFrom(await res.text(), quotes);
}

async function latestProvider(source: string): Promise<string> {
  const { version } = await getJson<{ version: string }>(
    `https://registry.terraform.io/v1/providers/${source}`,
  );
  return version;
}

const stale: string[] = [];
const newer: string[] = [];
const providers: string[] = [];
for (const cloud of readdirSync(join(root, "data"))) {
  const sources = JSON.parse(
    readFileSync(join(root, "data", cloud, "sources.json"), "utf8"),
  ) as Sources;
  const provider = await latestProvider(sources.provider.source);
  if (provider !== sources.provider.version) {
    providers.push(
      `${cloud}: ${sources.provider.source} ${sources.provider.version} → ${provider}`,
    );
  }
  const moved: string[] = [];
  const copies: Record<string, string> = {};
  for (const [name, input] of Object.entries(sources.inputs)) {
    if (input.follows_provider) continue;
    if (input.copy) {
      const live = await livePage(input.page);
      const copy = readFileSync(join(root, "data", cloud, input.copy), "utf8");
      if (isDeepStrictEqual(tableRows(live), tableRows(copy))) continue;
      moved.push(`${cloud}: ${name} (${input.page}) differs from the committed ${input.copy}`);
      copies[input.copy] = live;
      continue;
    }
    const latest = await latestCommit(input);
    if (latest === input.commit) continue;
    moved.push(
      `${cloud}: ${name} (${input.repository}) ${input.commit.slice(0, 12)} → ${latest.slice(0, 12)}`,
    );
    input.commit = latest;
  }
  newer.push(...moved);
  if (moved.length > 0)
    stale.push(...changesWith(cloud, sources, copies).map((c) => `${cloud}: ${c}`));
  for (const page of unlistedPages(join(root, "data", cloud), sources))
    stale.push(`${cloud}: curation cites page "${page}", which sources.json does not list`);
  for (const [key, page] of Object.entries(sources.pages ?? {})) {
    const missing = await missingQuotes(page.url, quotesFor(join(root, "data", cloud), key));
    for (const q of missing)
      stale.push(`${cloud}: page ${key} no longer says "${q}" (${page.url})`);
  }
}

if (providers.length > 0) {
  console.log(
    `Newer provider releases (information only; bump the pin and the lock file once vetted):\n  ${providers.join("\n  ")}`,
  );
}
if (newer.length > 0) {
  console.log(`Newer upstream sources (information only):\n  ${newer.join("\n  ")}`);
}
if (stale.length > 0) {
  console.log(
    `Rules the vendors changed (bump data/<cloud>/sources.json, regenerate, review):\n  ${stale.join("\n  ")}`,
  );
  process.exit(1);
}
console.log("No rule changes upstream.");
