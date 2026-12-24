// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import {
  cells,
  lengthNumbers,
  normaliseScope,
  parseAbbreviations,
  parseLength,
  parseNameRules,
  plainText,
  withoutConsecutiveHyphens,
} from "../scripts/azure/parse.ts";

describe("plainText line breaks", () => {
  it("adds no full stop after a line that ends in a comma", () => {
    expect(plainText("Categories:<br>**Upper**,<br>**Lower**.<br><br>Can't end with period.")).toBe(
      "Categories: Upper, Lower. Can't end with period.",
    );
  });
});

describe("cells", () => {
  it("keeps escaped pipes and pipes in code spans inside the cell", () => {
    expect(cells("> | vm | resource group | 1-64 | no `\\ | ;` or \\| here |")).toEqual([
      "vm",
      "resource group",
      "1-64",
      "no `\\ | ;` or | here",
    ]);
  });

  it("returns nothing for a line that is not a table row", () => {
    expect(cells("Some prose.")).toEqual([]);
  });
});

describe("parseAbbreviations", () => {
  const md = [
    "| Resource | Resource provider namespace | Abbreviation |",
    "|--|--|--|",
    "| Storage account | `Microsoft.Storage/storageAccounts` | `st` |",
    "| Azure OpenAI Service | `Microsoft.CognitiveServices/accounts` (kind: `OpenAI`) | `oai` |",
    "| Load balancer (internal) | `Microsoft.Network/loadBalancers` | `lbi`|",
    "| Azure Policy definition | `Microsoft.Authorization/policyDefinitions` | <*descriptive*> |",
    "| DNS zone | `Microsoft.Network/dnsZones` | \\<*DNS domain name*> |",
  ].join("\n");

  it("reads plain and qualified rows and skips rows without an abbreviation", () => {
    expect(parseAbbreviations(md)).toEqual([
      {
        label: "Storage account",
        armType: "Microsoft.Storage/storageAccounts",
        qualifier: null,
        abbreviation: "st",
      },
      {
        label: "Azure OpenAI Service",
        armType: "Microsoft.CognitiveServices/accounts",
        qualifier: { attribute: "kind", value: "OpenAI" },
        abbreviation: "oai",
      },
      {
        label: "Load balancer (internal)",
        armType: "Microsoft.Network/loadBalancers",
        qualifier: null,
        abbreviation: "lbi",
      },
    ]);
  });

  it("refuses a row it does not understand rather than dropping it", () => {
    expect(() => parseAbbreviations("| X | Microsoft.X/y | `x` |")).toThrow(/unrecognised/);
  });

  it("refuses a page with no rows", () => {
    expect(() => parseAbbreviations("# Nothing here")).toThrow(/no abbreviation rows/);
  });

  it("refuses a table row with a different number of cells instead of skipping it", () => {
    const wide = "| Storage account | `Microsoft.Storage/storageAccounts` | `st` | Notes |";
    expect(() => parseAbbreviations(`${md}\n${wide}`)).toThrow(/three cells/);
    const narrow = "| Storage account | `st` |";
    expect(() => parseAbbreviations(`${md}\n${narrow}`)).toThrow(/three cells/);
  });
});

describe("parseNameRules", () => {
  const md = [
    "## Microsoft.Storage",
    "",
    "> | Entity | Scope | Length | Valid Characters |",
    "> | --- | --- | --- | --- |",
    "> | storageAccounts | global | 3-24 | Lowercase letters and numbers. |",
    "> | storageAccounts / blobServices / containers | storage account | 3-63 | Lowercase letters, numbers, and hyphens. |",
    "",
    "## Next steps",
  ].join("\n");

  it("prefixes each entity with its namespace", () => {
    expect(parseNameRules(md).map((r) => r.armType)).toEqual([
      "Microsoft.Storage/storageAccounts",
      "Microsoft.Storage/storageAccounts/blobServices/containers",
    ]);
  });

  it("refuses a row that does not split into four cells", () => {
    expect(() => parseNameRules("## Microsoft.X\n> | a | b | c |")).toThrow(/four cells/);
  });

  it("refuses a table row outside a quoted table instead of skipping it", () => {
    const stray = "| queues | storage account | 3-63 | Lowercase letters. |";
    expect(() => parseNameRules(`${md}\n${stray}`)).toThrow(/outside a quoted table/);
  });

  it("still skips notes and prose, which are not table rows", () => {
    const notes = "> [!NOTE]\n> Names are case-insensitive.\n\nSome prose | with a pipe.";
    expect(parseNameRules(`${md}\n${notes}`)).toHaveLength(2);
  });

  it("refuses a row before any namespace", () => {
    expect(() => parseNameRules("> | a | b | c | d |")).toThrow(/before any namespace/);
  });
});

