// SPDX-License-Identifier: Apache-2.0
//
// The AWS rule set: the naming rules AWS's API models state for each `aws`
// resource type. AWS publishes no abbreviations, so no entry has one. Generated
// into data/aws/rules.json by scripts/generate-aws.ts; consumers outside
// JavaScript read that file directly.

import data from "../data/aws/rules.json" with { type: "json" };
import type { ResourceEntry, RuleSet } from "./types.ts";

export const aws: RuleSet = data as unknown as RuleSet;

/**
 * The entry for a Terraform resource type, or undefined when it has no name.
 * The cloud name is in `name_attribute`: `name`, an argument such as
 * `function_name` or `bucket`, or `tags.Name` for a resource whose name is its
 * `Name` tag (`aws_instance`, `aws_vpc`), which has no validity rules.
 */
export function awsResource(terraformType: string): ResourceEntry | undefined {
  return Object.hasOwn(aws.resources, terraformType) ? aws.resources[terraformType] : undefined;
}
