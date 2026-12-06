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

  it("names EC2 and VPC resources by their Name tag", () => {
    for (const type of ["aws_instance", "aws_vpc", "aws_subnet"]) {
      expect(awsResource(type), type).toMatchObject({ name_attribute: NAME_TAG, rules: null });
    }
  });

  it("does not take a name argument that names another resource", () => {
    expect(awsResource("aws_lambda_permission")).toBeUndefined();
    expect(awsResource("constructor")).toBeUndefined();
  });

  it.each([
    ["aws_s3_bucket", "my-logs.example-2026", true],
    ["aws_s3_bucket", "My_Logs", false],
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
    ["aws_lambda_function", "a".repeat(65), false],
    ["aws_iam_role", "deploy+ci@prod", true],
  ])("%s %j valid: %s", (type, name, valid) => {
    expect(checkName(awsResource(type)!, name)?.length === 0).toBe(valid);
  });

  it("names its sources with their licences", () => {
    expect(aws.sources.map((s) => s.licence).sort()).toEqual([
      "Apache-2.0",
      "CC-BY-SA-4.0",
      "MPL-2.0",
    ]);
  });
});
