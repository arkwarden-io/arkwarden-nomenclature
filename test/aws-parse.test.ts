// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import {
  adjacentRepetition,
  dialectProblem,
  disambiguate,
  docText,
  explicitClasses,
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
      path: "b",
      documentation: "<p>Limited to <code>64</code> characters.</p>",
      service: "Lambda",
    });
    expect(findMember({ b: model }, "com.amazonaws.lambda#CreateFunctionRequest$Role")).toEqual({
      path: "b",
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
    ).toBe("hyphens (-) & dots. Next one \"x\" 'y' <z>");
  });

  it("turns a block break into a sentence break", () => {
    expect(
      docText(
        "<ul><li><p>Must be 1 to 255 letters</p></li><li><p>First character must be a letter.</p></li><li>Starts with:<br/>a-z</li></ul>",
      ),
    ).toBe("Must be 1 to 255 letters. First character must be a letter. Starts with: a-z");
    // Inline tags never break; breaks at the edges add nothing.
    expect(docText("<p>Use <code>a</code> or <i>b</i></p>")).toBe("Use a or b");
  });
});

describe("docText asterisks", () => {
  it("keeps an asterisk the documentation quotes", () => {
    expect(docText("<p>Valid characters: a-z, and ._-:/()#,@[]+=&;{}!$*</p>")).toBe(
      "Valid characters: a-z, and ._-:/()#,@[]+=&;{}!$*",
    );
    expect(docText("<p>Use an asterisk (*) to make a wildcard, as in *.example.com.</p>")).toBe(
      "Use an asterisk (*) to make a wildcard, as in *.example.com.",
    );
    expect(docText("<p>Matches <code>[a-z]*</code> and <code>[0-9]*</code></p>")).toBe(
      "Matches [a-z]* and [0-9]*",
    );
  });

  it("drops markdown emphasis and code marks", () => {
    expect(docText("Names are **case-insensitive** and *must* be `unique`, (*really*).")).toBe(
      "Names are case-insensitive and must be unique, (really).",
    );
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
    ["^\\S+$", "`\\s`, `\\S` or `.`, which JavaScript and RE2 read differently"],
    ["^.+$", "`\\s`, `\\S` or `.`, which JavaScript and RE2 read differently"],
    ["^[\\w\\s]+$", "`\\s`, `\\S` or `.`, which JavaScript and RE2 read differently"],
    ["^[\\w\\S]+$", "`\\s`, `\\S` or `.`, which JavaScript and RE2 read differently"],
    [
      "^[^\\n]*[^ \\t\\n\\r\\f][^\\n]*$",
      "two overlapping repetitions side by side, which take quadratic time to fail",
    ],
    [
      "^[a-z]*[a-z0-9]*$",
      "two overlapping repetitions side by side, which take quadratic time to fail",
    ],
  ])("refuses %s (%s)", (pattern, why) => {
    expect(unportable(pattern)).toBe(why);
  });

  it("keeps a pattern both engines read the same way", () => {
    expect(unportable("^[\\w+=,.@-]+$")).toBeNull();
    expect(unportable("^[\\s\\S]*$")).toBeNull();
    expect(unportable("^[ \\t\\f\\r]*[^ \\t\\n\\r\\f][^\\n]*$")).toBeNull();
  });
});

