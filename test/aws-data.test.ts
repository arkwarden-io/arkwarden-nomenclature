// SPDX-License-Identifier: Apache-2.0
//
// The committed AWS data, checked as a consumer receives it.

import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { NAME_TAG } from "../scripts/aws/build.ts";
import { aws, awsResource } from "../src/aws.ts";
import { checkName } from "../src/check.ts";

const read = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true, validateFormats: false });
ajv.addSchema(read("../schema/rules.schema.json") as object);
const validateRules = ajv.getSchema(
  "https://github.com/arkwarden-io/arkwarden-nomenclature/schema/rules.schema.json",
)!;
const validateCuration = ajv.compile(read("../schema/curation-aws.schema.json") as object);

describe("data/aws", () => {
  it("names the pinned file each API rule was read from, and none for a docs page rule", () => {
    const listed = (read("../data/aws/sources.json") as { inputs: { models: { paths: string[] } } })
      .inputs.models.paths;
    for (const [type, { rules }] of Object.entries(aws.resources)) {
      if (!rules) continue;
      if (type === "aws_s3_bucket") expect(rules.source_path, type).toBeUndefined();
      else expect(listed, type).toContain(rules.source_path);
    }
  });

  it("matches the rule set schema", () => {
    const ok = validateRules(read("../data/aws/rules.json"));
    expect(validateRules.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it("has curation that matches its schema", () => {
    const ok = validateCuration(read("../data/aws/curation.json"));
    expect(validateCuration.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it("covers every curated type", () => {
    const curated = Object.keys(
      (read("../data/aws/curation.json") as { resources: object }).resources,
    );
    for (const type of curated) expect(aws.resources[type]?.curation, type).toBeTypeOf("string");
  });

  it("has no abbreviations, because AWS publishes none", () => {
    expect(Object.values(aws.resources).filter((e) => e.abbreviation !== null)).toEqual([]);
  });

  it.each([
    ["aws_s3_bucket", "bucket", 3, 63],
    ["aws_lambda_function", "function_name", null, 64],
    ["aws_sqs_queue", "name", null, 80],
    ["aws_db_instance", "identifier", 1, 63],
    ["aws_elasticache_cluster", "cluster_id", 1, 50],
    ["aws_iam_role", "name", 1, 64],
    ["aws_dynamodb_table", "name", 3, 255],
    ["aws_lb", "name", null, 32],
  ])("has AWS's rules for %s", (type, attribute, min, max) => {
    const entry = awsResource(type)!;
    expect(entry.name_attribute).toBe(attribute);
    expect(entry.rules).toMatchObject({ min_length: min, max_length: max });
  });

  it.each([
    ["aws_ecs_service", "name", null, 255],
    ["aws_ecs_task_definition", "family", null, 255],
    ["aws_db_subnet_group", "name", null, 255],
    ["aws_elasticache_replication_group", "replication_group_id", 1, 40],
    ["aws_cloudformation_stack", "name", null, 128],
    ["aws_key_pair", "key_name", null, 255],
  ])("has AWS's stated rules for %s", (type, attribute, min, max) => {
    const entry = awsResource(type)!;
    expect(entry.name_attribute).toBe(attribute);
    expect(entry.rules).toMatchObject({ min_length: min, max_length: max });
  });

  // Names whose rule is a length and pattern trait of the create call's target shape.
  it.each([
    ["aws_codebuild_project", "name", 2, 150],
    ["aws_glue_job", "name", 1, 255],
    ["aws_opensearch_domain", "domain_name", 3, 28],
    ["aws_scheduler_schedule", "name", 1, 64],
    ["aws_cloudtrail", "name", 3, 128],
    ["aws_cloudtrail_event_data_store", "name", 3, 128],
  ])("has the rule of the target shape for %s", (type, attribute, min, max) => {
    const entry = awsResource(type)!;
    expect(entry.name_attribute).toBe(attribute);
    expect(entry.rules).toMatchObject({ min_length: min, max_length: max });
  });

  it.each([
    ["aws_codebuild_project", "my-project_1", true],
    ["aws_codebuild_project", "-project", false],
    ["aws_opensearch_domain", "logs-prod", true],
    ["aws_opensearch_domain", "Logs", false],
    ["aws_scheduler_schedule", "nightly.backup_1", true],
    ["aws_scheduler_schedule", "nightly backup", false],
    ["aws_cloudtrail", "org-trail.2026", true],
    ["aws_cloudtrail", "org--trail", false],
    ["aws_cloudtrail", "trail-", false],
    ["aws_glue_job", "etl job 1", true],
    ["aws_glue_job", "", false],
  ])("%s %j valid: %s (target shape)", (type, name, valid) => {
    expect(checkName(awsResource(type)!, name)?.length === 0).toBe(valid);
  });

  it.each([
    ["aws_ecs_service", "web-api_2", true],
    ["aws_ecs_service", "web api", false],
    ["aws_autoscaling_group", "web-asg-1", true],
    ["aws_autoscaling_group", "web:asg", false],
    ["aws_db_subnet_group", "main_subnets.1", true],
    ["aws_db_subnet_group", "1main", false],
    ["aws_db_parameter_group", "pg-postgres15", true],
    ["aws_db_parameter_group", "pg--15", false],
    ["aws_elasticache_replication_group", "cache-prod", true],
    ["aws_elasticache_replication_group", "cache_prod", false],
    ["aws_cloudformation_stack", "network-stack", true],
    ["aws_cloudformation_stack", "1-network", false],
    ["aws_elb", "classic-lb", true],
    ["aws_elb", "classic-lb-", false],
  ])("%s %j valid: %s", (type, name, valid) => {
    expect(checkName(awsResource(type)!, name)?.length === 0).toBe(valid);
  });

  it("names EC2 and VPC resources by their Name tag", () => {
    for (const type of ["aws_instance", "aws_vpc", "aws_subnet"]) {
      expect(awsResource(type), type).toMatchObject({ name_attribute: NAME_TAG, rules: null });
    }
  });

  it("does not take a name argument that names another resource", () => {
    expect(awsResource("aws_lambda_permission")).toBeUndefined();
    expect(awsResource("constructor")).toBeUndefined();
  });

  it("keeps the package's own words out of the vendor's", () => {
    const ours = /AWS API model|so it is not checked|this matches/;
    for (const [type, { rules }] of Object.entries(aws.resources))
      expect(rules?.allowed_characters ?? "", type).not.toMatch(ours);
  });

  it("accepts exactly the S3 names with no two adjacent periods", () => {
    const pattern = new RegExp(awsResource("aws_s3_bucket")!.rules!.pattern!);
    let names = [""];
    for (let length = 1; length <= 7; length++) {
      names = names.flatMap((n) => ["a", "0", ".", "-", "A"].map((c) => n + c));
      const stated = (n: string) => /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(n) && !n.includes("..");
      expect(names.filter((n) => pattern.test(n) !== stated(n))).toEqual([]);
    }
  });

  it.each(["a", "-", ".a", "-.a"])("fails a long run of %j in linear time", (unit) => {
    const pattern = new RegExp(awsResource("aws_s3_bucket")!.rules!.pattern!);
    const name = `a${unit.repeat(100_000)}!`;
    const start = performance.now();
    expect(pattern.test(name)).toBe(false);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it.each([
    ["aws_s3_bucket", "my-logs.example-2026", true],
    ["aws_s3_bucket", "My_Logs", false],
    ["aws_s3_bucket", "a.b.c", true],
    ["aws_s3_bucket", "a.-b", true],
    ["aws_s3_bucket", "a-.b", true],
    ["aws_s3_bucket", "a.-.b", true],
    ["aws_s3_bucket", "a--b", true],
    ["aws_s3_bucket", "my..bucket", false],
    ["aws_s3_bucket", "a.-..b", false],
    ["aws_s3_bucket", "-logs", false],
    ["aws_s3_bucket", "logs.", false],
    ["aws_sqs_queue", "orders-dlq.fifo", true],
    ["aws_sqs_queue", "orders queue", false],
    ["aws_db_instance", "mydbinstance", true],
    ["aws_db_instance", "my--db", false],
    ["aws_db_instance", "db-", false],
    ["aws_lb", "app-prod-alb", true],
    ["aws_lb", "-app", false],
    ["aws_lb", "internal-app", false],
    ["aws_alb", "internal-app", false],
    ["aws_security_group", "web-sg", true],
    ["aws_security_group", "sg-web", false],
    ["aws_security_group", "SG-web", false],
    ["aws_s3_bucket", "xn--logs", false],
    ["aws_s3_bucket", "sthree-logs", false],
    ["aws_s3_bucket", "amzn-s3-demo-logs", false],
    ["aws_s3_bucket", "logs-s3alias", false],
    ["aws_s3_bucket", "logs--ol-s3", false],
    ["aws_s3_bucket", "logs.mrap", false],
    ["aws_s3_bucket", "logs--x-s3", false],
    ["aws_s3_bucket", "logs--table-s3", false],
    ["aws_s3_bucket", "logs-xn--s3-demo", true],
    ["aws_kms_alias", "alias/app-key", true],
    ["aws_kms_alias", "my-key", false],
    ["aws_kms_alias", "alias/", false],
    ["aws_kms_alias", "alias/aws/s3", false],
    ["aws_lambda_function", "a".repeat(65), false],
    ["aws_iam_role", "deploy+ci@prod", true],
  ])("%s %j valid: %s", (type, name, valid) => {
    expect(checkName(awsResource(type)!, name)?.length === 0).toBe(valid);
  });

  it("says where an S3 bucket name is unique and leaves the scope unknown where AWS says nothing", () => {
    expect(awsResource("aws_s3_bucket")!.rules).toMatchObject({ scope: "global" });
    expect(awsResource("aws_s3_bucket")!.rules!.scope_text).toMatch(
      /unique across all AWS accounts/,
    );
    expect(awsResource("aws_sqs_queue")!.rules).toMatchObject({ scope: "other", scope_text: "" });
  });

  it("names its sources with their licences", () => {
    expect(aws.sources.map((s) => s.licence).sort()).toEqual([
      "Apache-2.0",
      "CC-BY-SA-4.0",
      "MPL-2.0",
    ]);
  });
});
