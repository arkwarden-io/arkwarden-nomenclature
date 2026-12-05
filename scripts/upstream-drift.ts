// SPDX-License-Identifier: Apache-2.0
//
// Lists the pinned inputs of every rule set that have a newer upstream version:
// a newer commit touching the pinned file, or a newer provider release. It also
// checks that the docs pages a rule set quotes (sources.json `pages`) still say
// what it quotes. Exits 1 when anything moved, so a scheduled run fails as the
// reminder to bump data/<cloud>/sources.json. Uses only Node built-ins.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

interface Input {
  repository: string;
  commit: string;
  path: string;
  /** Files under `path` the rule set reads; each is checked instead of `path`. */
  paths?: string[];
  /** Pinned to the provider release: the provider check covers it. */
  follows_provider?: true;
}

interface Sources {
  provider: { source: string; version: string };
  inputs: Record<string, Input>;
  pages?: Record<string, { url: string }>;
}

const root = new URL("..", import.meta.url).pathname;
const token = process.env.GITHUB_TOKEN;

async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { "user-agent": "arkwarden-nomenclature", ...headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function latestCommit(input: Input, path: string): Promise<string> {
  const url = `https://api.github.com/repos/${input.repository}/commits?path=${encodeURIComponent(path)}&per_page=1`;
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const [latest] = await getJson<{ sha: string }[]>(url, headers);
  if (!latest) throw new Error(`${input.repository}: no commit touches ${path}`);
  return latest.sha;
}

/** True when the pinned commit is the latest one, or newer than it (not an ancestor). */
async function isCurrent(input: Input, latest: string): Promise<boolean> {
  if (latest === input.commit) return true;
  const url = `https://api.github.com/repos/${input.repository}/compare/${input.commit}...${latest}`;
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const { status } = await getJson<{ status: string }>(url, headers);
  // "ahead": latest has commits the pin lacks. "identical"/"behind": the pin is current.
  return status !== "ahead" && status !== "diverged";
}

const words = (text: string): string =>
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

/** What a rule set quotes from a page: curated rules and the abbreviation table's conventions. */
function quotesFor(cloud: string, page: string): string[] {
  const dir = join(root, "data", cloud);
  const out: string[] = [];
  const curationPath = join(dir, "curation.json");
  if (existsSync(curationPath)) {
    const curation = JSON.parse(readFileSync(curationPath, "utf8")) as {
      resources: Record<string, { rules?: { page?: string; quote: string } }>;
    };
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

async function missingQuotes(url: string, quotes: string[]): Promise<string[]> {
  // Docs sites pick a translation from the client; the quotes are English.
  const english = new URL(url);
  english.hash = "";
  english.searchParams.set("hl", "en");
  const res = await fetch(english, {
    headers: { "user-agent": "arkwarden-nomenclature", "accept-language": "en" },
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const page = words(await res.text());
  return quotes.filter((q) => !page.includes(words(q)));
}

async function latestProvider(source: string): Promise<string> {
  const { version } = await getJson<{ version: string }>(
    `https://registry.terraform.io/v1/providers/${source}`,
  );
  return version;
}

const stale: string[] = [];
for (const cloud of readdirSync(join(root, "data"))) {
  const sources = JSON.parse(
    readFileSync(join(root, "data", cloud, "sources.json"), "utf8"),
  ) as Sources;
  const provider = await latestProvider(sources.provider.source);
  if (provider !== sources.provider.version) {
    stale.push(`${cloud}: ${sources.provider.source} ${sources.provider.version} → ${provider}`);
  }
  for (const [name, input] of Object.entries(sources.inputs)) {
    if (input.follows_provider) continue;
    for (const path of input.paths ?? [input.path]) {
      const latest = await latestCommit(input, path);
      if (!(await isCurrent(input, latest))) {
        stale.push(
          `${cloud}: ${name} (${input.repository}/${path}) ${input.commit.slice(0, 12)} → ${latest.slice(0, 12)}`,
        );
      }
    }
  }
  for (const [key, page] of Object.entries(sources.pages ?? {})) {
    const missing = await missingQuotes(page.url, quotesFor(cloud, key));
    for (const q of missing)
      stale.push(`${cloud}: page ${key} no longer says "${q}" (${page.url})`);
  }
}

if (stale.length > 0) {
  console.log(
    `Newer upstream inputs (bump data/<cloud>/sources.json, regenerate, review):\n  ${stale.join("\n  ")}`,
  );
  process.exit(1);
}
console.log("Every pinned input is current.");
