// SPDX-License-Identifier: Apache-2.0
//
// The prose that quotes numbers from the data: the README's coverage table and the
// NOTICE's count of quoted sentences.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { END, renderCoverage, START, withCoverage } from "../scripts/readme.ts";
import { aws } from "../src/aws.ts";
import { azure } from "../src/azure.ts";
import { google } from "../src/google.ts";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

describe("README coverage table", () => {
  it("shows the counts of the committed rule sets (run pnpm generate:readme)", () => {
    const readme = read("../README.md");
    const table = renderCoverage(azure, google, aws);
    expect(readme.slice(readme.indexOf(START) + START.length, readme.indexOf(END)).trim()).toBe(
      table,
    );
    expect(withCoverage(readme, table)).toBe(readme);
  });

  it("counts what the reports count", () => {
    const table = renderCoverage(azure, google, aws);
    const report = (cloud: string): string => read(`../data/${cloud}/REPORT.md`);
    expect(table).toContain(
      `${Object.keys(azure.resources).length} resource types, ${/with Microsoft naming rules \| (\d+)/.exec(report("azure"))![1]} with Microsoft's`,
    );
    expect(table).toContain(
      `${/with AWS naming rules \| (\d+)/.exec(report("aws"))![1]} with AWS's naming rules`,
    );
    expect(table).toContain(
      `${/with Google naming rules \| (\d+)/.exec(report("google"))![1]} with Google's`,
    );
    expect(table).toContain(
      `${/with a Microsoft abbreviation \| (\d+)/.exec(report("azure"))![1]} with an abbreviation`,
    );
  });

  it("is only rewritten between its markers", () => {
    expect(withCoverage(`a\n${START}\nold\n${END}\nb`, "new")).toBe(`a\n${START}\nnew\n${END}\nb`);
    expect(() => withCoverage("no markers", "new")).toThrow(/needs/);
  });
});

describe("NOTICE", () => {
  it("counts the S3 sentences the curation quotes", () => {
    const curation = JSON.parse(read("../data/aws/curation.json")) as {
      resources: Record<string, { rules: { quote: string } }>;
    };
    const quote = curation.resources.aws_s3_bucket!.rules.quote;
    const sentences = quote.split(/\. (?=Bucket names )/).length;
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
    const spelled = [...words, "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen"][
      sentences
    ];
    expect(read("../NOTICE")).toContain(`Changes: ${spelled} sentences were quoted`);
  });
});
