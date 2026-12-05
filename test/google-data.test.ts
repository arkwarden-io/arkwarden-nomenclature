// SPDX-License-Identifier: Apache-2.0
//
// The committed Google Cloud data, checked as a consumer receives it.

import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { azure } from "../src/azure.ts";
import { checkName } from "../src/check.ts";
import { google, googleResource } from "../src/google.ts";

const read = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true, validateFormats: false });
ajv.addSchema(read("../schema/rules.schema.json") as object);
const validateRules = ajv.getSchema(
  "https://github.com/arkwarden-io/arkwarden-nomenclature/schema/rules.schema.json",
)!;
const validateCuration = ajv.compile(read("../schema/curation-google.schema.json") as object);

describe("data/google", () => {
  it("matches the rule set schema", () => {
    const ok = validateRules(read("../data/google/rules.json"));
    expect(validateRules.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it("has curation that matches its schema", () => {
    const ok = validateCuration(read("../data/google/curation.json"));
    expect(validateCuration.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it("covers every curated type", () => {
    const curated = Object.keys(
      (read("../data/google/curation.json") as { resources: object }).resources,
    );
    for (const type of curated) expect(google.resources[type]?.curation, type).toBeTypeOf("string");
  });

  it.each([
    ["google_compute_network", "name", "vpc", 1, 63],
    ["google_compute_subnetwork", "name", "sn", 1, 63],
    ["google_compute_router", "name", "cr", 1, 63],
    ["google_storage_bucket", "name", "bkt", 3, 222],
    ["google_project", "project_id", "prj", 6, 30],
    ["google_service_account", "account_id", "sa", 6, 30],
    ["google_project_iam_custom_role", "role_id", "rl", 3, 64],
    ["google_folder", "display_name", "fldr", null, 30],
    ["google_kms_crypto_key", "name", null, 1, 63],
  ])("has Google's rules for %s", (type, attribute, abbreviation, min, max) => {
    const entry = googleResource(type)!;
    expect(entry.name_attribute).toBe(attribute);
    expect(entry.abbreviation).toBe(abbreviation);
    expect(entry.rules).toMatchObject({ min_length: min, max_length: max });
  });

  it("accepts the blueprint's own example names", () => {
    const examples: [string, string][] = [
      ["google_folder", "fldr-production"],
      ["google_project", "prj-c-logging-a1b2"],
      ["google_compute_network", "vpc-p-svpc"],
      ["google_compute_subnetwork", "sn-p-svpc-uswest1"],
      ["google_compute_firewall_policy", "fw-hierarchical-global-c-01"],
      ["google_compute_network_firewall_policy", "fw-network-uswest1-p-svpc"],
      ["google_compute_router", "cr-p-svpc-useast1-cr1"],
      ["google_compute_interconnect", "ic-mydatacenter-lgazone1"],
      ["google_compute_interconnect_attachment", "vl-mydatacenter-lgazone1-p-svpc-useast1-cr1"],
      ["google_service_account", "sa-terraform-net"],
      ["google_storage_bucket", "bkt-prj-c-infra-pipeline-a1b2-app-artifacts"],
    ];
    for (const [type, name] of examples) {
      const entry = googleResource(type)!;
      expect(entry.abbreviation, type).toBe(name.split("-")[0]);
      expect(checkName(entry, name) ?? [], `${type} ${name}`).toEqual([]);
    }
    // Google's IAM reference allows no hyphen in a role ID, so the blueprint's
    // own example rl-customcomputeadmin is not a valid one.
    expect(
      checkName(googleResource("google_project_iam_custom_role")!, "rl-customcomputeadmin")?.map(
        (v) => v.code,
      ),
    ).toEqual(["characters"]);
  });

  it("checks real names", () => {
    const bucket = googleResource("google_storage_bucket")!;
    expect(checkName(bucket, "my-travel-maps")).toEqual([]);
    expect(checkName(bucket, "test.example.com")).toEqual([]);
    expect(checkName(bucket, "My-Travel-Maps")?.map((v) => v.code)).toEqual(["characters"]);
    expect(checkName(bucket, "a".repeat(64))?.map((v) => v.code)).toEqual(["characters"]);
    expect(checkName(bucket, `${"a".repeat(64)}.example.com`)?.map((v) => v.code)).toEqual([
      "characters",
    ]);
    const network = googleResource("google_compute_network")!;
    expect(checkName(network, "VPC_1")?.map((v) => v.code)).toEqual(["characters"]);
    expect(checkName(network, "vpc-")?.map((v) => v.code)).toEqual(["characters"]);
  });

  it("leaves a part of another type's resource without its rules or abbreviation", () => {
    for (const type of [
      "google_compute_router_nat",
      "google_compute_firewall_policy_association",
    ]) {
      expect(googleResource(type), type).toMatchObject({ abbreviation: null, rules: null });
    }
  });

  it("has nothing for types without a name argument", () => {
    expect(googleResource("google_project_iam_member")).toBeUndefined();
    expect(googleResource("toString")).toBeUndefined();
  });

  it("names its sources with their licences", () => {
    expect(google.sources.map((s) => s.licence).sort()).toEqual([
      "BSD-3-Clause",
      "CC-BY-4.0",
      "CC-BY-4.0",
      "MPL-2.0",
    ]);
  });
});

describe("every rule set's patterns", () => {
  // Import reads the same JSON from Go, whose regexp package is RE2.
  const portable = (pattern: string): boolean => !/\(\?[=!<]|\\[1-9]|\\p\{|\[:/.test(pattern);

  it.each([
    ["azure", azure],
    ["google", google],
  ])("compile, run in RE2 and order their lengths (%s)", (_, ruleSet) => {
    for (const [type, entry] of Object.entries(ruleSet.resources)) {
      const rules = entry.rules;
      if (!rules) continue;
      if (rules.pattern) {
        expect(() => new RegExp(rules.pattern!), type).not.toThrow();
        expect(portable(rules.pattern), `${type}: ${rules.pattern}`).toBe(true);
      }
      if (rules.min_length !== null && rules.max_length !== null) {
        expect(rules.min_length, type).toBeLessThanOrEqual(rules.max_length);
      }
    }
  });
});
