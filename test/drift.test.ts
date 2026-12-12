// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type GetJson,
  type Input,
  isCurrent,
  missingFrom,
  quotesFor,
  type Sources,
  unlistedPages,
  words,
} from "../scripts/drift.ts";

const input: Input = { repository: "o/r", commit: "aaa", path: "p" };

const compare =
  (status: string): GetJson =>
  async <T>(url: string): Promise<T> => {
    expect(url).toBe("https://api.github.com/repos/o/r/compare/aaa...bbb");
    return { status } as T;
  };

describe("isCurrent", () => {
  it("is current without asking GitHub when the pin is the latest commit", async () => {
    const never: GetJson = async () => {
      throw new Error("no request expected");
    };
    expect(await isCurrent(input, "aaa", never)).toBe(true);
  });

  it.each([
    ["ahead", false],
    ["diverged", false],
    ["behind", true],
    ["identical", true],
  ])("reads the compare status %s", async (status, current) => {
    expect(await isCurrent(input, "bbb", compare(status))).toBe(current);
  });
});

describe("words", () => {
  it("drops markup and code marks and collapses whitespace", () => {
    expect(
      words("<p>Names  are <code>a-z</code>\n and <b>1</b>&nbsp;digit &amp; <em>more</em>.</p>"),
    ).toBe("Names are a-z and 1 digit & more.");
    expect(words("fldr-<var>environment</var> `x` *y*")).toBe("fldr-environment x y");
    expect(words("a &quot;b&quot; &#39;c&#39;")).toBe("a \"b\" 'c'");
  });
});

describe("missingFrom", () => {
  it("returns the quotes the page no longer says", () => {
    const page = "<p>Names must be <b>unique</b>.</p> <p>They start with a letter.</p>";
    expect(missingFrom(page, ["Names must be unique.", "They end with a digit."])).toEqual([
      "They end with a digit.",
    ]);
  });
});

describe("quotes and pages of a rule set", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "drift-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const curation = {
    resources: {
      a: { rules: { page: "bucket-names", quote: "First rule. Second rule." } },
      b: { rules: { member: "m#x", quote: "From a model." } },
      c: { rules: { page: "other-page", quote: "Elsewhere." } },
      d: {},
    },
  };

  it("splits a page's curated quotes into sentences and ignores other pages and members", () => {
    writeFileSync(join(dir, "curation.json"), JSON.stringify(curation));
    expect(quotesFor(dir, "bucket-names")).toEqual(["First rule.", "Second rule."]);
    expect(quotesFor(dir, "missing")).toEqual([]);
  });

  it("adds the abbreviation table's conventions without their placeholders", () => {
    writeFileSync(
      join(dir, "abbreviations.json"),
      JSON.stringify({ page: "blueprint", rows: [{ convention: "fldr-{environment}" }] }),
    );
    expect(quotesFor(dir, "blueprint")).toEqual(["fldr-"]);
    expect(quotesFor(dir, "other")).toEqual([]);
  });

  it("has no quotes in a folder with neither file", () => {
    expect(quotesFor(dir, "bucket-names")).toEqual([]);
    expect(unlistedPages(dir, {})).toEqual([]);
  });

  it("lists a cited page that sources.json does not list, so its quotes are never skipped", () => {
    writeFileSync(join(dir, "curation.json"), JSON.stringify(curation));
    const sources: Pick<Sources, "pages"> = { pages: { "bucket-names": { url: "https://x" } } };
    expect(unlistedPages(dir, sources)).toEqual(["other-page"]);
    expect(unlistedPages(dir, {})).toEqual(["bucket-names", "other-page"]);
    expect(
      unlistedPages(dir, {
        pages: { "bucket-names": { url: "u" }, "other-page": { url: "u" } },
      }),
    ).toEqual([]);
  });
});

describe("the committed rule sets", () => {
  const data = fileURLToPath(new URL("../data/", import.meta.url));

  it.each(readdirSync(data))("list every page their curation cites (%s)", (cloud) => {
    const dir = join(data, cloud);
    const sources = JSON.parse(readFileSync(join(dir, "sources.json"), "utf8")) as Sources;
    expect(unlistedPages(dir, sources)).toEqual([]);
  });

  // The generators run `terraform init -lockfile=readonly` with this file, so a provider
  // binary is installed only when its hash is listed here.
  it.each(readdirSync(data))("lock the pinned provider with hashes (%s)", (cloud) => {
    const dir = join(data, cloud);
    const { provider } = JSON.parse(readFileSync(join(dir, "sources.json"), "utf8")) as Sources;
    const lock = readFileSync(join(dir, ".terraform.lock.hcl"), "utf8");
    const blocks = [...lock.matchAll(/^provider "([^"]+)" \{([\s\S]*?)^\}/gm)];
    expect(blocks.map((b) => b[1])).toEqual([`registry.terraform.io/${provider.source}`]);
    const body = blocks[0]![2]!;
    expect(body).toMatch(new RegExp(`^\\s*version\\s*=\\s*"${provider.version}"$`, "m"));
    expect(body).toMatch(new RegExp(`^\\s*constraints\\s*=\\s*"${provider.version}"$`, "m"));
    // h1: one per platform locked (Linux for CI, macOS and Windows for contributors).
    expect(body.match(/"h1:/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(body).toMatch(/"zh:[0-9a-f]{64}"/);
  });

  it("has data folders to check", () => {
    mkdirSync(data, { recursive: true });
    expect(readdirSync(data).length).toBeGreaterThan(0);
  });
});
