// SPDX-License-Identifier: Apache-2.0
//
// The Azure rule set: Microsoft's naming rules and abbreviations for each
// `azurerm` resource type. Generated into data/azure/rules.json by
// scripts/generate-azure.ts; consumers outside JavaScript read that file directly.

import data from "../data/azure/rules.json" with { type: "json" };
import type { ResourceEntry, RuleSet } from "./types.ts";

export const azure: RuleSet = data as unknown as RuleSet;

/** The entry for a Terraform resource type, or undefined when it has no `name` argument. */
export function azureResource(terraformType: string): ResourceEntry | undefined {
  return Object.hasOwn(azure.resources, terraformType) ? azure.resources[terraformType] : undefined;
}
