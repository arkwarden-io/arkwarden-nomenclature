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
  findMemberShape,
  findShape,
  type Mapping,
  type Model,
  type Shape,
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
  /**
   * AWS's words the rule rests on, as they stand on `page` or in `member`'s documentation.
   * A `member` citation may leave it out when the member's documentation states no rule:
   * the rule is then the length and pattern traits of the member's target shape, and nothing
   * else can be curated.
   */
  quote?: string;
  /** A key of `pages` in sources.json, when the words are on an AWS docs page. */
  page?: string;
  /**
   * A member of a pinned API model whose documentation states the rule, such as
   * `com.amazonaws.sqs#CreateQueueRequest$QueueName`: the create call's input field.
   * What the curation does not state is read from the length and pattern traits of the
   * member's target shape (or of the member itself), then from the shape tflint-ruleset-aws maps.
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
 *
 * `name` has no stem to compare, so it is the type's own unless the type attaches to,
 * or reports on, another resource and `nameShape`, the model shape tflint-ruleset-aws
 * sends `name` as, is not about this type: `aws_ssm_association.name` is a
 * `DocumentARN`, `aws_config_configuration_recorder_status.name` a `RecorderName`. A type
 * that has an argument of its own stem (`association_name`) names itself by that.
 */
export function ownNameAttribute(
  type: string,
  attributes: string[],
  nameShape?: string,
): { own: string | null; others: string[] } {
  const candidates = attributes.filter(
    (a) => /(?:^|_)(?:name|identifier)$|^bucket$/.test(a) && a !== "region_name",
  );
  const stem = (a: string): string => a.replace(/_?(?:name|identifier)$/, "");
  const stemmed = candidates.filter((a) => {
    const s = stem(a);
    return a !== "name" && (s === "" || new RegExp(`_${s}(?:_version|_definition)?$`).test(type));
  });
  const result = (own: string | null): { own: string | null; others: string[] } => ({
    own,
    others: candidates.filter((a) => a !== own),
  });
  const own = stemmed.length === 1 ? stemmed[0]! : null;
  if (attributes.includes("name")) {
    if (!ATTACHES.test(type) || namesTheType(type, nameShape)) return result("name");
    // `name` names the resource this type attaches to; an argument of its own stem names the type.
    return result(own);
  }
  // A type that attaches to, or changes the state of, another resource names that resource.
  if (ATTACHES.test(type)) return { own: null, others: candidates };
  return result(own);
}

/** Type suffixes of resources that attach to another resource, or report on one, rather than create one. */
const ATTACHES =
  /_(?:policy|peering|state|status|attachment|association|permission|in_group|membership|assignment)$/;

/**
 * Whether the shape an attaching type's `name` is sent as is about the type itself: it
 * has the type's last word (`PolicyName` for `aws_iam_role_policy`), is a plain
 * resource name, or is not known (a curated or unmapped type keeps its `name`).
 */
function namesTheType(type: string, shape: string | undefined): boolean {
  if (shape === undefined || /^(?:Resource)?Name$|^(?:__)?[Ss]tring\d*$/.test(shape)) return true;
  return shape.toLowerCase().includes(type.slice(type.lastIndexOf("_") + 1));
}

function lengthText(min: number | null, max: number | null): string {
  if (min !== null && max !== null) return `${min}-${max}`;
  if (max !== null) return `up to ${max}`;
  if (min !== null) return `at least ${min}`;
  return "";
}

/**
 * AWS's rules for a name from a string shape's length and pattern traits, run through
 * the portability checks. A pattern is dropped, and the report says why, when it cannot
 * backtrack safely, is not the same in JavaScript and RE2, or rejects every ordinary name.
 * `origin` names the shape in the words when the rule is read from a member's target shape
 * rather than from the shape tflint-ruleset-aws maps.
 */
function shapeNameRules(
  tf: string,
  shape: Shape,
  report: Report,
  origin?: string,
): NameRules | null {
  const parsed = shapeRules(shape);
  if (!parsed) return null;
  const raw = shape.traits?.["smithy.api#pattern"] as string | undefined;
  // The model's own pattern, when it is written here as explicit classes or without a quadratic split.
  const rewritten = parsed.rewritten
    ? ` The model writes it \`${raw}\`; this matches the same names and reads the same in JavaScript and Go.`
    : "";
  const from = origin ? ` (AWS API model shape \`${origin}\`)` : " (AWS API model)";
  let pattern = parsed.pattern;
  let words = "";
  if (parsed.dropped) {
    const line = `${tf}: \`${raw}\` (${parsed.dropped})`;
    if (!report.unportable.includes(line)) report.unportable.push(line);
    words = `The AWS API model's pattern \`${raw}\` uses ${parsed.dropped}, so it is not checked.`;
  } else if (pattern !== null) {
    const re = new RegExp(pattern);
    if (!ORDINARY_NAMES.some((n) => re.test(n))) {
      // A rule no plain name meets is about something else (an ARN, a path); a
      // verified finding must not rest on it.
      const line = `${tf}: \`${pattern}\``;
      if (!report.rejectsOrdinary.includes(line)) report.rejectsOrdinary.push(line);
      words = `The AWS API model's pattern \`${pattern}\` rejects plain names, so it is not checked.`;
      pattern = null;
    } else {
      words = `Must match the regular expression \`${pattern}\`${from}.${rewritten}`;
    }
  }
  // The words always name the shape a member's rule was read from.
  if (origin && !words.includes(`shape \`${origin}\``))
    words = `${words}${words ? " " : ""}Read from the AWS API model shape \`${origin}\`.`;
  if (parsed.min === null && parsed.max === null && words === "") return null;
  return {
    min_length: parsed.min,
    max_length: parsed.max,
    length_text: lengthText(parsed.min, parsed.max),
    pattern,
    // AWS states these rules as traits, not sentences: every word here is ours.
    allowed_characters: "",
    ...(words === "" ? {} : { note: words }),
    scope: "other",
    scope_text: "",
  };
}

