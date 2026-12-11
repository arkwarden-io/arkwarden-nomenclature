// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import type { Report } from "../scripts/azure/build.ts";
import { renderReport } from "../scripts/azure/report.ts";
import type { RuleSet } from "../src/types.ts";

const ruleSet: RuleSet = {
  cloud: "azure",
  provider: { source: "hashicorp/azurerm", version: "5.16.0" },
  sources: [],
  resources: {
    azurerm_storage_account: {
      vendor_type: "Microsoft.Storage/storageAccounts",
      name_attribute: "name",
      abbreviation: "st",
      rules: {
        min_length: 3,
        max_length: 24,
        length_text: "3-24",
        pattern: "^[a-z0-9]+$",
        allowed_characters: "Lowercase letters and numbers",
        scope: "global",
        scope_text: "global",
      },
      curation: "a reason",
    },
    azurerm_thing: { vendor_type: null, name_attribute: "name", abbreviation: null, rules: null },
  },
};

const empty: Report = {
  ambiguousAbbreviation: [],
  unparsedLength: [],
  avmLengthDisagreement: [],
  avmPatternConflict: [],
  noVendorType: [],
  unconsumedRows: [],
};

describe("renderReport", () => {
  it("counts coverage", () => {
    const md = renderReport(ruleSet, empty);
    expect(md).toContain("`hashicorp/azurerm` 5.16.0");
    expect(md).toContain("| Resource types with a `name` argument | 2 |");
    expect(md).toContain("| … with a character pattern | 1 |");
    expect(md).toContain("| … curated by hand | 1 |");
  });

  it("lists open items with their count, and says None otherwise", () => {
    const md = renderReport(ruleSet, { ...empty, noVendorType: ["azurerm_thing"] });
    expect(md).toContain("## No Azure resource type (1)");
    expect(md).toContain("- azurerm_thing");
    expect(md).toContain("## Ambiguous abbreviations\n\nNone.");
    expect(md).toContain("## Rows no Terraform type uses\n\nNone.");
  });

  it("lists the rows no Terraform type uses", () => {
    const md = renderReport(ruleSet, {
      ...empty,
      unconsumedRows: ["name rules (Microsoft.Example/things)"],
    });
    expect(md).toContain("## Rows no Terraform type uses (1)");
    expect(md).toContain("- name rules (Microsoft.Example/things)");
  });
});
