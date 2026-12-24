// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import {
  build,
  type CurationEntry,
  type CurationRules,
  type Inputs,
  NAME_TAG,
  ownNameAttribute,
  uncitedModels,
} from "../scripts/aws/build.ts";
import type { Model } from "../scripts/aws/parse.ts";
import { renderReport } from "../scripts/aws/report.ts";
import type { RuleSet } from "../src/types.ts";

const SQS_DOC =
  "<p>The name of the new queue. A queue name can have up to 80 characters. Valid values: alphanumeric characters, hyphens (<code>-</code>), and underscores (<code>_</code>).</p>";

const models: Record<string, Model> = {
  "models/x.json": {
    shapes: {
      "com.amazonaws.x#Service": {
        type: "service",
        traits: { "aws.api#service": { sdkId: "X" } },
      },
      "com.amazonaws.x#QueueName": {
        type: "string",
        traits: { "smithy.api#length": { min: 1, max: 80 }, "smithy.api#pattern": "^[a-z-]+$" },
      },
      "com.amazonaws.x#FunctionName": {
        type: "string",
        traits: { "smithy.api#length": { min: 1, max: 140 }, "smithy.api#pattern": "^[a-z-]+$" },
      },
      "com.amazonaws.x#Path": { type: "string", traits: { "smithy.api#pattern": "^/.+$" } },
      "com.amazonaws.x#Wide": { type: "string", traits: { "smithy.api#pattern": "^(?s).+$" } },
      "com.amazonaws.x#Bounded": { type: "string", traits: { "smithy.api#length": { max: 64 } } },
      "com.amazonaws.x#String": { type: "string" },
      "com.amazonaws.x#ProjectName": {
        type: "string",
        traits: {
          "smithy.api#length": { min: 2, max: 150 },
          "smithy.api#pattern": "^[A-Za-z0-9][A-Za-z0-9_-]{1,149}$",
        },
      },
      "com.amazonaws.x#SlowName": {
        type: "string",
        traits: {
          "smithy.api#length": { max: 30 },
          "smithy.api#pattern": "^[a-z](-?[a-z0-9]+)*$",
        },
      },
      "com.amazonaws.x#ArnLike": {
        type: "string",
        traits: { "smithy.api#length": { max: 100 }, "smithy.api#pattern": "^arn:.+$" },
      },
      "com.amazonaws.x#AnyText": { type: "string", traits: { "smithy.api#pattern": "\\S" } },
      "com.amazonaws.x#Count": { type: "integer" },
      "com.amazonaws.x#CreateProjectInput": {
        type: "structure",
        members: {
          name: {
            target: "com.amazonaws.x#ProjectName",
            traits: { "smithy.api#documentation": "<p>Up to 150 characters.</p>" },
          },
          queue: {
            target: "com.amazonaws.x#QueueName",
            traits: { "smithy.api#documentation": "<p>Up to 80 characters.</p>" },
          },
          slow: { target: "com.amazonaws.x#SlowName" },
          arn: { target: "com.amazonaws.x#ArnLike" },
          anything: { target: "com.amazonaws.x#AnyText" },
          bare: { target: "com.amazonaws.x#String" },
          count: { target: "com.amazonaws.x#Count" },
          sized: {
            target: "com.amazonaws.x#String",
            traits: { "smithy.api#length": { min: 1, max: 20 } },
          },
          shortened: {
            target: "com.amazonaws.x#ProjectName",
            traits: { "smithy.api#length": { min: 3, max: 40 } },
          },
        },
      } as Model["shapes"][string],
      "com.amazonaws.x#CreateQueueRequest": {
        type: "structure",
        members: { QueueName: { traits: { "smithy.api#documentation": SQS_DOC } } },
      } as Model["shapes"][string],
    },
  },
  "models/nameless.json": {
    shapes: {
      "com.amazonaws.n#Thing": { type: "string", traits: { "smithy.api#length": { max: 9 } } },
      "com.amazonaws.n#CreateThing": {
        type: "structure",
        members: { Name: { traits: { "smithy.api#documentation": "Up to 9 letters." } } },
      } as Model["shapes"][string],
    },
  },
};