/**
 * The model files, of those that no mapping imports, that no curated `member` cites:
 * a model nothing reads has no reason to be pinned.
 */
export function uncitedModels(
  paths: string[],
  models: Record<string, Model>,
  curation: Record<string, CurationEntry>,
): string[] {
  const members = Object.values(curation).flatMap((e) => (e.rules?.member ? [e.rules.member] : []));
  return paths.filter((p) => !members.some((m) => findMember({ [p]: models[p]! }, m) !== null));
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
      const nameShape = inputs.mappings[tf]?.find((m) => m.attributes.name !== undefined)
        ?.attributes.name;
      const { own, others } = ownNameAttribute(tf, attributes, nameShape);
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
      modelRules = shapeNameRules(tf, found.shape, report);
      if (modelRules) modelRules.source_path = mapping!.model;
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
      const words = c.quote ?? "";
      // The rule a member's own target shape states, for a member whose documentation does not.
      let memberRules: NameRules | null = null;
      // Set when the rule is read from a shape other than the one tflint-ruleset-aws maps.
      let memberOrigin: string | undefined;
      // The model file the cited member is in; a rule quoting a docs page has none.
      let memberPath: string | undefined;
      if (c.member !== undefined) {
        const member = findMember(inputs.models, c.member);
        memberPath = member?.path;
        if (!member) errors.push(`${tf}: curated member ${c.member} is not in the models read`);
        else if (c.quote !== undefined && !docText(member.documentation).includes(docText(words)))
          errors.push(`${tf}: the curated quote is not in ${c.member}'s documentation: "${words}"`);
        else if (member.service)
          vendorType = `${member.service}:${c.member.split("#")[1]!.replace("$", ".")}`;
        const target = findMemberShape(inputs.models, c.member);
        if (target) {
          if (c.quote === undefined || target.id !== found?.id) memberOrigin = target.id;
          memberRules = shapeNameRules(tf, target.shape, report, memberOrigin);
        }
      }
      if (c.quote === undefined) {
        const curatedFields = [
          c.min_length,
          c.max_length,
          c.pattern,
          c.scope,
          c.affixes_case_insensitive,
        ];
        if (c.member === undefined) errors.push(`${tf}: curated rules citing a page must quote it`);
        else if (
          curatedFields.some((v) => v !== undefined) ||
          c.forbidden_prefixes ||
          c.forbidden_suffixes
        )
          errors.push(
            `${tf}: curated rules without a quote can only be what the member's shape states`,
          );
        else if (
          !memberRules ||
          (memberRules.min_length === null &&
            memberRules.max_length === null &&
            memberRules.pattern === null)
        )
          errors.push(`${tf}: ${c.member} has no length or pattern a rule can rest on`);
      }
      const stated = numbersIn(words);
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
        if (!words.includes(affix))
          errors.push(`${tf}: the quote does not state the reserved affix "${affix}"`);
      }
      if (c.affixes_case_insensitive && !/case[- ]insensitive/i.test(words))
        errors.push(`${tf}: the quote does not say names are case-insensitive`);
      // What the curation does not state, the model still does: first the member's own
      // shape, then the shape tflint-ruleset-aws maps.
      const shape = memberRules ?? modelRules;
      const lengthCurated = c.min_length !== undefined || c.max_length !== undefined;
      const quote = docText(words);
      const note = [
        c.pattern === undefined ? shape?.note : undefined,
        // A curated pattern leaves the length to the shape; say where it came from.
        memberRules && memberOrigin && !lengthCurated && c.pattern !== undefined
          ? `Length read from the AWS API model shape \`${memberOrigin}\`.`
          : undefined,
      ]
        .filter(Boolean)
        .join(" ");
      rules = {
        min_length: lengthCurated ? (c.min_length ?? null) : (shape?.min_length ?? null),
        max_length: lengthCurated ? (c.max_length ?? null) : (shape?.max_length ?? null),
        length_text: lengthCurated ? quote : (shape?.length_text ?? quote),
        pattern: c.pattern ?? shape?.pattern ?? null,
        allowed_characters: quote,
        ...(note === "" ? {} : { note }),
        scope: c.scope ?? "other",
        scope_text: c.scope ? quote : "",
      };
      if (memberPath) rules.source_path = memberPath;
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
