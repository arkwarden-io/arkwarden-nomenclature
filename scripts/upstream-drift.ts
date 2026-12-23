// SPDX-License-Identifier: Apache-2.0
//
// Lists the pinned inputs of every rule set that have a newer upstream version:
// a newer commit touching the pinned file, or a newer provider release. It also
// checks that the docs pages a rule set quotes (sources.json `pages`) still say
// what it quotes. Exits 1 when an input commit or a quoted page moved, so a
// scheduled run fails as the reminder to bump data/<cloud>/sources.json. A newer
// provider release is only reported: the pinned providers and the hashes in each
// data/<cloud>/.terraform.lock.hcl are moved by hand, after the release is vetted.
// Uses only Node built-ins.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type GetJson,
  type Input,
  isCurrent,
  missingFrom,
  quotesFor,
  type Sources,
  unlistedPages,
} from "./drift.ts";

const root = new URL("..", import.meta.url).pathname;
const token = process.env.GITHUB_TOKEN;

async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { "user-agent": "arkwarden-nomenclature", ...headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

const githubJson: GetJson = <T>(url: string): Promise<T> => {
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return getJson<T>(url, headers);
};

async function latestCommit(input: Input, path: string): Promise<string> {
  const url = `https://api.github.com/repos/${input.repository}/commits?path=${encodeURIComponent(path)}&per_page=1`;
  const [latest] = await githubJson<{ sha: string }[]>(url);
  if (!latest) throw new Error(`${input.repository}: no commit touches ${path}`);
  return latest.sha;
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
  for (const [name, input] of Object.entries(sources.inputs)) {
    if (input.follows_provider) continue;
    if (input.copy) {
      console.log(`${cloud}: ${name} is a committed copy; compare it with its page by hand.`);
      continue;
    }
    for (const path of input.paths ?? [input.path]) {
      const latest = await latestCommit(input, path);
      if (!(await isCurrent(input, latest, githubJson))) {
        stale.push(
          `${cloud}: ${name} (${input.repository}/${path}) ${input.commit.slice(0, 12)} → ${latest.slice(0, 12)}`,
        );
      }
    }
  }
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
if (stale.length > 0) {
  console.log(
    `Newer upstream inputs (bump data/<cloud>/sources.json, regenerate, review):\n  ${stale.join("\n  ")}`,
  );
  process.exit(1);
}
console.log("Every pinned input is current.");
