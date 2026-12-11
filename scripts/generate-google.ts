// SPDX-License-Identifier: Apache-2.0
//
// Regenerates data/google/rules.json and data/google/REPORT.md from the pinned
// inputs in data/google/sources.json, the blueprint table transcribed in
// data/google/abbreviations.json and the hand curation in
// data/google/curation.json.
//
//   pnpm generate:google                       # runs terraform for the provider schema
//   pnpm generate:google --schema schema.json  # reuses `terraform providers schema -json` output
//
// Inputs are fetched at their pinned commits and cached in .cache/, so a rerun
// is offline and reproducible. Needs git (for the provider's metadata files) and
// terraform on PATH.

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { RuleSet } from "../src/types.ts";
import {
  type AbbreviationRow,
  build,
  type CurationEntry,
  type DiscoveryDocument,
  docKey,
  type SchemaType,
} from "./google/build.ts";
import { type MetaEntry, parseMeta } from "./google/parse.ts";
import { renderReport } from "./google/report.ts";

interface Input {
  name: string;
  repository: string;
  commit: string;
  path: string;
  page: string;
  licence: string;
  /** The files under `path` the rule set reads, for the drift check. */
  paths?: string[];
}

interface Page {
  name: string;
  url: string;
  licence: string;
  retrieved: string;
}

interface Sources {
  provider: { source: string; version: string };
  inputs: Record<"meta" | "discovery", Input>;
  pages: Record<string, Page>;
}

const root = new URL("..", import.meta.url).pathname;
const dataDir = join(root, "data/google");
const cacheDir = join(root, ".cache");

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

function checkSha(input: Input): void {
  if (!/^[0-9a-f]{40}$/.test(input.commit))
    throw new Error(`${input.repository}: commit must be a full SHA`);
}

/** One file of a pinned repository, or null when the commit has no such file. */
async function fetchFile(input: Input, path: string): Promise<string | null> {
  checkSha(input);
  const cached = join(
    cacheDir,
    `${input.repository.replace("/", "__")}@${input.commit}__${path.replace(/\//g, "__")}`,
  );
  if (existsSync(cached)) {
    const text = readFileSync(cached, "utf8");
    return text === "" ? null : text;
  }
  const url = `https://raw.githubusercontent.com/${input.repository}/${input.commit}/${path}`;
  const res = await fetch(url);
  if (res.status === 404) {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(cached, "");
    return null;
  }
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const text = await res.text();
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cached, text);
  return text;
}

/** The provider's `*_meta.yaml` files at the pinned commit, read with a sparse, blobless git fetch. */
function metaFiles(input: Input): string[] {
  checkSha(input);
  const dir = join(cacheDir, `${input.repository.replace("/", "__")}@${input.commit}`);
  if (!existsSync(join(dir, input.path))) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: dir, stdio: "ignore" });
    };
    git("init", "-q");
    git("remote", "add", "origin", `https://github.com/${input.repository}`);
    git("sparse-checkout", "set", "--no-cone", `/${input.path}/**/*_meta.yaml`);
    git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", input.commit);
    git("checkout", "-q", "FETCH_HEAD");
  }
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith("_meta.yaml")) out.push(readFileSync(p, "utf8"));
    }
  };
  walk(join(dir, input.path));
  return out;
}

interface ProviderSchema {
  provider_schemas: Record<
    string,
    {
      resource_schemas: Record<
        string,
        { block: { attributes?: Record<string, { required?: boolean; optional?: boolean }> } }
      >;
    }
  >;
}

