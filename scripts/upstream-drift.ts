// SPDX-License-Identifier: Apache-2.0
//
// Lists the pinned inputs of every rule set that have a newer upstream version:
// a newer commit touching the pinned file, or a newer provider release. Exits 1
// when there is one, so a scheduled run fails as the reminder to bump
// data/<cloud>/sources.json. Uses only Node built-ins.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

interface Input {
  repository: string;
  commit: string;
  path: string;
}

interface Sources {
  provider: { source: string; version: string };
  inputs: Record<string, Input>;
}

const root = new URL("..", import.meta.url).pathname;
const token = process.env.GITHUB_TOKEN;

async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { "user-agent": "arkwarden-nomenclature", ...headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function latestCommit(input: Input): Promise<string> {
  const url = `https://api.github.com/repos/${input.repository}/commits?path=${encodeURIComponent(input.path)}&per_page=1`;
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const [latest] = await getJson<{ sha: string }[]>(url, headers);
  if (!latest) throw new Error(`${input.repository}: no commit touches ${input.path}`);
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
    const latest = await latestCommit(input);
    if (!(await isCurrent(input, latest))) {
      stale.push(
        `${cloud}: ${name} (${input.repository}/${input.path}) ${input.commit.slice(0, 12)} → ${latest.slice(0, 12)}`,
      );
    }
  }
}

if (stale.length > 0) {
  console.log(
    `Newer upstream inputs (bump data/<cloud>/sources.json, regenerate, review):\n  ${stale.join("\n  ")}`,
  );
  process.exit(1);
}
console.log("Every pinned input is current.");
