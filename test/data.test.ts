// SPDX-License-Identifier: Apache-2.0
//
// The committed data, checked as a consumer receives it: valid against its
// schema, internally consistent, and right on the cases people check first.

import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { azure, azureResource } from "../src/azure.ts";
import { abbreviationFor, checkName } from "../src/check.ts";

const read = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true, validateFormats: false });
ajv.addSchema(read("../schema/rules.schema.json") as object);
const validateRules = ajv.getSchema(
  "https://github.com/arkwarden-io/arkwarden-nomenclature/schema/rules.schema.json",
)!;
const validateCuration = ajv.compile(read("../schema/curation.schema.json") as object);

describe("data/azure", () => {
  it("matches the rule set schema", () => {
    const ok = validateRules(read("../data/azure/rules.json"));
    expect(validateRules.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it("has curation that matches its schema", () => {
    const ok = validateCuration(read("../data/azure/curation.json"));
    expect(validateCuration.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  // A floor, raised as coverage grows: a page reformat that the parsers read as fewer
  // rows (without throwing) shows up here as types losing their rules.
  it("keeps at least as many types with rules and abbreviations as before", () => {
    const entries = Object.values(azure.resources);
    const withRules = entries.filter((e) => e.rules !== null);
    expect(withRules.length).toBeGreaterThanOrEqual(353);
    expect(
      entries.filter((e) => e.abbreviation !== null || e.abbreviation_variants).length,
    ).toBeGreaterThanOrEqual(188);
    const floors: Record<string, number> = {
      "Microsoft.DataFactory": 47,
      "Microsoft.Network": 40,
      "Microsoft.StreamAnalytics": 19,
      "Microsoft.Compute": 17,
      "Microsoft.Automation": 16,
    };
    for (const [namespace, floor] of Object.entries(floors)) {
      const n = withRules.filter((e) => e.vendor_type?.startsWith(`${namespace}/`)).length;
      expect(n, namespace).toBeGreaterThanOrEqual(floor);
    }
  });

  it("keeps every pattern compilable and every length range ordered", () => {
    for (const [type, entry] of Object.entries(azure.resources)) {
      const rules = entry.rules;
      if (!rules) continue;
      if (rules.pattern) expect(() => new RegExp(rules.pattern!), type).not.toThrow();
      if (rules.min_length !== null && rules.max_length !== null) {
        expect(rules.min_length, type).toBeLessThanOrEqual(rules.max_length);
      }
    }
  });

  it("covers every curated type", () => {
    const curated = Object.keys(
      (read("../data/azure/curation.json") as { resources: object }).resources,
    );
    for (const type of curated) expect(azure.resources[type]?.curation, type).toBeTypeOf("string");
  });

  it.each([
    ["azurerm_storage_account", "st", 3, 24, "global"],
    ["azurerm_key_vault", "kv", 3, 24, "global"],
    ["azurerm_resource_group", "rg", 1, 90, "subscription"],
    ["azurerm_virtual_network", "vnet", 2, 64, "resource_group"],
    ["azurerm_subnet", "snet", 1, 80, "parent"],
    ["azurerm_container_registry", "cr", 5, 50, "global"],
    ["azurerm_kubernetes_cluster", "aks", 1, 63, "resource_group"],
    ["azurerm_linux_virtual_machine", "vm", 1, 64, "resource_group"],
  ])("has Microsoft's rules for %s", (type, abbreviation, min, max, scope) => {
    const entry = azureResource(type)!;
    expect(entry.abbreviation).toBe(abbreviation);
    expect(entry.rules).toMatchObject({ min_length: min, max_length: max, scope });
  });

  it("decides abbreviations from the resource's arguments", () => {
    expect(abbreviationFor(azureResource("azurerm_cognitive_account")!, { kind: "OpenAI" })).toBe(
      "oai",
    );
    expect(abbreviationFor(azureResource("azurerm_cosmosdb_account")!, {})).toBe("cosno");
    expect(
      abbreviationFor(azureResource("azurerm_cosmosdb_account")!, {
        capabilities: [{ name: "EnableTable" }],
      }),
    ).toBe("costab");
    expect(
      abbreviationFor(azureResource("azurerm_kubernetes_cluster_node_pool")!, { mode: "System" }),
    ).toBe("npsystem");
  });

  it("checks real names", () => {
    const storage = azureResource("azurerm_storage_account")!;
    expect(checkName(storage, "stappprodweu001")).toEqual([]);
    expect(checkName(storage, "st-app-prod")?.map((v) => v.code)).toEqual(["characters"]);
  });

  it("rejects consecutive hyphens wherever Microsoft says they are not allowed and a pattern exists", () => {
    const checked: string[] = [];
    for (const [type, entry] of Object.entries(azure.resources)) {
      const rules = entry.rules;
      if (!rules?.pattern || !/consecutive hyphens/i.test(rules.allowed_characters)) continue;
      checked.push(type);
      expect(new RegExp(rules.pattern).test("a--b"), `${type}: ${rules.pattern}`).toBe(false);
    }
    expect(checked).toEqual(
      expect.arrayContaining([
        "azurerm_key_vault",
        "azurerm_storage_container",
        "azurerm_storage_share",
      ]),
    );
  });

  it.each([
    ["azurerm_key_vault", "kv--prod", "kv-prod"],
    ["azurerm_storage_container", "logs--archive", "logs-archive"],
    ["azurerm_storage_share", "logs--archive", "logs-archive"],
  ])("checks hyphens in %s names", (type, doubled, single) => {
    const entry = azureResource(type)!;
    expect(checkName(entry, doubled)?.map((v) => v.code)).toEqual(["characters"]);
    expect(checkName(entry, single)).toEqual([]);
  });

  it("rejects a storage container name ending in a hyphen", () => {
    expect(
      checkName(azureResource("azurerm_storage_container")!, "logs-")?.map((v) => v.code),
    ).toEqual(["characters"]);
  });

  it("has nothing for types without a name argument", () => {
    expect(azureResource("azurerm_subnet_network_security_group_association")).toBeUndefined();
    expect(azureResource("toString")).toBeUndefined();
  });

  it("names its sources with their licences", () => {
    expect(azure.sources.map((s) => s.licence).sort()).toEqual([
      "CC-BY-4.0",
      "CC-BY-4.0",
      "MIT",
      "MPL-2.0",
    ]);
  });
});