function providerSchema(
  provider: Sources["provider"],
  schemaPath: string | undefined,
): ProviderSchema {
  if (schemaPath) return readJson<ProviderSchema>(schemaPath);
  const dir = mkdtempSync(join(tmpdir(), "nomenclature-schema-"));
  try {
    const [, name] = provider.source.split("/");
    writeFileSync(
      join(dir, "main.tf"),
      `terraform {\n  required_providers {\n    ${name} = {\n      source  = "${provider.source}"\n      version = "= ${provider.version}"\n    }\n  }\n}\n`,
    );
    // The committed lock file holds the provider's hashes; with -lockfile=readonly, init
    // fails rather than install a provider the lock file does not list.
    copyFileSync(join(dataDir, ".terraform.lock.hcl"), join(dir, ".terraform.lock.hcl"));
    execFileSync(
      "terraform",
      ["init", "-input=false", "-backend=false", "-lockfile=readonly", "-no-color"],
      {
        cwd: dir,
        stdio: "ignore",
      },
    );
    const out = execFileSync("terraform", ["providers", "schema", "-json"], {
      cwd: dir,
      maxBuffer: 512 * 1024 * 1024,
    });
    return JSON.parse(out.toString("utf8")) as ProviderSchema;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Every resource type with the top-level arguments a configuration can set. */
function settableTypes(schema: ProviderSchema, source: string): Record<string, SchemaType> {
  const provider = schema.provider_schemas[`registry.terraform.io/${source}`];
  if (!provider) throw new Error(`the schema has no provider ${source}`);
  const out: Record<string, SchemaType> = {};
  for (const [type, s] of Object.entries(provider.resource_schemas)) {
    const attributes = Object.entries(s.block.attributes ?? {})
      .filter(([, a]) => a.required || a.optional)
      .map(([k]) => k)
      .sort();
    out[type] = { attributes };
  }
  return out;
}

/** Where google-api-go-client keeps the discovery document of an API version. */
const discoveryPath = (key: string): string => {
  const [service, version] = key.split("/") as [string, string];
  const api = service.replace(/\.googleapis\.com$/, "");
  return `${api}/${version}/${api}-api.json`;
};

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { schema: { type: "string" } } });
  const sources = readJson<Sources>(join(dataDir, "sources.json"));
  const curation = readJson<{ resources: Record<string, CurationEntry> }>(
    join(dataDir, "curation.json"),
  );
  const abbreviations = readJson<{ page: string; rows: AbbreviationRow[] }>(
    join(dataDir, "abbreviations.json"),
  );
  if (!sources.pages[abbreviations.page])
    throw new Error(
      `abbreviations.json cites page "${abbreviations.page}", which sources.json does not list`,
    );

  const meta: Record<string, MetaEntry> = {};
  for (const yaml of metaFiles(sources.inputs.meta)) {
    const parsed = parseMeta(yaml);
    if (parsed.meta) meta[parsed.resource] = parsed.meta;
  }

  const keys = [...new Set(Object.values(meta).map(docKey))].sort();
  const discovery: Record<string, DiscoveryDocument | null> = {};
  // Eight at a time: raw.githubusercontent.com drops connections from a burst.
  const queue = [...keys];
  const worker = async (): Promise<void> => {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      const text = await fetchFile(sources.inputs.discovery, discoveryPath(key));
      discovery[key] = text === null ? null : (JSON.parse(text) as DiscoveryDocument);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));

  // sources.json lists the discovery documents read, so the drift check watches them.
  const used = keys.filter((k) => discovery[k]).map(discoveryPath);
  const listed = [...(sources.inputs.discovery.paths ?? [])].sort();
  if (JSON.stringify(used) !== JSON.stringify(listed)) {
    throw new Error(
      `data/google/sources.json inputs.discovery.paths must list the documents read:\n${JSON.stringify(used, null, 2)}`,
    );
  }

  const { resources, report } = build({
    schema: settableTypes(providerSchema(sources.provider, values.schema), sources.provider.source),
    meta,
    discovery,
    abbreviations: abbreviations.rows,
    pages: Object.keys(sources.pages),
    curation: curation.resources,
  });

  const ruleSet: RuleSet & { $schema: string } = {
    $schema: "../../schema/rules.schema.json",
    cloud: "google",
    provider: sources.provider,
    sources: [
      ...Object.values(sources.inputs).map((i) => ({
        name: i.name,
        url: `https://github.com/${i.repository}/tree/${i.commit}/${i.path}`,
        licence: i.licence,
      })),
      ...Object.values(sources.pages).map((p) => ({
        name: `${p.name} (retrieved ${p.retrieved})`,
        url: p.url,
        licence: p.licence,
      })),
    ],
    resources,
  };
  writeFileSync(join(dataDir, "rules.json"), `${JSON.stringify(ruleSet, null, 2)}\n`);
  writeFileSync(join(dataDir, "REPORT.md"), renderReport(ruleSet, report));
  const count = Object.keys(resources).length;
  console.log(`wrote data/google/rules.json (${count} resource types) and data/google/REPORT.md`);
}

await main();
