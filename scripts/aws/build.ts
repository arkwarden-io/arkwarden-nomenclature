// SPDX-License-Identifier: Apache-2.0
//
// Joins the inputs into the AWS rule set. Pure: no I/O, so the tests can drive
// it with small fixtures. AWS decides every rule: the `length` and `pattern`
// traits of its API models, or an AWS docs page for the names the models leave
// open (S3 buckets). tflint-ruleset-aws's mappings only connect a Terraform
// argument to the model shape it is sent as. AWS publishes no abbreviations, so
// every entry has none.

import type { NameRules, ResourceEntry, Scope } from "../../src/types.ts";
import {
  docText,
  findMember,
  findShape,
  type Mapping,
  type Model,
  sdkId,
  shapeRules,
  unportable,
} from "./parse.ts";

/** What the generator keeps of `terraform providers schema -json` for one resource type. */
export interface SchemaType {
  /** Top-level arguments a configuration can set. */
  attributes: string[];
}

export interface CurationRules {
  /** AWS's words the rule rests on, as they stand on `page` or in `member`'s documentation. */
  quote: string;
  /** A key of `pages` in sources.json, when the words are on an AWS docs page. */
  page?: string;
  /**
   * A member of a pinned API model whose documentation states the rule, such as
   * `com.amazonaws.sqs#CreateQueueRequest$QueueName`: the create call's input field.
   */
  member?: string;
  min_length?: number;
  max_length?: number;
  pattern?: string;
  scope?: Scope;
  /** Prefixes the quote says a name must not start with; each must appear in the quote. */
  forbidden_prefixes?: string[];
  /** Suffixes the quote says a name must not end with; each must appear in the quote. */
  forbidden_suffixes?: string[];
  /** The quote says names are case-insensitive, so the affixes are compared ignoring case. */
  affixes_case_insensitive?: true;
}

export interface CurationEntry {
  reason: string;
  /** The argument that holds the cloud name, when the generator would not find it. */
  name_attribute?: string;
  rules?: CurationRules;
  /** The argument is not the resource's own name, so the model's rules do not apply. */
  exclude_rules?: true;
}

export interface Inputs {
  schema: Record<string, SchemaType>;
  /** Every mapping of a type; a type can be mapped in several files. */
  mappings: Record<string, Mapping[]>;
  /** Keyed by the model path a mapping imports. */
  models: Record<string, Model>;
  /** Keys of the docs pages sources.json lists. */
  pages: string[];
  curation: Record<string, CurationEntry>;
}

export interface Report {
  /** The name argument names another resource (`aws_lambda_permission.function_name`). */
  parentName: string[];
  /** Named only by the `Name` tag. */
  nameTag: string[];
  noMapping: string[];
  noShape: string[];
  noRules: string[];
  unportable: string[];
  rejectsOrdinary: string[];
}

export interface BuildResult {
  resources: Record<string, ResourceEntry>;
  report: Report;
}

/** The tag that names a resource on AWS: the console shows it as the resource's name. */
export const NAME_TAG = "tags.Name";

/** Names a pattern must accept to be a rule about names at all, rather than about something else (an ARN). */
const ORDINARY_NAMES = ["myname1", "my-name-1", "MyName1", "my_name_1", "mynameone"];

const unportableOrBroken = (pattern: string): boolean => unportable(pattern) !== null;

/** Every number a quote states. */
const numbersIn = (text: string): number[] => (text.match(/\d+/g) ?? []).map(Number);

/**
 * The argument of `type` that holds its own name: `name`, or one such as
 * `function_name` or `bucket` whose stem the type's name ends with
 * (`aws_lambda_function`). The same argument on another type
 * (`aws_lambda_permission.function_name`) names the resource it attaches to.
 */
export function ownNameAttribute(
  type: string,
  attributes: string[],
): { own: string | null; others: string[] } {
  if (attributes.includes("name")) return { own: "name", others: [] };
  const candidates = attributes.filter(
    (a) => /(?:^|_)(?:name|identifier)$|^bucket$/.test(a) && a !== "region_name",
  );
  // A type that attaches to, or changes the state of, another resource names that resource.
  if (ATTACHES.test(type)) return { own: null, others: candidates };
  const stem = (a: string): string => a.replace(/_?(?:name|identifier)$/, "");
  const own = candidates.filter((a) => {
    const s = stem(a);
    return s === "" || new RegExp(`_${s}(?:_version|_definition)?$`).test(type);
  });
  return {
    own: own.length === 1 ? own[0]! : null,
    others: candidates.filter((a) => !own.includes(a) || own.length > 1),
  };
}

