// SPDX-License-Identifier: Apache-2.0
//
// Joins the inputs into the Google Cloud rule set. Pure: no I/O, so the tests
// can drive it with small fixtures. Google decides every rule: the descriptions
// in its API discovery documents give lengths and characters, its security
// foundations blueprint gives the abbreviations, and a Google docs page backs any
// rule curation adds. The provider's own `*_meta.yaml` files only connect a
// Terraform type to the API resource it creates.

import type { NameRules, ResourceEntry, Scope } from "../../src/types.ts";
import { unreviewedNesting } from "../aws/parse.ts";
import { type MetaEntry, parseRuleText, plain } from "./parse.ts";

/** What the generator keeps of `terraform providers schema -json` for one resource type. */
export interface SchemaType {
  /** Top-level arguments a configuration can set. */
  attributes: string[];
}

export interface DiscoveryParameter {
  location?: string;
  description?: string;
}

export interface DiscoveryMethod {
  httpMethod?: string;
  request?: { $ref?: string };
  parameters?: Record<string, DiscoveryParameter>;
}

export interface DiscoveryResource {
  methods?: Record<string, DiscoveryMethod>;
  resources?: Record<string, DiscoveryResource>;
}

export interface DiscoveryDocument {
  schemas?: Record<string, { properties?: Record<string, { description?: string }> }>;
  resources?: Record<string, DiscoveryResource>;
}

/** One row of the naming table in Google's security foundations blueprint. */
export interface AbbreviationRow {
  /** The "Resource" column, e.g. "VPC network". */
  label: string;
  /** The "Naming convention" column's pattern, e.g. "vpc-environmentcode-vpctype". */
  convention: string;
  abbreviation: string;
  /** The API resources the row names, as `service/Kind`. Chosen by a person; the reason says why. */
  vendor_types: string[];
  reason: string;
}

export interface CurationRules {
  /** Google's words the rule rests on: a substring of the API description, or of `page`. */
  quote: string;
  /** A key of `pages` in sources.json, when the rule comes from a docs page. */
  page?: string;
  min_length?: number;
  max_length?: number;
  pattern?: string;
  scope?: Scope;
}

export interface CurationEntry {
  reason: string;
  /** The argument that holds the cloud name, when it is not the one the API's create call names. */
  name_attribute?: string;
  /** The discovery schema to read, when the provider's kind is not a schema name. */
  discovery_schema?: string;
  /** A row label of the blueprint's naming table, or null for deliberately none. */
  abbreviation_row?: string | null;
  rules?: CurationRules;
  /** The Terraform argument is not the API's resource name, so Google's rules do not apply. */
  exclude_rules?: true;
  /**
   * The type creates the API resource itself, though another type with the same kind
   * is a prefix of its name (`google_compute_instance_from_template`).
   */
  own_resource?: true;
}

export interface Inputs {
  schema: Record<string, SchemaType>;
  meta: Record<string, MetaEntry>;
  /** Keyed by `service/version`, e.g. `compute.googleapis.com/v1`; null when Google publishes none. */
  discovery: Record<string, DiscoveryDocument | null>;
  abbreviations: AbbreviationRow[];
  /** Keys of the docs pages sources.json lists. */
  pages: string[];
  curation: Record<string, CurationEntry>;
}

export interface Report {
  noMeta: string[];
  noDiscovery: string[];
  noSchema: string[];
  noRuleText: string[];
  wordsOnly: string[];
  lengthConflict: string[];
  subResource: string[];
}

export interface BuildResult {
  resources: Record<string, ResourceEntry>;
  report: Report;
}

export const docKey = (m: Pick<MetaEntry, "service" | "version">): string =>
  `${m.service}/${m.version}`;

/** Where google-api-go-client keeps the discovery document of an API version. */
export const discoveryPath = (key: string): string => {
  const [service, version] = key.split("/") as [string, string];
  const api = service.replace(/\.googleapis\.com$/, "");
  return `${api}/${version}/${api}-api.json`;
};

