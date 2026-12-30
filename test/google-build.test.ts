// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import {
  type AbbreviationRow,
  build,
  type CurationEntry,
  createId,
  type DiscoveryDocument,
  type Inputs,
  schemaFor,
} from "../scripts/google/build.ts";
import { renderReport } from "../scripts/google/report.ts";
import type { RuleSet } from "../src/types.ts";

const RFC =
  "The name must be 1-63 characters long, and match the regular expression `[a-z]([-a-z0-9]*[a-z0-9])?`.";

const compute: DiscoveryDocument = {
  schemas: {
    Network: { properties: { name: { description: RFC } } },
    Router: { properties: { name: { description: RFC } } },
    Thing: { properties: { name: { description: "The thing's name." } } },
    FirewallPolicy: {
      properties: {
        name: { description: "Output only numeric ID." },
        shortName: { description: RFC },
      },
    },
  },
  resources: {
    networks: {
      methods: { insert: { httpMethod: "POST", request: { $ref: "Network" } } },
    },
    routers: {
      methods: {
        insert: {
          httpMethod: "POST",
          request: { $ref: "Router" },
          parameters: { project: { location: "path" } },
        },
        create: { httpMethod: "POST", request: { $ref: "CreateRouterRequest" } },
      },
    },
  },
};

const run: DiscoveryDocument = {
  schemas: {
    GoogleCloudRunV2Service: {
      properties: { name: { description: "Identifier. Format: projects/x/services/y" } },
    },
    Job: { properties: { name: { description: "Output only." } } },
  },
  resources: {
    projects: {
      resources: {
        services: {
          methods: {
            create: {
              httpMethod: "POST",
              request: { $ref: "GoogleCloudRunV2Service" },
              parameters: {
                serviceId: {
                  location: "query",
                  description: "It must begin with letter; must contain fewer than 50 characters.",
                },
                requestId: { location: "query", description: "A request ID, 1-36 characters." },
                validateOnly: { location: "query" },
                otherId: { location: "query" },
              },
            },
            get: { httpMethod: "GET" },
          },
        },
      },
    },
  },
};

const iam: DiscoveryDocument = {
  schemas: {
    ServiceAccount: { properties: {} },
    CreateServiceAccountRequest: {
      properties: {
        serviceAccount: {},
        legacyId: {},
        accountId: {
          description:
            "It is unique within a project, must be 6-30 characters long, and match the regular expression `[a-z]([-a-z0-9]*[a-z0-9])`.",
        },
      },
    },
  },
  resources: {
    projects: {
      resources: {
        serviceAccounts: {
          methods: {
            create: { httpMethod: "POST", request: { $ref: "CreateServiceAccountRequest" } },
            createKey: { httpMethod: "POST", request: { $ref: "CreateServiceAccountKeyRequest" } },
            createLegacy: { httpMethod: "POST", request: { $ref: "CreateServiceAccountRequest" } },
          },
        },
      },
    },
  },
};

const row = (label: string, abbreviation: string, vendorTypes: string[]): AbbreviationRow => ({
  label,
  convention: `${abbreviation}-description`,
  abbreviation,
  vendor_types: vendorTypes,
  reason: "a reason",
});

function inputs(overrides: Partial<Inputs> = {}): Inputs {
  return {
    schema: {
      google_compute_network: { attributes: ["name", "project"] },
      google_compute_router: { attributes: ["name", "network"] },
      google_compute_router_nat: { attributes: ["name", "router"] },
      google_compute_firewall_policy: { attributes: ["parent", "short_name"] },
      google_compute_thing: { attributes: ["name"] },
      google_cloud_run_v2_service: { attributes: ["location", "name"] },
      google_cloud_run_v2_job: { attributes: ["name"] },
      google_service_account: { attributes: ["account_id", "display_name"] },
      google_storage_bucket: { attributes: ["location", "name"] },
      google_unmapped: { attributes: ["name"] },
      google_gone: { attributes: ["name"] },
      google_project_iam_member: { attributes: ["member", "role"] },
    },
    meta: {
      google_compute_network: { service: "compute.googleapis.com", version: "v1", kind: "Network" },
      google_compute_router: { service: "compute.googleapis.com", version: "v1", kind: "Router" },
      google_compute_router_nat: {
        service: "compute.googleapis.com",
        version: "v1",
        kind: "Router",
      },
      google_compute_firewall_policy: {
        service: "compute.googleapis.com",
        version: "v1",
        kind: "FirewallPolicy",
      },
      google_compute_thing: { service: "compute.googleapis.com", version: "v1", kind: "Thing" },
      google_cloud_run_v2_service: {
        service: "run.googleapis.com",
        version: "v2",
        kind: "Service",
      },
      google_cloud_run_v2_job: { service: "run.googleapis.com", version: "v2", kind: "Absent" },
      google_service_account: {
        service: "iam.googleapis.com",
        version: "v1",
        kind: "ServiceAccount",
      },
      google_storage_bucket: { service: "storage.googleapis.com", version: "v2", kind: "Bucket" },
    },
    discovery: {
      "compute.googleapis.com/v1": compute,
      "run.googleapis.com/v2": run,
      "iam.googleapis.com/v1": iam,
      "storage.googleapis.com/v2": null,
    },
    abbreviations: [
      row("VPC network", "vpc", ["compute.googleapis.com/Network"]),
      row("Cloud Router", "cr", ["compute.googleapis.com/Router"]),
      row("Firewall policies", "fw", ["compute.googleapis.com/FirewallPolicy"]),
      row("Service account", "sa", ["iam.googleapis.com/ServiceAccount"]),
      row("Group", "grp", []),
    ],
    pages: ["bucket-names"],
    curation: {
      google_compute_firewall_policy: {
        reason: "short_name is the name",
        name_attribute: "short_name",
      },
      google_storage_bucket: {
        reason: "the docs page states the rules",
        abbreviation_row: null,
        rules: {
          page: "bucket-names",
          quote: "Bucket names must contain 3-63 characters.",
          min_length: 3,
          max_length: 63,
          pattern: "^[a-z0-9._-]+$",
          scope: "global",
        },
      },
    },
    ...overrides,
  };
}