/** Type suffixes of resources that attach to another resource rather than create one. */
const ATTACHES =
  /_(?:policy|peering|state|attachment|association|permission|in_group|membership|assignment)$/;

function lengthText(min: number | null, max: number | null): string {
  if (min !== null && max !== null) return `${min}-${max}`;
  if (max !== null) return `up to ${max}`;
  if (min !== null) return `at least ${min}`;
  return "";
}

export function build(inputs: Inputs): BuildResult {
  const errors: string[] = [];
  const report: Report = {
    parentName: [],
    nameTag: [],
    noMapping: [],
    noShape: [],
    noRules: [],
    unportable: [],
    rejectsOrdinary: [],
  };

  for (const tf of Object.keys(inputs.curation)) {
    if (!inputs.schema[tf]) errors.push(`${tf}: curated, but the provider has no such resource`);
  }

  const resources: Record<string, ResourceEntry> = {};
  for (const tf of Object.keys(inputs.schema).sort()) {
    const attributes = inputs.schema[tf]!.attributes;
    const curation = inputs.curation[tf];

    // The argument that holds the cloud name.
    let nameAttribute: string | null;
    if (curation?.name_attribute) {
      const top = curation.name_attribute.split(".")[0]!;
      if (!attributes.includes(top))
        errors.push(`${tf}: curated name_attribute ${curation.name_attribute} is not an argument`);
      nameAttribute = curation.name_attribute;
    } else {
      const { own, others } = ownNameAttribute(tf, attributes);
      if (others.length > 0 && !own) report.parentName.push(`${tf} (${others.join(", ")})`);
      nameAttribute = own ?? (attributes.includes("tags") ? NAME_TAG : null);
    }
    if (!nameAttribute) {
      if (curation) errors.push(`${tf}: curated, but it has no name argument`);
      continue;
    }
    if (nameAttribute === NAME_TAG) {
      if (curation?.rules) errors.push(`${tf}: curated rules on the Name tag, which has none`);
      report.nameTag.push(tf);
      const entry: ResourceEntry = {
        vendor_type: null,
        name_attribute: nameAttribute,
        abbreviation: null,
        rules: null,
      };
      if (curation) entry.curation = curation.reason;
      resources[tf] = entry;
      continue;
    }

    // The model shape the argument is sent as.
    const mapping = inputs.mappings[tf]?.find((m) => m.attributes[nameAttribute] !== undefined);
    const shapeName = mapping?.attributes[nameAttribute];
    const model = mapping ? inputs.models[mapping.model] : undefined;
    if (mapping && !model) errors.push(`${tf}: the model ${mapping.model} was not read`);
    const found = model && shapeName ? findShape(model, shapeName) : null;
    const service = model ? sdkId(model) : null;
    // A generic shape (EC2's `String`) names nothing about the resource.
    const generic = !shapeName || /^(?:__)?[Ss]tring\d*$/.test(shapeName);
    let vendorType = found && service && !generic ? `${service}:${shapeName}` : null;

    // AWS's rules from the model: the length and pattern traits of the shape.
    let modelRules: NameRules | null = null;
    if (shapeName && !found) {
      report.noShape.push(`${tf}.${nameAttribute} (${shapeName} in ${mapping!.model})`);
    } else if (found) {
      const parsed = shapeRules(found.shape);
      const raw = found.shape.traits?.["smithy.api#pattern"] as string | undefined;
      let pattern = parsed?.pattern ?? null;
      let words = "";
      if (parsed?.dropped) {
        report.unportable.push(`${tf}: \`${raw}\` (${parsed.dropped})`);
        words = `The AWS API model's pattern \`${raw}\` uses ${parsed.dropped}, so it is not checked.`;
      } else if (pattern !== null) {
        const re = new RegExp(pattern);
        if (!ORDINARY_NAMES.some((n) => re.test(n))) {
          // A rule no plain name meets is about something else (an ARN, a path); a
          // verified finding must not rest on it.
          report.rejectsOrdinary.push(`${tf}: \`${pattern}\``);
          words = `The AWS API model's pattern \`${pattern}\` rejects plain names, so it is not checked.`;
          pattern = null;
        } else {
          words = `Must match the regular expression \`${pattern}\` (AWS API model).`;
        }
      }
      if (parsed && (parsed.min !== null || parsed.max !== null || words !== "")) {
        modelRules = {
          min_length: parsed.min,
          max_length: parsed.max,
          length_text: lengthText(parsed.min, parsed.max),
          pattern,
          allowed_characters: words,
          scope: "other",
          scope_text: "",
        };
      }
    }

    let rules: NameRules | null = null;
    if (curation?.exclude_rules) {
      if (curation.rules) errors.push(`${tf}: curation both excludes the rules and sets them`);
    } else if (curation?.rules) {
      const c = curation.rules;
      if ((c.page === undefined) === (c.member === undefined))
        errors.push(`${tf}: curated rules must cite exactly one of page or member`);
      if (c.page !== undefined && !inputs.pages.includes(c.page))
        errors.push(`${tf}: curation cites page "${c.page}", which sources.json does not list`);
      if (c.member !== undefined) {
        const member = findMember(inputs.models, c.member);
        if (!member) errors.push(`${tf}: curated member ${c.member} is not in the models read`);
        else if (!docText(member.documentation).includes(docText(c.quote)))
          errors.push(
            `${tf}: the curated quote is not in ${c.member}'s documentation: "${c.quote}"`,
          );
        else if (member.service)
          vendorType = `${member.service}:${c.member.split("#")[1]!.replace("$", ".")}`;
      }
      const stated = numbersIn(c.quote);
      for (const [field, value] of [
        ["min_length", c.min_length],
        ["max_length", c.max_length],
      ] as const) {
        if (value !== undefined && !stated.includes(value))
          errors.push(`${tf}: curated ${field} ${value} is not a number the quote states`);
      }
      if (c.pattern !== undefined && unportableOrBroken(c.pattern))
        errors.push(`${tf}: the curated pattern does not compile or is not portable`);
      for (const affix of [...(c.forbidden_prefixes ?? []), ...(c.forbidden_suffixes ?? [])]) {
        if (!c.quote.includes(affix))
          errors.push(`${tf}: the quote does not state the reserved affix "${affix}"`);
      }
      if (c.affixes_case_insensitive && !/case[- ]insensitive/i.test(c.quote))
        errors.push(`${tf}: the quote does not say names are case-insensitive`);
      // What the curation does not state, the model still does.
      const lengthCurated = c.min_length !== undefined || c.max_length !== undefined;
      const quote = docText(c.quote);
      rules = {
        min_length: lengthCurated ? (c.min_length ?? null) : (modelRules?.min_length ?? null),
        max_length: lengthCurated ? (c.max_length ?? null) : (modelRules?.max_length ?? null),
        length_text: lengthCurated ? quote : (modelRules?.length_text ?? quote),
        pattern: c.pattern ?? modelRules?.pattern ?? null,
        allowed_characters:
          c.pattern === undefined && modelRules?.allowed_characters
            ? `${quote} ${modelRules.allowed_characters}`
            : quote,
        scope: c.scope ?? "other",
        scope_text: c.scope ? quote : "",
      };
      if (c.forbidden_prefixes) rules.forbidden_prefixes = c.forbidden_prefixes;
      if (c.forbidden_suffixes) rules.forbidden_suffixes = c.forbidden_suffixes;
      if (c.affixes_case_insensitive) rules.affixes_case_insensitive = true;
    } else if (!shapeName) {
      report.noMapping.push(`${tf}.${nameAttribute}`);
    } else if (found) {
      rules = modelRules;
      if (!rules) report.noRules.push(`${tf}.${nameAttribute} (${found.id})`);
    }

    const entry: ResourceEntry = {
      vendor_type: vendorType,
      name_attribute: nameAttribute,
      abbreviation: null,
      rules,
    };
    if (curation) entry.curation = curation.reason;
    resources[tf] = entry;
  }

  if (errors.length > 0)
    throw new Error(`the AWS rule set did not build:\n  ${errors.join("\n  ")}`);
  return { resources, report };
}
