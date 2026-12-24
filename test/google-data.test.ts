// SPDX-License-Identifier: Apache-2.0
//
// The committed Google Cloud data, checked as a consumer receives it.

import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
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
  it("names the pinned file each API rule was read from, and none for a docs page rule", () => {
    const listed = (
      read("../data/google/sources.json") as { inputs: { discovery: { paths: string[] } } }
    ).inputs.discovery.paths;
    for (const [type, { rules }] of Object.entries(google.resources)) {
      if (!rules) continue;
      if (type === "google_storage_bucket") expect(rules.source_path, type).toBeUndefined();
      else expect(listed, type).toContain(rules.source_path);
    }
  });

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

  it("rejects a name ending in a hyphen wherever Google says the name must end in a letter or number", () => {
    const ends =
      /(?:must |should )?end with an? (?:lower ?-?case )?(?:letter|number|digit|alphanumeric)|begin and end with an? alphanumeric|start and end with an? (?:alphanumeric|letter)|last character (?:must be|is) an? (?:lower ?-?case )?(?:letter|number|digit|alphanumeric)|first and last characters? (?:cannot|must not|can ?not|may not) be/i;
    const checked: string[] = [];
    for (const [type, entry] of Object.entries(google.resources)) {
      const rules = entry.rules;
      if (!rules?.pattern || !ends.test(rules.allowed_characters)) continue;
      checked.push(type);
      expect(new RegExp(rules.pattern).test("aaa-"), `${type}: ${rules.pattern}`).toBe(false);
    }
    // The twelve types the parser used to miss, and the Cloud Build trigger.
    expect(checked).toEqual(
      expect.arrayContaining([
        "google_redis_instance",
        "google_memcache_instance",
        "google_workflows_workflow",
        "google_parallelstore_instance",
        "google_redis_cluster",
        "google_redis_cluster_acl_policy",
        "google_dataplex_datascan",
        "google_dataplex_entry_link",
        "google_dataplex_lake",
        "google_network_management_connectivity_test",
        "google_os_config_os_policy_assignment",
        "google_os_config_patch_deployment",
        "google_cloudbuild_trigger",
        "google_bigquery_capacity_commitment",
        "google_vertex_ai_semantic_governance_policy",
      ]),
    );
  });

  it("rejects a name starting with a hyphen wherever Google says the first character cannot be one", () => {
    const starts =
      /first and last characters? (?:cannot|must not|can ?not|may not) be an? (?:hyphen|dash)|first character cannot be a number or (?:a )?(?:hyphen|dash)|(?:start|begin) and end with an? (?:alphanumeric|letter)/i;
    const checked: string[] = [];
    for (const [type, entry] of Object.entries(google.resources)) {
      const rules = entry.rules;
      if (!rules?.pattern || !starts.test(rules.allowed_characters)) continue;
      checked.push(type);
      expect(new RegExp(rules.pattern).test("-a"), `${type}: ${rules.pattern}`).toBe(false);
    }
    expect(checked).toEqual(
      expect.arrayContaining([
        "google_bigquery_capacity_commitment",
        "google_vertex_ai_semantic_governance_policy",
      ]),
    );
  });

  it("rejects a name that does not start with a letter wherever Google says it must", () => {
    const starts =
      /(?:start|begin)s? with an? (?:lower ?-?case )?letter|first character (?:must be )?an? (?:lower ?-?case )?letter(?! or)|first character cannot be a number or (?:a )?(?:hyphen|dash)/i;
    const checked: string[] = [];
    for (const [type, entry] of Object.entries(google.resources)) {
      const rules = entry.rules;
      if (!rules?.pattern || !starts.test(rules.allowed_characters)) continue;
      checked.push(type);
      for (const name of ["-a", "1a", "0"])
        expect(new RegExp(rules.pattern).test(name), `${type} ${name}: ${rules.pattern}`).toBe(
          false,
        );
    }
    expect(checked).toEqual(
      expect.arrayContaining([
        "google_network_security_firewall_endpoint",
        "google_network_security_firewall_endpoint_association",
      ]),
    );
  });

  it.each([
    "google_network_security_firewall_endpoint",
    "google_network_security_firewall_endpoint_association",
  ])("checks names of %s", (type) => {
    const entry = googleResource(type)!;
    expect(checkName(entry, "fw-endpoint-1")).toEqual([]);
    expect(checkName(entry, "-fw-endpoint")?.map((v) => v.code)).toEqual(["characters"]);
    expect(checkName(entry, "1-fw-endpoint")?.map((v) => v.code)).toEqual(["characters"]);
    expect(checkName(entry, "fw-endpoint-")?.map((v) => v.code)).toEqual(["characters"]);
  });

  it.each([
    "google_redis_instance",
    "google_memcache_instance",
    "google_workflows_workflow",
    "google_parallelstore_instance",
    "google_redis_cluster",
    "google_redis_cluster_acl_policy",
    "google_dataplex_datascan",
    "google_dataplex_entry_link",
    "google_dataplex_lake",
    "google_network_management_connectivity_test",
    "google_os_config_os_policy_assignment",
    "google_os_config_patch_deployment",
    "google_cloudbuild_trigger",
  ])("reports a name ending in a hyphen on %s", (type) => {
    const entry = googleResource(type)!;
    expect(checkName(entry, "cache-")?.map((v) => v.code)).toEqual(["characters"]);
    expect(checkName(entry, "cache-1")).toEqual([]);
  });

  it("checks hyphens at either end of a capacity commitment and a semantic governance policy", () => {
    const commitment = googleResource("google_bigquery_capacity_commitment")!;
    expect(checkName(commitment, "commit-1")).toEqual([]);
    expect(checkName(commitment, "1-commit")).toEqual([]);
    for (const name of ["-commit", "commit-"])
      expect(
        checkName(commitment, name)?.map((v) => v.code),
        name,
      ).toEqual(["characters"]);
    const policy = googleResource("google_vertex_ai_semantic_governance_policy")!;
    expect(checkName(policy, "policy-1")).toEqual([]);
    for (const name of ["-policy", "policy-", "1-policy"])
      expect(
        checkName(policy, name)?.map((v) => v.code),
        name,
      ).toEqual(["characters"]);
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
