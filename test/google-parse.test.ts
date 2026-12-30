// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import {
  parseLength,
  parseMeta,
  parseRuleText,
  plain,
  RFC1035_PATTERN,
  ruleSentences,
  sentences,
} from "../scripts/google/parse.ts";

const COMPUTE =
  "Name of the resource. Provided by the client when the resource is created.\nThe name must be 1-63 characters long, and comply withRFC1035.\nSpecifically, the name must be 1-63 characters long and match the regular\nexpression `[a-z]([-a-z0-9]*[a-z0-9])?`. The first character must be a\nlowercase letter.";

const rulesOf = (text: string) => parseRuleText(text).rules;

describe("plain and sentences", () => {
  it("unwraps links to a URL but keeps a regular expression intact", () => {
    expect(plain("See [AIP-122](https://google.aip.dev/122) now")).toBe("See AIP-122 now");
    expect(plain("match `[a-z]([-a-z0-9]*[a-z0-9])?`")).toBe("match `[a-z]([-a-z0-9]*[a-z0-9])?`");
    expect(plain("comply withRFC1035.")).toBe("comply with RFC1035.");
  });

  it("does not end a sentence inside a code span", () => {
    expect(sentences("Use `a. B` here. Then more.")).toEqual(["Use `a. B` here.", "Then more."]);
  });

  it("keeps only the sentences that state a rule", () => {
    expect(
      ruleSentences("Output only. Must contain only letters. Labels may contain letters."),
    ).toEqual(["Must contain only letters."]);
  });
});

describe("parseLength", () => {
  it.each([
    ["Must be 1-63 characters long.", 1, 63],
    ["It must be between 3 and 255 characters in length.", 3, 255],
    ["The value must be from 2 to 9 characters.", 2, 9],
    ["Must be fewer than 50 characters.", null, 49],
    ["Can be up to 40 characters.", null, 40],
    ["Max length is 64 characters.", null, 64],
    ["The maximum length is 500.", null, 500],
    ["Letters and a 63 character maximum.", null, 63],
  ])("reads %j", (sentence, min, max) => {
    expect(parseLength([sentence])).toMatchObject({ min, max, text: sentence });
  });

  it("reads nothing from a sentence without a length", () => {
    expect(parseLength(["Must contain only letters."])).toBeNull();
    expect(parseLength(["Max length: 100 bytes."])).toBeNull();
  });

  it("takes a full range next to an agreeing maximum", () => {
    expect(parseLength(["Must be 1-63 characters.", "Up to 63 characters."])).toMatchObject({
      min: 1,
      max: 63,
    });
  });

  it("reports lengths that disagree", () => {
    expect(parseLength(["Must be 1-63 characters.", "Must be 1-20 characters."])).toBe("conflict");
  });
});

