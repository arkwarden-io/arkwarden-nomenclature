// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import { build, type Inputs } from "../scripts/azure/build.ts";
import type { AbbreviationRow, NameRuleRow } from "../scripts/azure/parse.ts";

const row = (
  label: string,
  armType: string,
  abbreviation: string,
  qualifier?: [string, string],
): AbbreviationRow => ({
  label,
  armType,
  abbreviation,
  qualifier: qualifier ? { attribute: qualifier[0], value: qualifier[1] } : null,
});

const rule = (armType: string, lengthText: string, scopeText = "resource group"): NameRuleRow => ({
  armType,
  scopeText,
  lengthText,
  charactersText: "Alphanumerics",
});

const plane = (provider: string, ...types: string[]) => ({ management_plane: { provider, types } });

function inputs(overrides: Partial<Inputs> = {}): Inputs {
  return {
    schema: {
      azurerm_storage_account: { attributes: ["name"] },
      azurerm_cognitive_account: { attributes: ["kind", "name"] },
      azurerm_lb: { attributes: ["name"] },
      azurerm_linux_virtual_machine: { attributes: ["name"] },
      azurerm_thing: { attributes: ["name"] },
    },
    aztft: {
      azurerm_storage_account: plane("Microsoft.Storage", "storageAccounts"),
      azurerm_cognitive_account: plane("Microsoft.CognitiveServices", "accounts"),
      azurerm_lb: plane("Microsoft.Network", "loadBalancers"),
      azurerm_linux_virtual_machine: plane("Microsoft.Compute", "virtualMachines"),
    },
    avm: {
      storage_account: {
        resource_type: "Microsoft.Storage/storageAccounts",
        validation_complete: true,
        regex: "^[a-z0-9]+$",
        min_length: 3,
        max_length: 24,
      },
    },
    abbreviations: [
      row("Storage account", "Microsoft.Storage/storageAccounts", "st"),
      row("Azure OpenAI", "Microsoft.CognitiveServices/accounts", "oai", ["kind", "OpenAI"]),
      row("Load balancer (internal)", "Microsoft.Network/loadBalancers", "lbi"),
      row("Load balancer (external)", "Microsoft.Network/loadBalancers", "lbe"),
      row("Virtual machine", "Microsoft.Compute/virtualMachines", "vm"),
    ],
    nameRules: [
      rule("Microsoft.Storage/storageAccounts", "3-24", "global"),
      rule("Microsoft.Compute/virtualMachines", "1-15 (Windows)<br>1-64 (Linux)"),
    ],
    curation: {},
    ...overrides,
  };
}

