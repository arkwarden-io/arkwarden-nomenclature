// SPDX-License-Identifier: Apache-2.0
//
// Regenerates data/azure/rules.json and data/azure/REPORT.md from the pinned
// inputs in data/azure/sources.json and the hand curation in
// data/azure/curation.json.
//
//   pnpm generate:azure                       # runs terraform for the provider schema
//   pnpm generate:azure --schema schema.json  # reuses `terraform providers schema -json` output
//
// Inputs are fetched at their pinned commits and cached in .cache/, so a rerun
// is offline and reproducible. An input with a `copy` is read from data/azure
// instead: its repository is no longer public. Bump a commit in sources.json to take a newer
// page, then review the diff of rules.json and REPORT.md.

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { RuleSet } from "../src/types.ts";
import {
  type AvmEntry,
  type AztftEntry,
  build,
  type CurationEntry,
  type SchemaType,
} from "./azure/build.ts";
import { parseAbbreviations, parseNameRules } from "./azure/parse.ts";
import { renderReport } from "./azure/report.ts";

interface Input {
  name: string;
  repository: string;
  commit: string;
  path: string;
  /** A copy in data/azure of the pinned file, for a repository that is no longer public. */
  copy?: string;
  page: string;
  licence: string;
}

interface Sources {
  provider: { source: string; version: string };
  inputs: Record<"abbreviations" | "nameRules" | "avm" | "aztft", Input>;
}

const root = new URL("..", import.meta.url).pathname;
const dataDir = join(root, "data/azure");
const cacheDir = join(root, ".cache");

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

async function fetchPinned(input: Input): Promise<string> {
  if (!/^[0-9a-f]{40}$/.test(input.commit))
    throw new Error(`${input.repository}: commit must be a full SHA`);
  if (input.copy) return readFileSync(join(dataDir, input.copy), "utf8");
  const cached = join(
    cacheDir,
    `${input.repository.replace("/", "__")}@${input.commit}__${input.path.replace(/\//g, "__")}`,
  );
  if (existsSync(cached)) return readFileSync(cached, "utf8");
  const url = `https://raw.githubusercontent.com/${input.repository}/${input.commit}/${input.path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const text = await res.text();
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cached, text);
  return text;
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

/** Resource types whose `name` is an argument (not computed only), with their top-level arguments. */
function namedTypes(schema: ProviderSchema, source: string): Record<string, SchemaType> {
  const provider = schema.provider_schemas[`registry.terraform.io/${source}`];
  if (!provider) throw new Error(`the schema has no provider ${source}`);
  const out: Record<string, SchemaType> = {};
  for (const [type, s] of Object.entries(provider.resource_schemas)) {
    const name = s.block.attributes?.name;
    if (!name || !(name.required || name.optional)) continue;
    out[type] = { attributes: Object.keys(s.block.attributes ?? {}).sort() };
  }
  return out;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { schema: { type: "string" } } });
  const sources = readJson<Sources>(join(dataDir, "sources.json"));
  const curation = readJson<{ resources: Record<string, CurationEntry> }>(
    join(dataDir, "curation.json"),
  );
  const { inputs } = sources;

  const [abbreviationsMd, nameRulesMd, avmJson, aztftJson] = await Promise.all([
    fetchPinned(inputs.abbreviations),
    fetchPinned(inputs.nameRules),
    fetchPinned(inputs.avm),
    fetchPinned(inputs.aztft),
  ]);

  const { resources, report } = build({
    schema: namedTypes(providerSchema(sources.provider, values.schema), sources.provider.source),
    aztft: JSON.parse(aztftJson) as Record<string, AztftEntry>,
    avm: (JSON.parse(avmJson) as { resources: Record<string, AvmEntry> }).resources,
    abbreviations: parseAbbreviations(abbreviationsMd),
    nameRules: parseNameRules(nameRulesMd),
    curation: curation.resources,
  });

  const ruleSet: RuleSet & { $schema: string } = {
    $schema: "../../schema/rules.schema.json",
    cloud: "azure",
    provider: sources.provider,
    sources: Object.values(inputs).map((i) => ({
      name: i.name,
      url: i.copy ? i.page : `https://github.com/${i.repository}/blob/${i.commit}/${i.path}`,
      licence: i.licence,
    })),
    resources,
  };
  writeFileSync(join(dataDir, "rules.json"), `${JSON.stringify(ruleSet, null, 2)}\n`);
  writeFileSync(join(dataDir, "REPORT.md"), renderReport(ruleSet, report));
  const count = Object.keys(resources).length;
  console.log(`wrote data/azure/rules.json (${count} resource types) and data/azure/REPORT.md`);
}

await main();
