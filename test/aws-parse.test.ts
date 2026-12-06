// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import {
  docText,
  findMember,
  findMemberShape,
  findShape,
  type Model,
  nestedRepetition,
  parseMappings,
  sdkId,
  shapeRules,
  unportable,
} from "../scripts/aws/parse.ts";

const model: Model = {
  shapes: {
    "com.amazonaws.lambda#AWSGirApiService": {
      type: "service",
      traits: { "aws.api#service": { sdkId: "Lambda" } },
    },
    "com.amazonaws.lambda#FunctionName": {
      type: "string",
      traits: { "smithy.api#length": { min: 1, max: 140 }, "smithy.api#pattern": "^[a-z-]+$" },
    },
    "com.amazonaws.lambda#CreateFunctionRequest": {
      type: "structure",
      members: {
        FunctionName: {
          traits: { "smithy.api#documentation": "<p>Limited to <code>64</code> characters.</p>" },
        },
        Role: {},
      },
    } as Model["shapes"][string],
  },
};

describe("parseMappings", () => {
  it("reads each mapping's plain shapes and the model it imports", () => {
    const hcl = `import = "api-models-aws/models/lambda/service/2015-03-31/lambda.json"

mapping "aws_lambda_function" {
  function_name = FunctionName
  role          = RoleArn // a comment
  tags          = map(Tags, TagKey, TagValue)
  publish       = any
}
`;
    expect(parseMappings(hcl, "lambda.hcl")).toEqual({
      aws_lambda_function: {
        model: "models/lambda/service/2015-03-31/lambda.json",
        attributes: { function_name: "FunctionName", role: "RoleArn" },
      },
    });
  });

  it("fails on a file that imports no model", () => {
    expect(() => parseMappings(`mapping "aws_x" {\n}\n`, "x.hcl")).toThrow(/imports no/);
  });
});

describe("model lookups", () => {
  it("finds a shape by its bare name, and the service's SDK ID", () => {
    expect(findShape(model, "FunctionName")?.id).toBe("com.amazonaws.lambda#FunctionName");
    expect(findShape(model, "Missing")).toBeNull();
    expect(sdkId(model)).toBe("Lambda");
    expect(sdkId({ shapes: {} })).toBeNull();
  });

  it("finds a member's documentation in any model read", () => {
    expect(
      findMember(
        { a: { shapes: {} }, b: model },
        "com.amazonaws.lambda#CreateFunctionRequest$FunctionName",
      ),
    ).toEqual({
      documentation: "<p>Limited to <code>64</code> characters.</p>",
      service: "Lambda",
    });
    expect(findMember({ b: model }, "com.amazonaws.lambda#CreateFunctionRequest$Role")).toEqual({
      documentation: "",
      service: "Lambda",
    });
    expect(findMember({ b: model }, "com.amazonaws.lambda#CreateFunctionRequest$Nope")).toBeNull();
    expect(findMember({ b: model }, "no-member")).toBeNull();
  });

  it("finds the string shape a member is sent as, with the member's own length and pattern laid over it", () => {
    const shapes = {
      "com.amazonaws.p#Name": {
        type: "string",
        traits: { "smithy.api#length": { min: 2, max: 50 }, "smithy.api#pattern": "^[a-z]+$" },
      },
      "com.amazonaws.p#Count": { type: "integer" },
      "com.amazonaws.p#CreateInput": {
        type: "structure",
        members: {
          plain: { target: "com.amazonaws.p#Name" },
          sized: {
            target: "com.amazonaws.p#Name",
            traits: { "smithy.api#length": { max: 10 }, "smithy.api#pattern": "^[a-z0-9]+$" },
          },
          count: { target: "com.amazonaws.p#Count" },
          lost: { target: "com.amazonaws.p#Gone" },
          untargeted: {},
        },
      },
    } as Model["shapes"];
    const models = { a: { shapes: {} }, b: { shapes } };
    const id = "com.amazonaws.p#CreateInput";
    expect(findMemberShape(models, `${id}$plain`)).toEqual({
      id: "com.amazonaws.p#Name",
      shape: { type: "string", traits: shapes["com.amazonaws.p#Name"]!.traits },
    });
    expect(findMemberShape(models, `${id}$sized`)?.shape.traits).toEqual({
      "smithy.api#length": { max: 10 },
      "smithy.api#pattern": "^[a-z0-9]+$",
    });
    // The target is not a string, is not in the model, or the member names none.
    for (const member of ["count", "lost", "untargeted", "nope"])
      expect(findMemberShape(models, `${id}$${member}`)).toBeNull();
    expect(findMemberShape(models, "no-member")).toBeNull();
  });

  it("turns documentation into plain words, inline tags joined", () => {
    expect(
      docText(
        "<p>hyphens (<code>-</code>) &amp; <b>dots</b></p><p>Next&nbsp;one &quot;x&quot; &#39;y&#39; &lt;z&gt;</p>",
      ),
    ).toBe("hyphens (-) & dots Next one \"x\" 'y' <z>");
  });
});

describe("unportable", () => {
  it.each([
    ["^[\\p{L}]+$", "a Unicode class"],
    ["^[\\u0020-\\u007E]+$", "a Unicode escape"],
    ["^(?=a)a$", "a lookaround"],
    ["^(?s).+$", "an inline flag"],
    ["^(a)\\1$", "a back-reference"],
    ["^[[:alpha:]]+$", "a POSIX class"],
    ["^(a+)+$", "a repetition inside a repetition, which can backtrack without limit"],
    ["^[a-z$", "a syntax error"],
  ])("refuses %s (%s)", (pattern, why) => {
    expect(unportable(pattern)).toBe(why);
  });

  it("keeps a pattern both engines read the same way", () => {
    expect(unportable("^[\\w+=,.@-]+$")).toBeNull();
  });
});

describe("nestedRepetition", () => {
  it.each([
    ["^[a-zA-Z](?:-?[a-zA-Z0-9]+)*$", true],
    ["^(\\d+)*$", true],
    ["^(a{2,3}){2}$", true],
    ["^(a{2,}){2,}$", true],
    ["^[a-z]([-a-z0-9]*[a-z0-9])?$", false],
    ["^[a-zA-Z]([a-zA-Z0-9]|-[a-zA-Z0-9])*$", false],
    ["^(ab){2,5}$", false],
    ["^([a-z]){1,63}$", false],
    ["^[]a]+$", false],
    ["^[^]a]+$", false],
    ["^[\\]a]+(b)+$", false],
    ["^a{1}(b)+$", false],
  ])("%s → %s", (pattern, nested) => {
    expect(nestedRepetition(pattern)).toBe(nested);
  });
});

describe("shapeRules", () => {
  it("reads the length and a portable pattern", () => {
    expect(shapeRules(model.shapes["com.amazonaws.lambda#FunctionName"]!)).toEqual({
      min: 1,
      max: 140,
      pattern: "^[a-z-]+$",
      dropped: null,
    });
  });

  it("drops a zero minimum and an unportable pattern, saying why", () => {
    expect(
      shapeRules({
        traits: { "smithy.api#length": { min: 0 }, "smithy.api#pattern": "^(?s).+$" },
      }),
    ).toEqual({ min: null, max: null, pattern: null, dropped: "an inline flag" });
    expect(shapeRules({ traits: { "smithy.api#pattern": "^[a-z]+$" } })).toMatchObject({
      min: null,
      max: null,
      pattern: "^[a-z]+$",
    });
  });

  it("has nothing for a shape without length or pattern", () => {
    expect(shapeRules({ type: "string" })).toBeNull();
  });
});
