// SPDX-License-Identifier: Apache-2.0
//
// The Google Cloud rule set: Google's naming rules for each `google` resource
// type, and the abbreviations of its security foundations blueprint. Generated
// into data/google/rules.json by scripts/generate-google.ts; consumers outside
// JavaScript read that file directly.

import data from "../data/google/rules.json" with { type: "json" };
import type { ResourceEntry, RuleSet } from "./types.ts";

export const google: RuleSet = data as unknown as RuleSet;

/**
 * The entry for a Terraform resource type, or undefined when it has no name argument.
 * The cloud name is in `name_attribute`, which is not always `name`
 * (`google_project` → `project_id`, `google_service_account` → `account_id`).
 */
export function googleResource(terraformType: string): ResourceEntry | undefined {
  return Object.hasOwn(google.resources, terraformType)
    ? google.resources[terraformType]
    : undefined;
}