describe("dialectProblem", () => {
  it.each([
    ["^[\\p{L}]+$", "a Unicode class"],
    ["^a\\u0041$", "a Unicode escape"],
    ["^(?!a)b$", "a lookaround"],
    ["^(?i)a$", "an inline flag"],
    ["^(a)\\1$", "a back-reference"],
    ["^[[:alpha:]]$", "a POSIX class"],
    ["^[a-z]+\\s?$", "`\\s`, `\\S` or `.`, which JavaScript and RE2 read differently"],
    ["^\\S+$", "`\\s`, `\\S` or `.`, which JavaScript and RE2 read differently"],
    ["^a.b$", "`\\s`, `\\S` or `.`, which JavaScript and RE2 read differently"],
  ])("refuses %s (%s)", (pattern, why) => {
    expect(dialectProblem(pattern)).toBe(why);
  });

  it("keeps escaped dots, dots in a class and the whole [\\s\\S] class", () => {
    for (const p of ["^[a-z]+\\.[a-z]+$", "^[a-z.]+$", "^[\\s\\S]*$", "^[\\S\\s]+$"])
      expect(dialectProblem(p), p).toBeNull();
  });

  it("leaves anchoring and repetition to unportable", () => {
    expect(dialectProblem("[a-z]+")).toBeNull();
    expect(unportable("[a-z]+")).not.toBeNull();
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
  it.each([
    ["^(?:z|[a-z]z|z[a-z])+$", true],
    ["^(?:a|aa)*$", true],
    ["^(?:a|aa)+?$", true],
    ["^([a-z][a-z]?){0,62}$", true],
    ["^(?:(?:ab|a)c?)+$", true],
    ["^(?:[a-z0-9]|-[a-z0-9])*$", false],
    ["^[a-z]([-.]?[a-z0-9]){0,62}$", false],
    ["^(?:a|aa)$", false],
  ])("refuses a repeated group that can read one text two ways: %s", (pattern, ambiguous) => {
    expect(nestedRepetition(pattern)).toBe(ambiguous);
  });
});

describe("adjacentRepetition", () => {
  it.each([
    ["^[a-z]*[a-z0-9]*$", true],
    ["^a*a*$", true],
    ["^[a-z]+[a-z0-9]*$", true],
    ["^[^\\n]*[^ ][^\\n]*$", true],
    ["^[ -~]*[!-~][ -~]*$", true],
    ["^[a-z]*(?:[0-9]|[a-z])+$", true],
    ["^(?:[a-z]*x[a-z]*)$", true],
    ["^[a-z]+-[a-z]+$", false],
    ["^[a-z]+[0-9]*$", false],
    ["^[a-z0-9]*[a-z]$", false],
    ["^[a-z]+(?:-[a-z]+)?$", false],
    ["^[a-z]*[0-9]?[a-z]*$", true],
    ["^[a-z]*-?[0-9]*$", false],
    ["^[a-z]{1,5}[a-z]{1,5}$", false],
    ["^[a-z]{2,}[a-z]{2,}$", true],
    ["^\\x41*\\x41*$", true],
  ])("%s → %s", (pattern, adjacent) => {
    expect(adjacentRepetition(pattern)).toBe(adjacent);
  });
});

describe("explicitClasses", () => {
  it.each([
    ["^\\S+$", "^[^ \\t\\n\\r\\f]+$"],
    ["^.*$", "^[^\\n]*$"],
    ["^\\s*x$", "^[ \\t\\n\\r\\f]*x$"],
    ["^[\\w\\s.-]+$", "^[\\w \\t\\n\\r\\f.-]+$"],
    ["^[^\\s]+$", "^[^ \\t\\n\\r\\f]+$"],
    ["^a\\.b\\\\s$", "^a\\.b\\\\s$"],
    ["^[\\s\\S]*$", "^[\\s\\S]*$"],
    ["^[a-z.]+$", "^[a-z.]+$"],
  ])("%s → %s", (pattern, written) => {
    expect(explicitClasses(pattern)).toBe(written);
  });
});

describe("disambiguate", () => {
  it.each([
    ["^.*\\S.*$", "^[ \\t\\f\\r]*[^ \\t\\n\\r\\f][^\\n]*$"],
    [
      "^[ -\\.0-\\[\\]-~]*[!-\\.0-\\[\\]-~][ -\\.0-\\[\\]-~]*$",
      "^[ ]*[!-\\.0-\\[\\]-~][ -\\.0-\\[\\]-~]*$",
    ],
    ["^[a-z]*[a-z][a-z]*$", "^[a-z]+$"],
    ["^[a-z]*[A-Z][a-z]*$", null],
    ["^[a-z]*[a-z]+[a-z]*$", null],
    ["^[a-z]*(?:b)[a-z]*$", null],
    ["^[a-z]*[b]?[a-z]*$", null],
    ["^[a-z]*[b][a-c]*$", null],
    ["^[a-z]+[b][a-z]+$", null],
    ["^(?=a)[a-z]*b[a-z]*$", null],
    ["^[\\u0020-\\uD7FF]*[a][\\u0020-\\uD7FF]*$", null],
    ["^[ -\\uffff]*[a][ -\\uffff]*$", null],
    ["^[\\x00-\\xff]*[a][\\x00-\\xff]*$", null],
  ])("%s", (pattern, written) => {
    expect(disambiguate(explicitClasses(pattern))).toBe(written ?? explicitClasses(pattern));
  });

  it("says the same as the pattern it replaces", () => {
    const alphabet = [" ", "\t", "\r", "\f", "a", "Z", "-", "!", "/", "\n"];
    for (const original of [
      "^.*\\S.*$",
      "^[ -\\.0-\\[\\]-~]*[!-\\.0-\\[\\]-~][ -\\.0-\\[\\]-~]*$",
    ]) {
      // The classes RE2 means: JavaScript's own `.` and `\\s` read U+2028 and others differently.
      const before = new RegExp(explicitClasses(original));
      const after = new RegExp(disambiguate(explicitClasses(original)));
      for (let n = 0; n < 5000; n++) {
        let text = "";
        for (let i = n % 7; i >= 0; i--)
          text += alphabet[(n * 31 + i * 17 + (n >> 3)) % alphabet.length];
        expect(after.test(text), JSON.stringify(text)).toBe(before.test(text));
      }
    }
  });
});

describe("shapeRules", () => {
  it("reads the length and a portable pattern", () => {
    expect(shapeRules(model.shapes["com.amazonaws.lambda#FunctionName"]!)).toEqual({
      min: 1,
      max: 140,
      pattern: "^[a-z-]+$",
      dropped: null,
      rewritten: false,
    });
  });

  it("drops a zero minimum and an unportable pattern, saying why", () => {
    expect(
      shapeRules({
        traits: { "smithy.api#length": { min: 0 }, "smithy.api#pattern": "^(?s).+$" },
      }),
    ).toEqual({
      min: null,
      max: null,
      pattern: null,
      dropped: "an inline flag",
      rewritten: false,
    });
    expect(shapeRules({ traits: { "smithy.api#pattern": "^[a-z]+$" } })).toMatchObject({
      min: null,
      max: null,
      pattern: "^[a-z]+$",
    });
  });

  it("writes \\s, \\S and . as classes and removes a quadratic split, saying it did", () => {
    const rules = (pattern: string) => shapeRules({ traits: { "smithy.api#pattern": pattern } });
    expect(rules("^\\S+$")).toMatchObject({ pattern: "^[^ \\t\\n\\r\\f]+$", rewritten: true });
    expect(rules("^.*\\S.*$")).toMatchObject({
      pattern: "^[ \\t\\f\\r]*[^ \\t\\n\\r\\f][^\\n]*$",
      dropped: null,
      rewritten: true,
    });
    // What it cannot make safe it drops.
    expect(rules("^[a-z]*[a-z0-9]*$")).toMatchObject({
      pattern: null,
      rewritten: false,
      dropped: "two overlapping repetitions side by side, which take quadratic time to fail",
    });
  });

  it("reads a maximum of the API's integer type as no maximum", () => {
    expect(
      shapeRules({ traits: { "smithy.api#length": { min: 1, max: 2147483647 } } }),
    ).toMatchObject({ min: 1, max: null });
    expect(shapeRules({ traits: { "smithy.api#length": { max: 2147483646 } } })).toMatchObject({
      max: 2147483646,
    });
  });

  it("has nothing for a shape without length or pattern", () => {
    expect(shapeRules({ type: "string" })).toBeNull();
  });
});