describe("parseRuleText", () => {
  it("has no rules when the text states none", () => {
    expect(parseRuleText("The name of the bucket.")).toEqual({
      rules: null,
      lengthConflict: false,
    });
  });

  it("takes Google's explicit regular expression", () => {
    expect(rulesOf(COMPUTE)).toMatchObject({
      min_length: 1,
      max_length: 63,
      pattern: "^(?:[a-z]([-a-z0-9]*[a-z0-9])?)$",
      scope: "other",
    });
  });

  it("keeps a stated length next to RFC 1035", () => {
    expect(rulesOf("Must be 1-20 characters and comply with RFC1035.")).toMatchObject({
      min_length: 1,
      max_length: 20,
      pattern: RFC1035_PATTERN,
    });
  });

  it("reads RFC 1035 as Google defines it", () => {
    expect(rulesOf("Name should conform to RFC1035.")).toMatchObject({
      min_length: 1,
      max_length: 63,
      pattern: RFC1035_PATTERN,
    });
  });

  it("takes the length a bare quantified class states", () => {
    expect(rulesOf("It must match the regular expression `[a-zA-Z0-9_-]{1,63}`")).toMatchObject({
      min_length: 1,
      max_length: 63,
      pattern: "^(?:[a-zA-Z0-9_-]{1,63})$",
    });
  });

  it("widens a lone character class to a whole name", () => {
    expect(rulesOf("Up to 60 characters, and valid characters are `[a-z0-9_]`.")?.pattern).toBe(
      "^(?:[a-z0-9_]+)$",
    );
  });

  it("adds the first and last character rules to a lone character class", () => {
    expect(
      rulesOf(
        "This value may be up to 63 characters, and valid characters are `[a-z0-9-]`. The first character cannot be a number or hyphen. The last character must be a letter or a number.",
      ),
    ).toMatchObject({ max_length: 63, pattern: "^[a-z]([a-z0-9-]*[a-z0-9])?$" });
  });

  it.each([
    ["a Unicode class", "Captured by the regular expression: `[\\p{L}]+`."],
    ["a lookahead", "Must match the regular expression `(?=a)[a-z]+`."],
    ["a POSIX class", "Must match the regular expression `[\\w[:space:]]+`."],
    ["a resource path", "Must match the regular expression `projects/[a-z]+`, with hyphens."],
    ["a regex without a class", "Must match the regular expression `a-z+`, with hyphens."],
    ["a regex no name matches", "Values must match the regular expression `^a-z{0,30}[a-z\\d]$`."],
    ["a regex that does not compile", "Must match the regular expression `[a-z`."],
    ["a regex with \\s", "Must match the regular expression `^[a-z]+\\s?$`."],
    ["a regex with a bare dot", "Must match the regular expression `^[a-z]+.[a-z]+$`."],
  ])("ignores %s", (_, text) => {
    expect(rulesOf(text)?.pattern ?? null).toBeNull();
  });

  it('reads "followed by up to N"', () => {
    expect(
      rulesOf(
        "This value must start with a lowercase letter followed by up to 62 lowercase letters, numbers, or hyphens, and cannot end with a hyphen.",
      ),
    ).toMatchObject({
      min_length: 1,
      max_length: 63,
      pattern: "^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$",
    });
    expect(
      rulesOf(
        "ID must start with a lowercase letter followed by up to 9 lowercase letters, numbers, hyphens, or underscores, and cannot end with a hyphen. Must be 1-10 characters.",
      ),
    ).toMatchObject({ max_length: 10, pattern: "^[a-z]([a-z0-9_-]{0,8}[a-z0-9])?$" });
  });

  it.each([
    [
      "Must contain only lowercase letters, numbers or hyphens, with the first character a letter, the last a letter or a number, and a 63 character maximum.",
      "^[a-z]([a-z0-9-]*[a-z0-9])?$",
    ],
    [
      "Must contain only letters, numbers and hyphen, with the first character a letter, the last a letter or a number, and a 63 character maximum.",
      "^[a-zA-Z]([a-zA-Z0-9-]*[a-zA-Z0-9])?$",
    ],
    [
      "This value must be 1-63 characters long, start with a lowercase letter, contain only lowercase letters, numbers, and hyphens, and cannot end with a hyphen.",
      "^[a-z]([a-z0-9-]*[a-z0-9])?$",
    ],
    [
      "This value should be 1 to 63 characters long, contain only lowercase letters, numbers, and hyphens, and must not start with a number.",
      "^[a-z-][a-z0-9-]*$",
    ],
    [
      "Identifiers can include only letters, digits, underscores, hyphens, and periods. First character has to be alphanumeric.",
      "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$",
    ],
    [
      "Identifiers can include only letters, digits, underscores, hyphens, and periods. Bucket identifiers must start with an alphanumeric character.",
      "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$",
    ],
    [
      "This value should be 1-63 characters long, containing only letters, numbers, hyphens, and underscores, and should not start with a number.",
      "^[a-zA-Z_-][a-zA-Z0-9_-]*$",
    ],
    [
      "They must contain only alphanumeric characters and dashes. They must begin and end with an alphanumeric character.",
      "^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?$",
    ],
    [
      "* Must contain only lowercase letters, numbers, and hyphens. * Must start with a letter. * Must be between 1-40 characters. * Must end with a number or a letter.",
      "^[a-z]([a-z0-9-]*[a-z0-9])?$",
    ],
    [
      "Must contain only letters, numbers, underscores and hyphens. Must start with a letter. Must end with a number or letter.",
      "^[a-zA-Z]([a-zA-Z0-9_-]*[a-zA-Z0-9])?$",
    ],
    [
      "Must contain only lowercase letters, numbers and hyphens. It should end with a lowercase letter or digit.",
      "^[a-z0-9-]([a-z0-9-]*[a-z0-9])?$",
    ],
    [
      "It must consist of lower case alphanumeric characters or dashes. It must start and end with an alphanumeric character.",
      "^[a-z0-9]([a-z0-9-]*[a-z0-9])?$",
    ],
    [
      "This field must only contain lower case alphanumeric characters or dashes. The first and last character cannot be a dash. Max length is 64 characters.",
      "^[a-z0-9]([a-z0-9-]*[a-z0-9])?$",
    ],
    [
      "Identifiers can include only letters, digits, underscores, hyphens, and periods.",
      "^[a-zA-Z0-9_.-][a-zA-Z0-9_.-]*$",
    ],
    ["Must contain only uppercase letters (A-Z).", "^[A-Z][A-Z]*$"],
  ])("builds a pattern from %j", (text, pattern) => {
    expect(rulesOf(text)?.pattern).toBe(pattern);
  });

  it.each([
    "Must contain only letters, numbers, tildes and plus signs.",
    "Must contain only Unicode letters and numbers.",
    "Must contain only the characters.",
    // A first-character rule the parser does not read stays in words: dropping it would
    // accept names Google rejects.
    "Must contain only letters, numbers, underscore and hyphen, with the first character a letter or underscore, and a 63 character maximum.",
  ])("leaves %j in words", (text) => {
    expect(rulesOf(text)).toMatchObject({ pattern: null, allowed_characters: text });
  });

  it("drops a zero minimum and a range that runs backwards", () => {
    expect(rulesOf("This value should be 0-61 characters, with hyphens.")).toMatchObject({
      min_length: null,
      max_length: 61,
    });
    expect(rulesOf("Must be 9-3 characters, with hyphens.")).toMatchObject({
      min_length: null,
      max_length: null,
    });
  });

  it("keeps no length when two disagree", () => {
    const parsed = parseRuleText(
      "The name must be 1-63 characters long. For a PSC rule, the name must be 1-20 characters long.",
    );
    expect(parsed.lengthConflict).toBe(true);
    expect(parsed.rules).toMatchObject({ min_length: null, max_length: null, length_text: "" });
  });

  it.each([
    ["Bucket names must be globally unique, with hyphens.", "global"],
    ["Must be unique within the project and location, with hyphens.", "region"],
    ["Unique per-project per-location, letters only.", "region"],
    ["It is unique within a project, and has 6-30 characters.", "project"],
    ["It must be unique within a location and match the regular expression `[a-z]+`.", "region"],
    ["It must be unique within a KeyRing and match the regular expression `[a-z]+`.", "parent"],
  ])("reads the scope of %j", (text, scope) => {
    expect(rulesOf(text)).toMatchObject({ scope, scope_text: expect.any(String) });
  });
});

describe("vendor expressions that can backtrack without limit", () => {
  it("keeps no expression with a repetition inside a repetition", () => {
    expect(
      rulesOf("Must match the regular expression `[a-z]|z([z]+)+`.")?.pattern ?? null,
    ).toBeNull();
  });
});

describe("parseMeta", () => {
  it("reads the API a resource calls, quoted or not", () => {
    expect(
      parseMeta(
        "resource: 'google_storage_bucket'\napi_service_name: 'storage.googleapis.com'\napi_version: 'v1'\napi_resource_type_kind: 'Bucket'\n",
      ),
    ).toEqual({
      resource: "google_storage_bucket",
      meta: { service: "storage.googleapis.com", version: "v1", kind: "Bucket" },
    });
  });

  it("has no API when the file names none", () => {
    expect(parseMeta("resource: google_thing\n")).toEqual({ resource: "google_thing", meta: null });
  });

  it("fails on a file without a resource", () => {
    expect(() => parseMeta("api_version: v1\n")).toThrow(/names no resource/);
  });
});
