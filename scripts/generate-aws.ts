// SPDX-License-Identifier: Apache-2.0
//
// Regenerates data/aws/rules.json and data/aws/REPORT.md from the pinned inputs
// in data/aws/sources.json and the hand curation in data/aws/curation.json.
//
//   pnpm generate:aws                       # runs terraform for the provider schema
//   pnpm generate:aws --schema schema.json  # reuses `terraform providers schema -json` output
//
// Inputs are fetched at their pinned commits with a sparse, blobless git fetch
// and cached in .cache/, so a rerun is offline and reproducible. Needs git and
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
import { build, type CurationEntry, type SchemaType, uncitedModels } from "./aws/build.ts";
import { stringifyData } from "./aws/json.ts";
import { type Mapping, type Model, parseMappings } from "./aws/parse.ts";
import { renderReport } from "./aws/report.ts";

interface Input {
  name: string;
  repository: string;
  commit: string;
  path: string;
  page: string;
  licence: string;
  /** The files under the repository root the rule set reads, for the drift check. */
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
  inputs: Record<"mappings" | "models", Input>;
  pages: Record<string, Page>;
}

const root = new URL("..", import.meta.url).pathname;
const dataDir = join(root, "data/aws");
const cacheDir = join(root, ".cache");

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

/**
 * A checkout of the pinned commit holding only the files `patterns` select, made
 * with a sparse, blobless fetch. Reused while every wanted file is present.
 */
function checkout(input: Input, patterns: string[], wanted: string[]): string {
  if (!/^[0-9a-f]{40}$/.test(input.commit))
    throw new Error(`${input.repository}: commit must be a full SHA`);
  const dir = join(cacheDir, `${input.repository.replace("/", "__")}@${input.commit}`);
  if (!wanted.every((p) => existsSync(join(dir, p)))) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const git = (...args: string[]): void => {
      execFileSync("git", args, { cwd: dir, stdio: "ignore" });
    };
    git("init", "-q");
    git("remote", "add", "origin", `https://github.com/${input.repository}`);
    git("sparse-checkout", "set", "--no-cone", ...patterns);
    git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", input.commit);
    git("checkout", "-q", "FETCH_HEAD");
  }
  return dir;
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

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { schema: { type: "string" } } });
  const sources = readJson<Sources>(join(dataDir, "sources.json"));
  const curation = readJson<{ resources: Record<string, CurationEntry> }>(
    join(dataDir, "curation.json"),
  );

  // tflint-ruleset-aws's mapping files.
  const mappingsInput = sources.inputs.mappings;
  const mappingsDir = join(
    checkout(mappingsInput, [`/${mappingsInput.path}/*.hcl`], [mappingsInput.path]),
    mappingsInput.path,
  );
  // A type can be mapped in more than one file (one per API it calls).
  const mappings: Record<string, Mapping[]> = {};
  for (const file of readdirSync(mappingsDir).sort()) {
    if (!file.endsWith(".hcl")) continue;
    for (const [type, m] of Object.entries(
      parseMappings(readFileSync(join(mappingsDir, file), "utf8"), file),
    )) {
      const list = mappings[type] ?? [];
      list.push(m);
      mappings[type] = list;
    }
  }

  // sources.json lists the model files read, so the drift check watches them: every
  // model a mapping imports, and any other model a curated member cites.
  const used = [
    ...new Set(Object.values(mappings).flatMap((list) => list.map((m) => m.model))),
  ].sort();
  const listed = [...(sources.inputs.models.paths ?? [])].sort();
  const unlisted = used.filter((p) => !listed.includes(p));
  if (unlisted.length > 0) {
    throw new Error(
      `data/aws/sources.json inputs.models.paths must list every model a mapping imports; missing:\n${JSON.stringify(unlisted, null, 2)}`,
    );
  }
  const modelsDir = checkout(
    sources.inputs.models,
    listed.map((p) => `/${p}`),
    listed,
  );
  const models: Record<string, Model> = {};
  for (const p of listed) models[p] = readJson<Model>(join(modelsDir, p));
  const uncited = uncitedModels(
    listed.filter((p) => !used.includes(p)),
    models,
    curation.resources,
  );
  if (uncited.length > 0) {
    throw new Error(
      `data/aws/sources.json inputs.models.paths lists models that no mapping imports and no curated member cites:\n${JSON.stringify(uncited, null, 2)}`,
    );
  }

  const { resources, report } = build({
    schema: settableTypes(providerSchema(sources.provider, values.schema), sources.provider.source),
    mappings,
    models,
    pages: Object.keys(sources.pages),
    curation: curation.resources,
  });

  const ruleSet: RuleSet & { $schema: string } = {
    $schema: "../../schema/rules.schema.json",
    cloud: "aws",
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
  writeFileSync(join(dataDir, "rules.json"), `${stringifyData(ruleSet)}\n`);
  writeFileSync(join(dataDir, "REPORT.md"), renderReport(ruleSet, report));
  const count = Object.keys(resources).length;
  console.log(`wrote data/aws/rules.json (${count} resource types) and data/aws/REPORT.md`);
}

await main();