const snake = (camel: string): string => camel.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (snakeName: string): string =>
  snakeName.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const lcFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

function* methodsOf(
  resources: Record<string, DiscoveryResource> | undefined,
): Generator<DiscoveryMethod> {
  for (const r of Object.values(resources ?? {})) {
    yield* Object.values(r.methods ?? {});
    yield* methodsOf(r.resources);
  }
}

/** The discovery schema for a kind: the kind itself, or Google's `Google…V1Kind` spelling when only one matches. */
export function schemaFor(doc: DiscoveryDocument, kind: string): string | null {
  const names = Object.keys(doc.schemas ?? {});
  if (names.includes(kind)) return kind;
  const prefixed = names.filter((n) =>
    new RegExp(`^Google[A-Za-z]*?V\\d[A-Za-z0-9]*?${kind}$`).test(n),
  );
  return prefixed.length === 1 ? prefixed[0]! : null;
}

interface IdField {
  /** The camelCase name, e.g. `endpointId`. */
  name: string;
  description: string;
}

/**
 * The ID a create call takes for a schema: a query parameter such as `endpointId`,
 * or a field of a `CreateKindRequest` body such as `accountId`.
 */
export function createId(doc: DiscoveryDocument, schemaName: string, kind: string): IdField[] {
  const out: IdField[] = [];
  const wanted = `${lcFirst(kind)}Id`;
  const isId = (n: string): boolean =>
    /^[a-z][A-Za-z0-9]*Id$/.test(n) &&
    // The IDs of the containers a call is made in, not of the resource it creates.
    !/^(?:request|project|zone|region|location|organization|folder|billingAccount|parent\w*)Id$/.test(
      n,
    );
  for (const method of methodsOf(doc.resources)) {
    if (method.httpMethod !== "POST") continue;
    const ref = method.request?.$ref;
    if (ref === schemaName) {
      for (const [name, p] of Object.entries(method.parameters ?? {})) {
        if (p.location === "query" && isId(name))
          out.push({ name, description: p.description ?? "" });
      }
    } else if (ref === `Create${kind}Request`) {
      for (const [name, p] of Object.entries(doc.schemas?.[ref]?.properties ?? {})) {
        if (isId(name)) out.push({ name, description: p.description ?? "" });
      }
    }
  }
  // Once each, and the ID named after the kind when a call takes several.
  const unique = out.filter((f, i) => out.findIndex((o) => o.name === f.name) === i);
  const named = unique.filter((f) => f.name === wanted);
  return named.length > 0 ? named : unique;
}

function groupBy<T>(items: T[], by: (t: T) => string[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    for (const k of by(item)) {
      const list = out.get(k);
      if (list) list.push(item);
      else out.set(k, [item]);
    }
  }
  return out;
}

/** Every number a quote states. */
const numbersIn = (text: string): number[] => (text.match(/\d+/g) ?? []).map(Number);