const schema = (attributes: string[]): { attributes: string[] } => ({ attributes });

function inputs(curation: Record<string, CurationEntry> = {}, extra: Partial<Inputs> = {}): Inputs {
  return {
    schema: {
      aws_queue: schema(["name", "tags"]),
      aws_lambda_function: schema(["function_name", "role"]),
      aws_lambda_permission: schema(["function_name", "statement_id"]),
      aws_instance: schema(["ami", "tags"]),
      aws_route: schema(["route_table_id"]),
      aws_path_thing: schema(["name"]),
      aws_wide_thing: schema(["name"]),
      aws_bounded_thing: schema(["name"]),
      aws_plain_thing: schema(["name"]),
      aws_unmapped_thing: schema(["name"]),
      aws_lost_thing: schema(["name"]),
      aws_other_thing: schema(["name"]),
    },
    mappings: {
      aws_queue: [{ model: "models/x.json", attributes: { name: "QueueName" } }],
      aws_lambda_function: [
        { model: "models/x.json", attributes: { role: "RoleArn" } },
        { model: "models/x.json", attributes: { function_name: "FunctionName" } },
      ],
      aws_path_thing: [{ model: "models/x.json", attributes: { name: "Path" } }],
      aws_wide_thing: [{ model: "models/x.json", attributes: { name: "Wide" } }],
      aws_bounded_thing: [{ model: "models/x.json", attributes: { name: "Bounded" } }],
      aws_plain_thing: [{ model: "models/x.json", attributes: { name: "String" } }],
      aws_lost_thing: [{ model: "models/x.json", attributes: { name: "Gone" } }],
      aws_other_thing: [{ model: "models/nameless.json", attributes: { name: "Thing" } }],
    },
    models,
    pages: ["bucket-names"],
    curation,
    ...extra,
  };
}

describe("ownNameAttribute", () => {
  it.each([
    ["aws_queue", ["name", "queue_name"], "name"],
    ["aws_lambda_function", ["function_name", "role"], "function_name"],
    ["aws_lambda_layer_version", ["layer_name"], "layer_name"],
    ["aws_s3_bucket", ["bucket", "bucket_prefix"], "bucket"],
    ["aws_db_instance", ["identifier"], "identifier"],
    ["aws_lambda_permission", ["function_name"], null],
    ["aws_rds_instance_state", ["identifier"], null],
    ["aws_account_region", ["region_name"], null],
    ["aws_thing", ["thing_name", "thing_identifier"], null],
    ["aws_cognito_resource_server", ["identifier", "name"], "name"],
    ["aws_servicecatalog_provisioned_product", ["name", "product_name"], "name"],
    ["aws_iam_role_policy", ["name", "role"], "name"],
  ])("%s %j → %s", (type, attributes, own) => {
    expect(ownNameAttribute(type, attributes).own).toBe(own);
  });

  it.each([
    // `name` names the document, the recorder or the access point, not the type itself.
    ["aws_ssm_association", ["name", "association_name"], "DocumentARN", "association_name"],
    ["aws_ssm_association", ["name"], "DocumentARN", null],
    ["aws_config_configuration_recorder_status", ["name"], "RecorderName", null],
    [
      "aws_s3control_object_lambda_access_point_policy",
      ["name"],
      "ObjectLambdaAccessPointName",
      null,
    ],
    // It is the type's own when the shape is about the type, plain, or unknown.
    ["aws_iam_role_policy", ["name"], "policyNameType", "name"],
    ["aws_fms_policy", ["name"], "ResourceName", "name"],
    ["aws_ram_permission", ["name"], undefined, "name"],
    ["aws_sagemaker_image_version", ["image_name"], "ImageName", "image_name"],
  ])("%s %j with the shape %s → %s", (type, attributes, shape, own) => {
    expect(ownNameAttribute(type, attributes, shape).own).toBe(own);
  });

  it("lists the other arguments as the names of other resources", () => {
    expect(
      ownNameAttribute(
        "aws_ssm_association",
        ["name", "association_name", "region"],
        "DocumentARN",
      ),
    ).toEqual({ own: "association_name", others: ["name"] });
  });
});