describe("build", () => {
  it("joins a type to Microsoft's abbreviation and rules, with the AVM pattern", () => {
    const { resources } = build(inputs());
    expect(resources.azurerm_storage_account).toEqual({
      vendor_type: "Microsoft.Storage/storageAccounts",
      name_attribute: "name",
      abbreviation: "st",
      rules: {
        min_length: 3,
        max_length: 24,
        length_text: "3-24",
        pattern: "^[a-z0-9]+$",
        allowed_characters: "Alphanumerics",
        scope: "global",
        scope_text: "global",
      },
    });
  });

  it("turns a qualified row into a variant when the type has that argument", () => {
    const { resources } = build(inputs());
    expect(resources.azurerm_cognitive_account?.abbreviation).toBeNull();
    expect(resources.azurerm_cognitive_account?.abbreviation_variants).toEqual([
      { when: { path: "kind", equals: "OpenAI" }, abbreviation: "oai" },
    ]);
  });

  it("reports the rows no Terraform type uses", () => {
    const { report } = build(
      inputs({
        abbreviations: [
          ...inputs().abbreviations,
          row("Example thing", "Microsoft.Example/things", "ex"),
          row("Curated thing", "Microsoft.Example/curated", "cu"),
        ],
        nameRules: [
          ...inputs().nameRules,
          rule("Microsoft.Example/things", "1-10"),
          rule("Microsoft.Example/things", "1-20"),
        ],
        curation: { azurerm_thing: { reason: "a reason", abbreviation_row: "Curated thing" } },
      }),
    );
    expect(report.unconsumedRows).toEqual([
      'abbreviation ex "Example thing" (Microsoft.Example/things)',
      "name rules (Microsoft.Example/things)",
    ]);
    expect(build(inputs()).report.unconsumedRows).toEqual([]);
  });

  it("reports several plain rows instead of guessing", () => {
    const { resources, report } = build(inputs());
    expect(resources.azurerm_lb?.abbreviation).toBeNull();
    expect(report.ambiguousAbbreviation).toEqual([
      'azurerm_lb (Microsoft.Network/loadBalancers): lbi "Load balancer (internal)", lbe "Load balancer (external)"',
    ]);
  });

  it("applies curation anchored to Microsoft's rows and numbers", () => {
    const { resources, report } = build(
      inputs({
        curation: {
          azurerm_lb: {
            reason: "internal when in a subnet",
            abbreviation_row: "Load balancer (external)",
            abbreviation_variants: [
              {
                when: { path: "frontend_ip_configuration.subnet_id", present: true },
                abbreviation_row: "Load balancer (internal)",
              },
            ],
          },
          azurerm_linux_virtual_machine: {
            reason: "the resource name limit",
            min_length: 1,
            max_length: 64,
          },
        },
      }),
    );
    expect(resources.azurerm_lb).toMatchObject({
      abbreviation: "lbe",
      abbreviation_variants: [{ abbreviation: "lbi" }],
      curation: "internal when in a subnet",
    });
    expect(resources.azurerm_linux_virtual_machine?.rules).toMatchObject({
      min_length: 1,
      max_length: 64,
    });
    expect(report.ambiguousAbbreviation).toEqual([]);
    expect(report.unparsedLength).toEqual([]);
  });

  it("keeps a worded length as text and reports it", () => {
    const { resources, report } = build(inputs());
    expect(resources.azurerm_linux_virtual_machine?.rules).toMatchObject({
      min_length: null,
      max_length: null,
      length_text: "1-15 (Windows). 1-64 (Linux)",
    });
    expect(report.unparsedLength).toHaveLength(1);
  });

  it("leaves an unmapped type without rules and reports it", () => {
    const { resources, report } = build(inputs());
    expect(resources.azurerm_thing).toEqual({
      vendor_type: null,
      name_attribute: "name",
      abbreviation: null,
      rules: null,
    });
    expect(report.noVendorType).toEqual(["azurerm_thing"]);
  });

  it("drops the rules when curation says the Terraform name is not the Azure name", () => {
    const { resources } = build(
      inputs({
        curation: {
          azurerm_storage_account: { reason: "not the Azure name", exclude_rules: true },
        },
      }),
    );
    expect(resources.azurerm_storage_account?.rules).toBeNull();
  });

  it("takes a curated characters text that is Microsoft's own minus a stray first character", () => {
    const { resources } = build(
      inputs({
        nameRules: [
          {
            armType: "Microsoft.Storage/storageAccounts",
            scopeText: "global",
            lengthText: "3-24",
            charactersText: "nLowercase letters and numbers.",
          },
        ],
        curation: {
          azurerm_storage_account: {
            reason: "a stray n in the page",
            allowed_characters: "Lowercase letters and numbers.",
          },
        },
      }),
    );
    expect(resources.azurerm_storage_account?.rules?.allowed_characters).toBe(
      "Lowercase letters and numbers.",
    );
  });

  it.each([
    [
      { azurerm_nope: { reason: "stale entry", abbreviation_row: "Storage account" } },
      /no such resource/,
    ],
    [
      { azurerm_lb: { reason: "a missing row", abbreviation_row: "Load balancer" } },
      /does not have/,
    ],
    [
      { azurerm_linux_virtual_machine: { reason: "made-up length", max_length: 80 } },
      /not a number Microsoft states/,
    ],
    [{ azurerm_thing: { reason: "no rules row", max_length: 10 } }, /no rules row/],
    [{ azurerm_thing: { reason: "no rules row", allowed_characters: "Letters." } }, /no rules row/],
    [
      { azurerm_storage_account: { reason: "reworded text", allowed_characters: "Only letters." } },
      /without at most its first character/,
    ],
    [
      {
        azurerm_storage_account: {
          reason: "contradiction",
          exclude_rules: true as const,
          max_length: 24,
        },
      },
      /both excludes/,
    ],
  ])("refuses curation that is not anchored to the inputs (%#)", (curation, message) => {
    expect(() => build(inputs({ curation }))).toThrow(message);
  });

  it("reports an AVM length that disagrees with Microsoft and keeps Microsoft's", () => {
    const { resources, report } = build(
      inputs({
        avm: {
          storage_account: {
            resource_type: "Microsoft.Storage/storageAccounts",
            validation_complete: true,
            regex: "^[a-z0-9]+$",
            min_length: 3,
            max_length: 63,
          },
        },
      }),
    );
    expect(resources.azurerm_storage_account?.rules?.max_length).toBe(24);
    expect(report.avmLengthDisagreement).toHaveLength(1);
  });

  it("uses no pattern when AVM variants disagree or the pattern does not compile", () => {
    const avm = (regex: string) => ({
      resource_type: "Microsoft.Storage/storageAccounts",
      validation_complete: true,
      regex,
      min_length: 3,
      max_length: 24,
    });
    const conflict = build(inputs({ avm: { a: avm("^a$"), b: avm("^b$") } }));
    expect(conflict.resources.azurerm_storage_account?.rules?.pattern).toBeNull();
    expect(conflict.report.avmPatternConflict).toHaveLength(1);

    const broken = build(inputs({ avm: { a: avm("^[a-z") } }));
    expect(broken.resources.azurerm_storage_account?.rules?.pattern).toBeNull();
    expect(broken.report.avmPatternConflict).toHaveLength(1);
  });

  describe("consecutive hyphens", () => {
    const vault = (
      regex: string,
      characters = "Alphanumerics and hyphens. Can't contain consecutive hyphens.",
    ) =>
      inputs({
        avm: {
          storage_account: {
            resource_type: "Microsoft.Storage/storageAccounts",
            validation_complete: true,
            regex,
            min_length: 3,
            max_length: 24,
          },
        },
        nameRules: [
          {
            ...rule("Microsoft.Storage/storageAccounts", "3-24", "global"),
            charactersText: characters,
          },
        ],
      });

    it("narrows the AVM pattern when Microsoft bars consecutive hyphens", () => {
      const { resources } = build(vault("^(?:[a-z]|[a-z][a-z0-9\\-]*[a-z0-9])$"));
      const re = new RegExp(resources.azurerm_storage_account!.rules!.pattern!);
      expect(re.test("kv-prod")).toBe(true);
      expect(re.test("kv--prod")).toBe(false);
      expect(re.test("kv-")).toBe(false);
    });

    it("leaves the pattern alone when Microsoft says nothing about hyphens", () => {
      const { resources } = build(
        vault("^(?:[a-z]|[a-z][a-z0-9\\-]*[a-z0-9])$", "Alphanumerics and hyphens."),
      );
      expect(resources.azurerm_storage_account?.rules?.pattern).toBe(
        "^(?:[a-z]|[a-z][a-z0-9\\-]*[a-z0-9])$",
      );
    });

    it("fails when it cannot narrow a pattern Microsoft says must", () => {
      expect(() => build(vault("^[a-z0-9-]+$"))).toThrow(/consecutive hyphens/);
    });
  });

  it("keeps no AVM pattern with a repetition inside a repetition", () => {
    const { resources, report } = build(
      inputs({
        avm: {
          storage_account: { ...inputs().avm.storage_account!, regex: "^(?:[a-z]|z([z]+)+)$" },
        },
      }),
    );
    expect(resources.azurerm_storage_account?.rules?.pattern).toBeNull();
    expect(report.avmPatternConflict).toContainEqual(
      expect.stringContaining("repetition inside a repetition"),
    );
  });

  it("keeps no AVM pattern that JavaScript and RE2 read differently", () => {
    const { resources, report } = build(
      inputs({
        avm: {
          storage_account: {
            resource_type: "Microsoft.Storage/storageAccounts",
            validation_complete: true,
            regex: "^[a-z]+\\s?$",
            min_length: 3,
            max_length: 24,
          },
        },
      }),
    );
    expect(resources.azurerm_storage_account?.rules?.pattern).toBeNull();
    expect(report.avmPatternConflict).toEqual([
      expect.stringContaining("azurerm_storage_account: the AVM pattern has"),
    ]);
  });
});