describe("text helpers", () => {
  it("flattens inline Markdown", () => {
    expect(
      plainText("Alphanumerics<br><br>Start with **a letter**. See `x` [docs](https://x)"),
    ).toBe("Alphanumerics. Start with a letter. See x docs");
  });

  it("turns a line break into a sentence break", () => {
    expect(plainText("Alphanumerics, underscores, and hyphens<br><br>Start with a letter.")).toBe(
      "Alphanumerics, underscores, and hyphens. Start with a letter.",
    );
    expect(plainText("Lowercase letters and numbers<br>Start with a lowercase letter")).toBe(
      "Lowercase letters and numbers. Start with a lowercase letter",
    );
    // A fragment that already ends a sentence or introduces a list keeps its own mark.
    for (const mark of [".", "!", "?", ":", ";"]) {
      expect(plainText(`One${mark}<br />Two`)).toBe(`One${mark} Two`);
    }
    expect(plainText("1-15 (Windows)<br>1-64 (Linux)")).toBe("1-15 (Windows). 1-64 (Linux)");
    // Breaks at the edges and empty fragments add nothing.
    expect(plainText("<br>Only one<br><br>")).toBe("Only one");
    expect(plainText("**A**<br>[B](https://x)<br>C.")).toBe("A. B. C.");
  });

  it("reads only plain ranges as lengths", () => {
    expect(parseLength("3-24")).toEqual({ min: 3, max: 24 });
    expect(parseLength("1-15 (Windows)<br>1-64 (Linux)")).toBeNull();
    expect(parseLength("36")).toBeNull();
    expect(parseLength("9-3")).toBeNull();
  });

  it("lists every number a length cell states", () => {
    expect(lengthNumbers("1-15 (Windows)<br>1-64 (Linux)")).toEqual([1, 15, 1, 64]);
  });

  it.each([
    ["global", "global"],
    ["Tenant", "tenant"],
    ["subscription", "subscription"],
    ["resource group", "resource_group"],
    ["Azure region", "region"],
    ["storage account", "parent"],
    ["Global or per domain; see note below.", "other"],
    ["Management groups, Subscriptions, Resource groups", "other"],
    ["resource group & region (See note below)", "other"],
  ])("normalises the scope %j", (text, scope) => {
    expect(normaliseScope(text)).toBe(scope);
  });
});

describe("withoutConsecutiveHyphens", () => {
  it("rewrites the AVM shape so a hyphen is always followed by a letter or digit", () => {
    expect(withoutConsecutiveHyphens("^(?:[a-z0-9]|[a-z0-9][a-z0-9\\-]*[a-z0-9])$")).toBe(
      "^(?:[a-z0-9]|[a-z0-9](?:[a-z0-9]|-[a-z0-9])*)$",
    );
    // A last class that lets the name end in a hyphen is closed too.
    const rewritten = new RegExp(
      withoutConsecutiveHyphens("^(?:[a-z0-9]|[a-z0-9][a-z0-9\\-]*[a-z0-9\\-])$")!,
    );
    expect(rewritten.test("logs-archive")).toBe(true);
    expect(rewritten.test("logs--archive")).toBe(false);
    expect(rewritten.test("logs-")).toBe(false);
  });

  it("gives up on any other shape instead of guessing", () => {
    expect(withoutConsecutiveHyphens("^[a-z0-9]+$")).toBeNull();
    expect(withoutConsecutiveHyphens("^(?:[a-z]|[a-z][a-z0-9]*[a-z0-9])$")).toBeNull();
    expect(withoutConsecutiveHyphens("^(?:[a-z]|[a-z][\\-]*[a-z])$")).toBeNull();
  });
});