describe("build", () => {
  it("reads AWS's rules from the shape the name argument is sent as", () => {
    const { resources } = build(inputs());
    expect(resources.aws_queue).toEqual({
      vendor_type: "X:QueueName",
      name_attribute: "name",
      abbreviation: null,
      rules: {
        min_length: 1,
        max_length: 80,
        length_text: "1-80",
        pattern: "^[a-z-]+$",
        allowed_characters: "",
        note: "Must match the regular expression `^[a-z-]+$` (AWS API model).",
        scope: "other",
        scope_text: "",
        source_path: "models/x.json",
      },
    });
    expect(resources.aws_lambda_function?.name_attribute).toBe("function_name");
    expect(resources.aws_bounded_thing?.rules).toMatchObject({
      min_length: null,
      max_length: 64,
      length_text: "up to 64",
      pattern: null,
    });
    expect(resources.aws_other_thing?.vendor_type).toBeNull();
  });

  it("names a resource with no name argument by its Name tag, without rules", () => {
    const { resources, report } = build(inputs());
    expect(resources.aws_instance).toEqual({
      vendor_type: null,
      name_attribute: NAME_TAG,
      abbreviation: null,
      rules: null,
    });
    expect(report.nameTag).toEqual(["aws_instance"]);
  });

  it("leaves out a type whose name arguments name another resource", () => {
    const { resources, report } = build(inputs());
    expect(resources.aws_lambda_permission).toBeUndefined();
    expect(resources.aws_route).toBeUndefined();
    expect(report.parentName).toEqual(["aws_lambda_permission (function_name)"]);
  });

  it("reports what it could not read", () => {
    const { resources, report } = build(inputs());
    expect(report.noMapping).toEqual(["aws_unmapped_thing.name"]);
    expect(report.noShape).toEqual(["aws_lost_thing.name (Gone in models/x.json)"]);
    expect(report.noRules).toEqual(["aws_plain_thing.name (com.amazonaws.x#String)"]);
    expect(resources.aws_plain_thing?.vendor_type).toBeNull();
    expect(report.rejectsOrdinary).toEqual(["aws_path_thing: `^/[^\\n]+$`"]);
    expect(resources.aws_path_thing?.rules).toMatchObject({
      pattern: null,
      note: expect.stringContaining("rejects plain names"),
    });
    expect(report.unportable).toEqual(["aws_wide_thing: `^(?s).+$` (an inline flag)"]);
    expect(resources.aws_wide_thing?.rules?.note).toContain("an inline flag");
  });

  it("takes curated rules that quote a create call's documentation, keeping what the model still says", () => {
    const { resources } = build(
      inputs({
        aws_plain_thing: {
          reason: "The model's String states nothing; CreateQueue states the rule.",
          rules: {
            quote:
              "A queue name can have up to 80 characters. Valid values: alphanumeric characters, hyphens (-), and underscores (_).",
            member: "com.amazonaws.x#CreateQueueRequest$QueueName",
            max_length: 80,
            pattern: "^[a-zA-Z0-9_-]+$",
            scope: "region",
          },
        },
        aws_lambda_function: {
          reason: "The plain name is shorter than the ARN the model sizes for.",
          rules: {
            quote: "A queue name can have up to 80 characters.",
            member: "com.amazonaws.x#CreateQueueRequest$QueueName",
          },
        },
      }),
    );
    expect(resources.aws_plain_thing).toMatchObject({
      vendor_type: "X:CreateQueueRequest.QueueName",
      curation: expect.any(String),
      rules: { min_length: null, max_length: 80, pattern: "^[a-zA-Z0-9_-]+$", scope: "region" },
    });
    expect(resources.aws_lambda_function?.rules).toMatchObject({
      min_length: 1,
      max_length: 140,
      length_text: "1-140",
      pattern: "^[a-z-]+$",
      allowed_characters: "A queue name can have up to 80 characters.",
      note: expect.stringContaining("Must match"),
      scope: "other",
      scope_text: "",
    });
  });

  it("takes curated rules from a docs page, and a curated name argument", () => {
    const { resources } = build(
      inputs({
        aws_unmapped_thing: {
          reason: "The page states the rule.",
          rules: {
            quote: "Names must be between 3 (min) and 63 (max) characters long.",
            page: "bucket-names",
            min_length: 3,
          },
        },
        aws_instance: { reason: "The Name tag, said explicitly.", name_attribute: "tags.Name" },
        aws_route: {
          reason: "The route table names it.",
          name_attribute: "route_table_id",
          exclude_rules: true,
        },
      }),
    );
    expect(resources.aws_unmapped_thing?.rules).toMatchObject({ min_length: 3, max_length: null });
    expect(resources.aws_instance?.curation).toBe("The Name tag, said explicitly.");
    expect(resources.aws_route).toMatchObject({ name_attribute: "route_table_id", rules: null });
  });

  it("carries the affixes a curated quote states", () => {
    const { resources } = build(
      inputs({
        aws_unmapped_thing: {
          reason: "The page states the rule, with reserved affixes.",
          rules: {
            quote:
              "Names must not start with the prefix xn--. Names must not end with the suffix .mrap. Names are case-insensitive.",
            page: "bucket-names",
            forbidden_prefixes: ["xn--"],
            forbidden_suffixes: [".mrap"],
            affixes_case_insensitive: true,
          },
        },
      }),
    );
    expect(resources.aws_unmapped_thing?.rules).toMatchObject({
      forbidden_prefixes: ["xn--"],
      forbidden_suffixes: [".mrap"],
      affixes_case_insensitive: true,
    });
    expect(resources.aws_queue?.rules).not.toHaveProperty("forbidden_prefixes");
  });

  it("does not build when an affix is not in the quote", () => {
    const run = (rules: Record<string, unknown>): string => {
      try {
        build(
          inputs({
            aws_unmapped_thing: {
              reason: "Affixes the quote does not state.",
              rules: {
                quote: "Names must not start with the prefix xn--.",
                page: "bucket-names",
                ...rules,
              },
            },
          }),
        );
      } catch (e) {
        return (e as Error).message;
      }
      return "built";
    };
    expect(run({ forbidden_prefixes: ["sthree-"] })).toContain(
      'the quote does not state the reserved affix "sthree-"',
    );
    expect(run({ forbidden_suffixes: [".mrap"] })).toContain('affix ".mrap"');
    expect(run({ affixes_case_insensitive: true })).toContain(
      "does not say names are case-insensitive",
    );
  });

  describe("a curated member whose own shape states the rule", () => {
    const withTypes = (curation: Record<string, CurationEntry>): Inputs => {
      const base = inputs(curation);
      return {
        ...base,
        schema: {
          ...base.schema,
          aws_project: schema(["name"]),
          aws_slow: schema(["name"]),
          aws_arn: schema(["name"]),
        },
      };
    };
    const member = (name: string): string => `com.amazonaws.x#CreateProjectInput$${name}`;

    it("takes the length and pattern from the member's target shape when it has no quote", () => {
      const { resources } = build(
        withTypes({
          aws_project: {
            reason: "The target shape states the rule.",
            rules: { member: member("name") },
          },
        }),
      );
      expect(resources.aws_project).toEqual({
        vendor_type: "X:CreateProjectInput.name",
        name_attribute: "name",
        abbreviation: null,
        curation: "The target shape states the rule.",
        rules: {
          min_length: 2,
          max_length: 150,
          length_text: "2-150",
          pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{1,149}$",
          allowed_characters: "",
          note: "Must match the regular expression `^[A-Za-z0-9][A-Za-z0-9_-]{1,149}$` (AWS API model shape `com.amazonaws.x#ProjectName`).",
          scope: "other",
          scope_text: "",
          source_path: "models/x.json",
        },
      });
    });

    it("lets the member's own length override its target's, and names the shape for a length alone", () => {
      const { resources } = build(
        withTypes({
          aws_project: { reason: "The member sizes it.", rules: { member: member("shortened") } },
          aws_slow: {
            reason: "The member sizes a plain string.",
            rules: { member: member("sized") },
          },
        }),
      );
      expect(resources.aws_project?.rules).toMatchObject({ min_length: 3, max_length: 40 });
      expect(resources.aws_slow?.rules).toMatchObject({
        min_length: 1,
        max_length: 20,
        pattern: null,
        allowed_characters: "",
        note: "Read from the AWS API model shape `com.amazonaws.x#String`.",
      });
    });

    it("keeps only the length when the pattern cannot be run safely, and reports it", () => {
      const { resources, report } = build(
        withTypes({
          aws_slow: { reason: "The pattern can backtrack.", rules: { member: member("slow") } },
          aws_arn: { reason: "The pattern describes an ARN.", rules: { member: member("arn") } },
        }),
      );
      expect(resources.aws_slow?.rules).toMatchObject({ max_length: 30, pattern: null });
      expect(resources.aws_slow?.rules?.note).toContain("so it is not checked");
      expect(resources.aws_arn?.rules).toMatchObject({ max_length: 100, pattern: null });
      expect(report.unportable).toContain(
        "aws_slow: `^[a-z](-?[a-z0-9]+)*$` (a repetition inside a repetition, which can backtrack without limit)",
      );
      expect(report.rejectsOrdinary).toContain("aws_arn: `^arn:[^\\n]+$`");
    });

    it("fills in what a quote leaves out, and says where a length came from", () => {
      const { resources } = build(
        withTypes({
          aws_project: {
            reason: "The member quotes the length; its shape adds the characters.",
            rules: { quote: "Up to 150 characters.", member: member("name"), max_length: 150 },
          },
          aws_queue: {
            reason: "The member's shape is the one tflint-ruleset-aws maps.",
            rules: { quote: "Up to 80 characters.", member: member("queue") },
          },
          aws_slow: {
            reason: "A curated pattern leaves the length to the shape.",
            rules: {
              quote: "Up to 150 characters.",
              member: member("name"),
              pattern: "^[a-z]+$",
            },
          },
        }),
      );
      expect(resources.aws_project?.rules).toMatchObject({
        min_length: null,
        max_length: 150,
        pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{1,149}$",
      });
      expect(resources.aws_queue?.rules).toMatchObject({
        allowed_characters: "Up to 80 characters.",
        note: "Must match the regular expression `^[a-z-]+$` (AWS API model).",
      });
      expect(resources.aws_slow?.rules).toMatchObject({
        min_length: 2,
        max_length: 150,
        pattern: "^[a-z]+$",
        allowed_characters: "Up to 150 characters.",
        note: "Length read from the AWS API model shape `com.amazonaws.x#ProjectName`.",
      });
    });

    it("does not build when there is no rule to cite", () => {
      const bad = (rules: CurationRules): string => {
        try {
          build(withTypes({ aws_project: { reason: "A rule without a source.", rules } }));
        } catch (e) {
          return (e as Error).message;
        }
        return "built";
      };
      for (const name of ["bare", "count", "anything"])
        expect(bad({ member: member(name) }), name).toContain("has no length or pattern");
      expect(bad({ member: "com.amazonaws.x#CreateProjectInput$nope" })).toContain(
        "is not in the models read",
      );
      expect(bad({ member: member("name"), max_length: 150 })).toContain(
        "without a quote can only be what the member's shape states",
      );
      expect(bad({ member: member("name"), forbidden_prefixes: ["sg-"] })).toContain(
        "without a quote",
      );
      expect(bad({ page: "bucket-names" })).toContain("citing a page must quote it");
    });
  });

  it("lists the pinned models no curated member cites", () => {
    const curation: Record<string, CurationEntry> = {
      aws_a: {
        reason: "Cites the nameless model.",
        rules: { member: "com.amazonaws.n#CreateThing$Name", quote: "Up to 9 letters." },
      },
      aws_b: {
        reason: "Cites a page.",
        rules: { page: "bucket-names", quote: "Up to 9 letters." },
      },
    };
    expect(uncitedModels(["models/nameless.json", "models/x.json"], models, curation)).toEqual([
      "models/x.json",
    ]);
    expect(uncitedModels([], models, curation)).toEqual([]);
  });

  it("does not build when curation is wrong", () => {
    const bad = (curation: Record<string, CurationEntry>, extra: Partial<Inputs> = {}): string => {
      try {
        build(inputs(curation, extra));
      } catch (e) {
        return (e as Error).message;
      }
      return "built";
    };
    expect(bad({ aws_nothing: { reason: "No such type here." } })).toContain("no such resource");
    expect(bad({ aws_queue: { reason: "Wrong argument.", name_attribute: "nope" } })).toContain(
      "is not an argument",
    );
    expect(
      bad(
        { aws_route: { reason: "No name here at all." } },
        { schema: { aws_route: schema(["x"]) } },
      ),
    ).toContain("has no name argument");
    expect(
      bad({
        aws_instance: {
          reason: "Tag rules.",
          rules: { quote: "Up to 9 letters.", page: "bucket-names" },
        },
      }),
    ).toContain("Name tag");
    expect(
      bad({
        aws_queue: {
          reason: "Both ways.",
          exclude_rules: true,
          rules: { quote: "Up to 9 letters.", page: "bucket-names" },
        },
      }),
    ).toContain("both excludes");
    expect(
      bad({ aws_queue: { reason: "No source.", rules: { quote: "Up to 9 letters." } } }),
    ).toContain("exactly one of page or member");
    expect(
      bad({
        aws_queue: { reason: "Unknown page.", rules: { quote: "Up to 9 letters.", page: "nope" } },
      }),
    ).toContain('cites page "nope"');
    expect(
      bad({
        aws_queue: {
          reason: "Unknown member.",
          rules: { quote: "Up to 9 letters.", member: "com.amazonaws.x#Nope$Name" },
        },
      }),
    ).toContain("not in the models read");
    expect(
      bad({
        aws_queue: {
          reason: "Misquoted.",
          rules: { quote: "Up to 99 letters.", member: "com.amazonaws.n#CreateThing$Name" },
        },
      }),
    ).toContain("not in com.amazonaws.n#CreateThing$Name's documentation");
    expect(
      bad({
        aws_queue: {
          reason: "Wrong number.",
          rules: {
            quote: "Up to 9 letters.",
            member: "com.amazonaws.n#CreateThing$Name",
            max_length: 10,
          },
        },
      }),
    ).toContain("max_length 10 is not a number the quote states");
    expect(
      bad({
        aws_queue: {
          reason: "Slow pattern.",
          rules: { quote: "Up to 9 letters.", page: "bucket-names", pattern: "^(a+)+$" },
        },
      }),
    ).toContain("does not compile or is not portable");
    expect(bad({}, { models: {} })).toContain("was not read");
  });
});

describe("renderReport", () => {
  it("lists coverage and each section, or None", () => {
    const { resources, report } = build(inputs());
    const ruleSet: RuleSet = {
      cloud: "aws",
      provider: { source: "hashicorp/aws", version: "6.75.0" },
      sources: [],
      resources,
    };
    const md = renderReport(ruleSet, report);
    expect(md).toContain("| … named only by the `Name` tag | 1 |");
    expect(md).toContain("## Name argument not mapped to an API model field (1)");
    expect(md).toContain("- aws_unmapped_thing.name");
    expect(renderReport(ruleSet, { ...report, noShape: [] })).toContain(
      "## Mapped shape not in the model\n\nNone.",
    );
  });
});