describe("schemaFor and createId", () => {
  it("finds the kind or its single Google…V2 spelling", () => {
    expect(schemaFor(compute, "Network")).toBe("Network");
    expect(schemaFor(run, "Service")).toBe("GoogleCloudRunV2Service");
    expect(schemaFor(run, "Absent")).toBeNull();
    expect(schemaFor({}, "Network")).toBeNull();
  });

  it("takes the ID a create call names, not the request or container IDs", () => {
    expect(createId(run, "GoogleCloudRunV2Service", "Service").map((f) => f.name)).toEqual([
      "serviceId",
    ]);
    expect(createId(iam, "ServiceAccount", "ServiceAccount").map((f) => f.name)).toEqual([
      "legacyId",
      "accountId",
    ]);
    expect(createId(compute, "Network", "Network")).toEqual([]);
  });
});

describe("build", () => {
  const { resources, report } = build(inputs());

  it("joins Google's rules and the blueprint abbreviation", () => {
    expect(resources.google_compute_network).toEqual({
      vendor_type: "compute.googleapis.com/Network",
      name_attribute: "name",
      abbreviation: "vpc",
      rules: expect.objectContaining({ min_length: 1, max_length: 63 }),
    });
  });

  it("reads the create call's ID and its argument", () => {
    expect(resources.google_cloud_run_v2_service).toMatchObject({
      name_attribute: "name",
      rules: { max_length: 49, pattern: null },
    });
    expect(resources.google_service_account).toMatchObject({
      name_attribute: "account_id",
      abbreviation: "sa",
      rules: { min_length: 6, max_length: 30, scope: "project" },
    });
    expect(report.wordsOnly).toEqual([expect.stringContaining("google_cloud_run_v2_service")]);
  });

  it("follows curation to another argument and a docs page", () => {
    expect(resources.google_compute_firewall_policy).toMatchObject({
      name_attribute: "short_name",
      abbreviation: "fw",
      rules: { max_length: 63 },
      curation: "short_name is the name",
    });
    expect(resources.google_storage_bucket).toMatchObject({
      abbreviation: null,
      rules: { min_length: 3, max_length: 63, scope: "global", pattern: "^[a-z0-9._-]+$" },
    });
  });

  it("gives a part of another type's resource neither rules nor abbreviation", () => {
    expect(resources.google_compute_router_nat).toMatchObject({ abbreviation: null, rules: null });
    expect(report.subResource).toEqual([
      "google_compute_router_nat (part of google_compute_router)",
    ]);
  });

  it("reports what it could not settle", () => {
    expect(report.noMeta).toEqual(["google_gone", "google_unmapped"]);
    expect(report.noDiscovery).toEqual(["google_storage_bucket (storage.googleapis.com/v2)"]);
    expect(report.noSchema).toEqual(["google_cloud_run_v2_job (run.googleapis.com Absent)"]);
    expect(report.noRuleText).toEqual(["google_compute_thing"]);
    expect(resources.google_project_iam_member).toBeUndefined();
  });

  it("marks a curated type that creates its resource itself", () => {
    const { resources: r } = build(
      inputs({
        curation: {
          ...inputs().curation,
          google_compute_router_nat: { reason: "it is the router", own_resource: true },
        },
      }),
    );
    expect(r.google_compute_router_nat).toMatchObject({
      abbreviation: "cr",
      rules: { max_length: 63 },
    });
  });

  it("names a discovery schema and quotes Google's own words", () => {
    const { resources: r } = build(
      inputs({
        curation: {
          ...inputs().curation,
          google_cloud_run_v2_job: {
            reason: "the kind is spelled differently",
            discovery_schema: "Job",
            exclude_rules: true,
          },
          google_compute_thing: {
            reason: "Google's words",
            abbreviation_row: "VPC network",
            rules: { quote: "The thing's name." },
          },
        },
      }),
    );
    expect(r.google_cloud_run_v2_job?.rules).toBeNull();
    expect(r.google_compute_thing).toMatchObject({
      abbreviation: "vpc",
      rules: { min_length: null, pattern: null, scope: "other" },
    });
  });

  it.each<[string, Record<string, CurationEntry>, RegExp]>([
    [
      "an unknown type",
      { google_nope: { reason: "nope nope", exclude_rules: true } },
      /no such resource/,
    ],
    [
      "a missing argument",
      { google_compute_network: { reason: "no such arg", name_attribute: "nope" } },
      /not an argument/,
    ],
    [
      "a type without a name",
      { google_project_iam_member: { reason: "no name here", exclude_rules: true } },
      /no name argument/,
    ],
    [
      "an unknown schema",
      { google_compute_network: { reason: "bad schema", discovery_schema: "Nope" } },
      /not in the document/,
    ],
    [
      "an unknown row",
      { google_compute_network: { reason: "bad row", abbreviation_row: "Nope" } },
      /does not have/,
    ],
    [
      "an unlisted page",
      { google_compute_network: { reason: "bad page", rules: { quote: "x 1", page: "nope" } } },
      /does not list/,
    ],
    [
      "a quote Google does not say",
      { google_compute_network: { reason: "bad quote", rules: { quote: "Made up 1-2." } } },
      /not in Google's description/,
    ],
    [
      "a number the quote does not state",
      {
        google_compute_network: {
          reason: "bad number",
          rules: { quote: "The name must be 1-63 characters long", max_length: 64 },
        },
      },
      /not a number the quote states/,
    ],
    [
      "a pattern with a repetition inside a repetition",
      {
        google_compute_network: {
          reason: "slow pattern",
          rules: { quote: "The name must be 1-63 characters long", pattern: "^z([z]+)+$" },
        },
      },
      /repetition inside a repetition/,
    ],
    [
      "a pattern that does not compile",
      {
        google_compute_network: {
          reason: "bad pattern",
          rules: { quote: "The name must be 1-63 characters long", pattern: "[" },
        },
      },
      /does not compile/,
    ],
    [
      "rules on an excluded type",
      {
        google_compute_network: {
          reason: "contradiction",
          exclude_rules: true,
          rules: { quote: "The name must be 1-63 characters long" },
        },
      },
      /both excludes/,
    ],
    [
      "rules on a part of another resource",
      {
        google_compute_router_nat: {
          reason: "a nat rule",
          rules: { quote: "The name must be 1-63 characters long" },
        },
      },
      /part of google_compute_router/,
    ],
  ])("fails on %s in curation", (_, curation, message) => {
    expect(() => build(inputs({ curation }))).toThrow(message);
  });

  it.each([
    [
      "a prefix that is not the abbreviation",
      [{ ...row("X", "x", []), convention: "y-z" }],
      /not the prefix/,
    ],
    ["an unknown API resource", [row("X", "x", ["nope.googleapis.com/X"])], /no provider resource/],
    [
      "two rows for one resource",
      [
        row("A", "a", ["compute.googleapis.com/Network"]),
        row("B", "b", ["compute.googleapis.com/Network"]),
      ],
      /several blueprint rows/,
    ],
    [
      "a row that reaches no named type",
      [row("Thing", "th", ["compute.googleapis.com/Thing"])],
      /reaches no resource type/,
    ],
  ])("fails on %s in the blueprint table", (_, abbreviations, message) => {
    const schema = { ...inputs().schema };
    if (String(message) === String(/reaches no resource type/)) delete schema.google_compute_thing;
    expect(() => build(inputs({ abbreviations, schema }))).toThrow(message);
  });
});

describe("renderReport", () => {
  it("renders the coverage and every open section", () => {
    const { resources, report } = build(inputs());
    const ruleSet: RuleSet = {
      cloud: "google",
      provider: { source: "hashicorp/google", version: "8.12.0" },
      sources: [],
      resources,
    };
    const md = renderReport(ruleSet, { ...report, lengthConflict: [] });
    expect(md).toContain("`hashicorp/google` 8.12.0");
    expect(md).toContain("| Resource types with a name argument | 11 |");
    expect(md).toContain("| … with a blueprint abbreviation | 4 |");
    expect(md).toContain("## Lengths that disagree\n\nNone.");
    expect(md).toContain("## Part of another type's resource (1)");
    expect(md).toContain("- google_compute_router_nat (part of google_compute_router)");
  });
});
