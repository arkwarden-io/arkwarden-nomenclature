// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import { abbreviationFor, checkName, conditionHolds } from "./check.ts";
import type { ResourceEntry } from "./types.ts";

const storage: ResourceEntry = {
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
};

describe("checkName", () => {
  it("accepts a valid name", () => {
    expect(checkName(storage, "stappprodweu001")).toEqual([]);
  });

  it("reports every broken rule", () => {
    expect(checkName(storage, "St")!.map((v) => v.code)).toEqual(["too_short", "characters"]);
    expect(checkName(storage, "st-app-production-westeurope-001")!.map((v) => v.code)).toEqual([
      "too_long",
      "characters",
    ]);
  });

  it("counts characters, not UTF-16 code units", () => {
    const entry: ResourceEntry = {
      ...storage,
      rules: { ...storage.rules!, pattern: null, max_length: 3 },
    };
    expect(checkName(entry, "a😀b")).toEqual([]);
  });

  it("returns null, not an empty list, when there are no rules", () => {
    expect(checkName({ ...storage, rules: null }, "anything")).toBeNull();
  });

  it("checks only the parts of the rules that are known", () => {
    const entry: ResourceEntry = {
      ...storage,
      rules: { ...storage.rules!, min_length: null, max_length: null, pattern: null },
    };
    expect(checkName(entry, "ANY thing")).toEqual([]);
  });
});

describe("abbreviationFor", () => {
  const lb: ResourceEntry = {
    vendor_type: "Microsoft.Network/loadBalancers",
    name_attribute: "name",
    abbreviation: "lbe",
    abbreviation_variants: [
      { when: { path: "frontend_ip_configuration.subnet_id", present: true }, abbreviation: "lbi" },
    ],
    rules: null,
  };

  it("uses the default when no variant holds", () => {
    expect(abbreviationFor(lb)).toBe("lbe");
    expect(
      abbreviationFor(lb, { frontend_ip_configuration: [{ public_ip_address_id: "x" }] }),
    ).toBe("lbe");
  });

  it("uses the first variant that holds, looking inside nested blocks", () => {
    expect(
      abbreviationFor(lb, {
        frontend_ip_configuration: [
          { public_ip_address_id: "x" },
          { subnet_id: "/subscriptions/s" },
        ],
      }),
    ).toBe("lbi");
  });
});

describe("conditionHolds", () => {
  it("compares values exactly", () => {
    const when = { path: "kind", equals: "OpenAI" };
    expect(conditionHolds(when, { kind: "OpenAI" })).toBe(true);
    expect(conditionHolds(when, { kind: "openai" })).toBe(false);
    expect(conditionHolds(when, {})).toBe(false);
  });

  it("treats null and empty strings as absent", () => {
    const when = { path: "os_type", present: true as const };
    expect(conditionHolds(when, { os_type: "Linux" })).toBe(true);
    expect(conditionHolds(when, { os_type: null })).toBe(false);
    expect(conditionHolds(when, { os_type: "" })).toBe(false);
  });

  it("does not descend through scalars", () => {
    expect(conditionHolds({ path: "capabilities.name", equals: "x" }, { capabilities: "x" })).toBe(
      false,
    );
  });
});
