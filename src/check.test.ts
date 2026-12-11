// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import {
  abbreviationFor,
  checkName,
  conditionHolds,
  MAX_PATTERN_INPUT,
  MAX_SHOWN_NAME,
  UNBOUNDED_LENGTH,
} from "./check.ts";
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

describe("checkName messages", () => {
  const messages = (name: string): string[] => checkName(storage, name)!.map((v) => v.message);

  it("cuts a long name down instead of repeating all of it", () => {
    const [message] = messages("a".repeat(5_000_000));
    expect(message).toBe(
      `"${"a".repeat(MAX_SHOWN_NAME)}…" has 5000000 characters; the maximum is 24.`,
    );
  });

  it("keeps a name of exactly the shown length whole", () => {
    expect(messages("A".repeat(MAX_SHOWN_NAME))[0]).toContain(`"${"A".repeat(MAX_SHOWN_NAME)}"`);
  });

  it("replaces control characters and backticks so a name cannot break the Markdown around it", () => {
    const [message] = messages("St```\n@x\u0000\u2028-");
    expect(message).toContain("\"St'''\uFFFD@x\uFFFD\uFFFD-\"");
    expect(message).not.toMatch(/[`\n\p{Cc}\u2028]/u);
  });

  it("cuts by characters, not UTF-16 units", () => {
    const [message] = messages("😀".repeat(MAX_SHOWN_NAME + 1));
    expect(message).toContain(`"${"😀".repeat(MAX_SHOWN_NAME)}…"`);
  });
});

describe("checkName", () => {
  it("accepts a valid name", () => {
    expect(checkName(storage, "stappprodweu001")).toEqual([]);
  });

  it("reports every broken rule", () => {
    expect(checkName(storage, "St")!.map((v) => v.code)).toEqual(["too_short", "characters"]);
    // A name over the maximum is not run through the pattern.
    expect(checkName(storage, "st-app-production-westeurope-001")!.map((v) => v.code)).toEqual([
      "too_long",
    ]);
    expect(checkName(storage, "St-")!.map((v) => v.code)).toEqual(["characters"]);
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
      rules: { ...storage.rules!, min_length: 1, max_length: null, pattern: null },
    };
    expect(checkName(entry, "ANY thing")).toEqual([]);
    expect(checkName(entry, "")!.map((v) => v.code)).toEqual(["too_short"]);
  });

  it("returns null when the rules state nothing a name can be checked against", () => {
    // Words only: the entry carries a scope or a description, no length, pattern or affix.
    const words: ResourceEntry = {
      ...storage,
      rules: {
        ...storage.rules!,
        min_length: null,
        max_length: null,
        pattern: null,
        allowed_characters: "Letters, then anything.",
      },
    };
    expect(checkName(words, "ANY thing")).toBeNull();
    expect(
      checkName({ ...words, rules: { ...words.rules!, forbidden_prefixes: [] } }, "x"),
    ).toBeNull();
  });

  it("reads a maximum at the 32-bit limit as no maximum", () => {
    const only: ResourceEntry = {
      ...storage,
      rules: {
        ...storage.rules!,
        min_length: null,
        max_length: UNBOUNDED_LENGTH,
        pattern: null,
      },
    };
    expect(checkName(only, "anything")).toBeNull();
    expect(
      checkName({ ...only, rules: { ...only.rules!, max_length: UNBOUNDED_LENGTH + 1 } }, "x"),
    ).toBeNull();
    // Beside a rule that does count, it adds nothing and takes nothing away.
    const withPattern: ResourceEntry = { ...only, rules: { ...only.rules!, pattern: "^[a-z]+$" } };
    expect(checkName(withPattern, "abc")).toEqual([]);
    expect(checkName(withPattern, "ABC")!.map((v) => v.code)).toEqual(["characters"]);
    // One below it is a rule.
    const below: ResourceEntry = {
      ...only,
      rules: { ...only.rules!, max_length: UNBOUNDED_LENGTH - 1 },
    };
    expect(checkName(below, "anything")).toEqual([]);
  });

  it("counts a reserved affix alone as a rule", () => {
    const entry: ResourceEntry = {
      ...storage,
      rules: {
        ...storage.rules!,
        min_length: null,
        max_length: null,
        pattern: null,
        forbidden_suffixes: ["-x"],
      },
    };
    expect(checkName(entry, "a-x")!.map((v) => v.code)).toEqual(["reserved"]);
    expect(checkName(entry, "a")).toEqual([]);
  });
});

describe("checkName on hostile input", () => {
  const quadratic: ResourceEntry = {
    ...storage,
    rules: {
      ...storage.rules!,
      min_length: null,
      max_length: null,
      pattern: "^.*a.*$",
    },
  };

  it("does not run the pattern on a name over the maximum", () => {
    const entry: ResourceEntry = { ...quadratic, rules: { ...quadratic.rules!, max_length: 10 } };
    const start = performance.now();
    const found = checkName(entry, `${"b".repeat(60000)}\n`);
    expect(performance.now() - start).toBeLessThan(250);
    expect(found!.map((v) => v.code)).toEqual(["too_long"]);
  });

  it("does not run the pattern on a name over the cap, and says it could not tell", () => {
    const start = performance.now();
    expect(checkName(quadratic, `${"b".repeat(MAX_PATTERN_INPUT + 1)}\n`)).toBeNull();
    expect(performance.now() - start).toBeLessThan(250);
    expect(checkName(quadratic, "b".repeat(MAX_PATTERN_INPUT))!.map((v) => v.code)).toEqual([
      "characters",
    ]);
  });

  it("still reports what it can see of a name over the cap", () => {
    const entry: ResourceEntry = {
      ...quadratic,
      rules: { ...quadratic.rules!, forbidden_suffixes: ["!"] },
    };
    expect(checkName(entry, `${"b".repeat(MAX_PATTERN_INPUT + 1)}!`)!.map((v) => v.code)).toEqual([
      "reserved",
    ]);
  });
});

describe("checkName reserved affixes", () => {
  const bucket: ResourceEntry = {
    ...storage,
    rules: {
      ...storage.rules!,
      pattern: "^[a-z0-9-]+$",
      forbidden_prefixes: ["xn--", "sthree-"],
      forbidden_suffixes: ["-s3alias"],
    },
  };

  it("reports a reserved prefix and a reserved suffix, naming them", () => {
    expect(checkName(bucket, "xn--logs")).toEqual([
      { code: "reserved", message: '"xn--logs" starts with "xn--", a prefix the vendor reserves.' },
    ]);
    expect(checkName(bucket, "logs-s3alias")).toEqual([
      {
        code: "reserved",
        message: '"logs-s3alias" ends with "-s3alias", a suffix the vendor reserves.',
      },
    ]);
  });

  it("accepts a name that only contains the affix elsewhere", () => {
    expect(checkName(bucket, "my-xn--logs-s3alias-x")).toEqual([]);
  });

  it("compares exactly unless the vendor says names are case-insensitive", () => {
    const mixed: ResourceEntry = { ...bucket, rules: { ...bucket.rules!, pattern: null } };
    expect(checkName(mixed, "XN--logs")).toEqual([]);
    const insensitive: ResourceEntry = {
      ...bucket,
      rules: { ...bucket.rules!, pattern: null, affixes_case_insensitive: true },
    };
    expect(checkName(insensitive, "XN--logs")!.map((v) => v.code)).toEqual(["reserved"]);
    expect(checkName(insensitive, "Logs-S3Alias")!.map((v) => v.code)).toEqual(["reserved"]);
  });

  it("reports every reserved affix and combines with the other rules", () => {
    expect(checkName(bucket, "sthree-X-s3alias")!.map((v) => v.code)).toEqual([
      "characters",
      "reserved",
      "reserved",
    ]);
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