export function build(inputs: Inputs): BuildResult {
  const errors: string[] = [];
  const report: Report = {
    noMeta: [],
    noDiscovery: [],
    noSchema: [],
    noRuleText: [],
    wordsOnly: [],
    lengthConflict: [],
    subResource: [],
  };

  // A type that manages part of another type's API resource (google_compute_router_nat
  // edits the Router of google_compute_router) names that part, not the resource:
  // neither the resource's rules nor its abbreviation apply to its name.
  const byVendorType = new Map<string, string[]>();
  for (const [tf, m] of Object.entries(inputs.meta)) {
    const vt = `${m.service}/${m.kind}`;
    byVendorType.set(vt, [...(byVendorType.get(vt) ?? []), tf]);
  }
  const parentOf = (tf: string): string | undefined => {
    const m = inputs.meta[tf];
    if (!m || inputs.curation[tf]?.own_resource) return undefined;
    return byVendorType
      .get(`${m.service}/${m.kind}`)!
      .find((other) => other !== tf && tf.startsWith(`${other}_`));
  };

  const knownVendorTypes = new Set(Object.values(inputs.meta).map((m) => `${m.service}/${m.kind}`));
  for (const row of inputs.abbreviations) {
    const prefix = row.convention.split(/[-_.@]/)[0];
    if (prefix !== row.abbreviation)
      errors.push(
        `abbreviation row "${row.label}": "${row.abbreviation}" is not the prefix of "${row.convention}"`,
      );
    for (const vt of row.vendor_types) {
      if (!knownVendorTypes.has(vt))
        errors.push(`abbreviation row "${row.label}": no provider resource creates ${vt}`);
    }
  }
  const rowsByVendorType = groupBy(inputs.abbreviations, (r) => r.vendor_types);
  const rowByLabel = new Map(inputs.abbreviations.map((r) => [r.label, r]));

  for (const tf of Object.keys(inputs.curation)) {
    if (!inputs.schema[tf]) errors.push(`${tf}: curated, but the provider has no such resource`);
  }

  const resources: Record<string, ResourceEntry> = {};
  for (const tf of Object.keys(inputs.schema).sort()) {
    const attributes = new Set(inputs.schema[tf]!.attributes);
    const curation = inputs.curation[tf];
    const meta = inputs.meta[tf];
    const doc = meta ? inputs.discovery[docKey(meta)] : undefined;
    const schemaName =
      doc && meta ? (curation?.discovery_schema ?? schemaFor(doc, meta.kind)) : null;
    if (curation?.discovery_schema && doc && !doc.schemas?.[curation.discovery_schema])
      errors.push(
        `${tf}: curated discovery_schema ${curation.discovery_schema} is not in the document`,
      );
    const ids = doc && schemaName && meta ? createId(doc, schemaName, meta.kind) : [];

    // The argument that holds the cloud name.
    let nameAttribute: string | null = null;
    if (curation?.name_attribute) {
      if (!attributes.has(curation.name_attribute))
        errors.push(`${tf}: curated name_attribute ${curation.name_attribute} is not an argument`);
      nameAttribute = curation.name_attribute;
    } else {
      const fromId = ids.map((f) => snake(f.name)).find((a) => attributes.has(a));
      nameAttribute = fromId ?? (attributes.has("name") ? "name" : null);
    }
    if (!nameAttribute) {
      if (curation) errors.push(`${tf}: curated, but it has no name argument`);
      continue;
    }

    if (!meta) report.noMeta.push(tf);
    else if (doc === null || doc === undefined) report.noDiscovery.push(`${tf} (${docKey(meta)})`);
    else if (!schemaName) report.noSchema.push(`${tf} (${meta.service} ${meta.kind})`);

    const vendorType = meta ? `${meta.service}/${meta.kind}` : null;
    const parent = parentOf(tf);
    if (parent) {
      if (curation?.rules || curation?.abbreviation_row)
        errors.push(`${tf}: curated, but it is a part of ${parent}'s resource`);
      report.subResource.push(`${tf} (part of ${parent})`);
      const entry: ResourceEntry = {
        vendor_type: vendorType,
        name_attribute: nameAttribute,
        abbreviation: null,
        rules: null,
      };
      if (curation) entry.curation = curation.reason;
      resources[tf] = entry;
      continue;
    }

    // Google's text for the name: the create call's ID, then the schema's own field.
    const texts: string[] = [];
    const idText = ids.find((f) => snake(f.name) === nameAttribute);
    if (idText) texts.push(idText.description);
    const props = doc && schemaName ? (doc.schemas?.[schemaName]?.properties ?? {}) : {};
    const own = props[camel(nameAttribute)]?.description;
    if (own) texts.push(own);
    // `name` set through a create ID of another spelling (Cloud Run's `serviceId`).
    if (nameAttribute === "name" && ids.length > 0 && !idText) texts.push(ids[0]!.description);
    const text = [...new Set(texts)].join(" ");

    // Abbreviation.
    let abbreviation: string | null = null;
    if (curation && curation.abbreviation_row !== undefined) {
      if (curation.abbreviation_row !== null) {
        const row = rowByLabel.get(curation.abbreviation_row);
        if (!row)
          errors.push(
            `${tf}: curation names row "${curation.abbreviation_row}", which the blueprint table does not have`,
          );
        abbreviation = row?.abbreviation ?? null;
      }
    } else if (vendorType) {
      const rows = rowsByVendorType.get(vendorType) ?? [];
      if (rows.length > 1)
        errors.push(
          `${tf}: ${vendorType} is in several blueprint rows (${rows.map((r) => r.label).join(", ")})`,
        );
      abbreviation = rows[0]?.abbreviation ?? null;
    }

    // Validity rules.
    let rules: NameRules | null = null;
    if (curation?.exclude_rules) {
      if (curation.rules) errors.push(`${tf}: curation both excludes the rules and sets them`);
    } else if (curation?.rules) {
      const c = curation.rules;
      if (c.page !== undefined) {
        if (!inputs.pages.includes(c.page))
          errors.push(`${tf}: curation cites page "${c.page}", which sources.json does not list`);
      } else if (!plain(text).includes(plain(c.quote))) {
        errors.push(`${tf}: the curated quote is not in Google's description: "${c.quote}"`);
      }
      const stated = numbersIn(c.quote);
      for (const [field, value] of [
        ["min_length", c.min_length],
        ["max_length", c.max_length],
      ] as const) {
        if (value !== undefined && !stated.includes(value))
          errors.push(`${tf}: curated ${field} ${value} is not a number the quote states`);
      }
      if (c.pattern !== undefined) {
        try {
          new RegExp(c.pattern);
        } catch {
          errors.push(`${tf}: the curated pattern does not compile`);
        }
        if (unreviewedNesting(c.pattern))
          errors.push(`${tf}: the curated pattern has a repetition inside a repetition`);
      }
      const parsed = parseRuleText(text).rules;
      rules = {
        min_length: c.min_length ?? null,
        max_length: c.max_length ?? null,
        length_text: plain(c.quote),
        pattern: c.pattern ?? null,
        allowed_characters: plain(c.quote),
        scope: c.scope ?? parsed?.scope ?? "other",
        scope_text: c.scope ? plain(c.quote) : (parsed?.scope_text ?? ""),
      };
      // A quote from a docs page is not in any discovery document.
      if (c.page === undefined) rules.source_path = discoveryPath(docKey(meta!));
    } else if (text) {
      const parsed = parseRuleText(text);
      rules = parsed.rules;
      if (rules) rules.source_path = discoveryPath(docKey(meta!));
      if (parsed.lengthConflict)
        report.lengthConflict.push(`${tf}: "${rules?.allowed_characters}"`);
      if (!rules) {
        report.noRuleText.push(tf);
      } else if (!rules.pattern) {
        report.wordsOnly.push(`${tf}: "${rules.allowed_characters}"`);
      }
    } else if (schemaName) {
      report.noRuleText.push(tf);
    }

    const entry: ResourceEntry = {
      vendor_type: vendorType,
      name_attribute: nameAttribute,
      abbreviation,
      rules,
    };
    if (curation) entry.curation = curation.reason;
    resources[tf] = entry;
  }

  for (const row of inputs.abbreviations) {
    if (row.vendor_types.length === 0) continue;
    if (!Object.values(resources).some((e) => e.abbreviation === row.abbreviation))
      errors.push(`abbreviation row "${row.label}" reaches no resource type with a name argument`);
  }

  if (errors.length > 0)
    throw new Error(`the Google Cloud rule set did not build:\n  ${errors.join("\n  ")}`);
  return { resources, report };
}
