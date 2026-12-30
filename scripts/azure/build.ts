// SPDX-License-Identifier: Apache-2.0
//
// Joins the inputs into the Azure rule set. Pure: no I/O, so the tests can drive
// it with small fixtures. Microsoft's pages decide every abbreviation, length,
// character rule and scope; the other inputs only connect a Terraform type to
// Microsoft's rows (aztft) or compile Microsoft's character rules into a regular
// expression (the AVM naming utility). Curation picks between Microsoft's rows
// where a type has several, and is always anchored to them.

import type { AbbreviationVariant, Condition, NameRules, ResourceEntry } from "../../src/types.ts";
import { dialectProblem, unreviewedNesting } from "../aws/parse.ts";
import {
  type AbbreviationRow,
  lengthNumbers,
  type NameRuleRow,
  normaliseScope,
  parseLength,
  plainText,
  withoutConsecutiveHyphens,
} from "./parse.ts";

/** What the generator keeps of `terraform providers schema -json` for one resource type. */
export interface SchemaType {
  /** Top-level argument names. */
  attributes: string[];
}

export interface AztftEntry {
  management_plane?: { provider: string; types: string[] };
}

export interface AvmEntry {
  resource_type: string;
  validation_complete: boolean;
  regex: string | null;
  min_length: number | null;
  max_length: number | null;
}

export interface CurationEntry {
  reason: string;
  /** Overrides the type aztft gives. */
  vendor_type?: string;
  /** A row label of Microsoft's abbreviation table, or null for deliberately none. */
  abbreviation_row?: string | null;
  abbreviation_variants?: { when: Condition; abbreviation_row: string }[];
  /** Must be a number Microsoft's length cell for this type states. */
  min_length?: number;
  max_length?: number;
  /**
   * Microsoft's characters cell with the one stray character its page has in front of it
   * (a `|n` typed for a line break) taken off. The generator refuses anything else: the text
   * must be the cell's own words minus at most the first character.
   */
  allowed_characters?: string;
  /** The Terraform `name` is not the Azure resource name, so Microsoft's rules do not apply to it. */
  exclude_rules?: true;
}

export interface Inputs {
  schema: Record<string, SchemaType>;
  aztft: Record<string, AztftEntry>;
  avm: Record<string, AvmEntry>;
  abbreviations: AbbreviationRow[];
  nameRules: NameRuleRow[];
  curation: Record<string, CurationEntry>;
}

export interface Report {
  /** Types whose vendor type has several plain abbreviation rows and no curation. */
  ambiguousAbbreviation: string[];
  /** Types with a rules row whose length cell is not a plain "min-max". */
  unparsedLength: string[];
  /** Types where the AVM data and Microsoft's page disagree on the length. */
  avmLengthDisagreement: string[];
  /** Types whose AVM variants carry different regular expressions. */
  avmPatternConflict: string[];
  /** Types aztft does not map to a vendor type. */
  noVendorType: string[];
  /**
   * Rows read from Microsoft's pages that no Terraform type uses: their Azure type is
   * not the vendor type of any azurerm resource, and no curation names the row.
   */
  unconsumedRows: string[];
}

export interface BuildResult {
  resources: Record<string, ResourceEntry>;
  report: Report;
}

const key = (armType: string): string => armType.toLowerCase();

function groupBy<T>(items: T[], by: (t: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = by(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

export function build(inputs: Inputs): BuildResult {
  const errors: string[] = [];
  const report: Report = {
    ambiguousAbbreviation: [],
    unparsedLength: [],
    avmLengthDisagreement: [],
    avmPatternConflict: [],
    noVendorType: [],
    unconsumedRows: [],
  };

  const abbreviationsByType = groupBy(inputs.abbreviations, (r) => key(r.armType));
  const rowByLabel = new Map(inputs.abbreviations.map((r) => [r.label, r]));
  const rulesByType = new Map<string, NameRuleRow>();
  for (const row of inputs.nameRules) {
    // The page lists a few types twice (for example once per API surface); the
    // first row is the general one.
    if (!rulesByType.has(key(row.armType))) rulesByType.set(key(row.armType), row);
  }
  const avmByType = groupBy(Object.values(inputs.avm), (e) => key(e.resource_type));

  const labelled = (tf: string, label: string): AbbreviationRow | undefined => {
    const row = rowByLabel.get(label);
    if (!row)
      errors.push(
        `${tf}: curation names abbreviation row "${label}", which Microsoft's table does not have`,
      );
    return row;
  };

  for (const tf of Object.keys(inputs.curation)) {
    if (!inputs.schema[tf])
      errors.push(`${tf}: curated, but the provider has no such resource with a name`);
  }

  const resources: Record<string, ResourceEntry> = {};
  for (const tf of Object.keys(inputs.schema).sort()) {
    const schemaType = inputs.schema[tf]!;
    const curation = inputs.curation[tf];
    const plane = inputs.aztft[tf]?.management_plane;
    const vendorType =
      curation?.vendor_type ?? (plane ? `${plane.provider}/${plane.types.join("/")}` : null);
    if (!vendorType) report.noVendorType.push(tf);

    // Abbreviation.
    let abbreviation: string | null = null;
    let variants: AbbreviationVariant[] = [];
    if (curation && curation.abbreviation_row !== undefined) {
      abbreviation =
        curation.abbreviation_row === null
          ? null
          : (labelled(tf, curation.abbreviation_row)?.abbreviation ?? null);
    } else if (vendorType) {
      const rows = abbreviationsByType.get(key(vendorType)) ?? [];
      const plain = rows.filter((r) => !r.qualifier);
      const qualified = rows.filter((r) => r.qualifier);
      const attribute = qualified[0]?.qualifier?.attribute;
      const allSameAttribute = qualified.every((r) => r.qualifier?.attribute === attribute);
      if (
        qualified.length > 0 &&
        attribute &&
        allSameAttribute &&
        schemaType.attributes.includes(attribute)
      ) {
        variants = qualified.map((r) => ({
          when: { path: attribute, equals: r.qualifier!.value },
          abbreviation: r.abbreviation,
        }));
      }
      if (plain.length === 1) abbreviation = plain[0]!.abbreviation;
      else if (plain.length > 1 || (qualified.length > 0 && variants.length === 0)) {
        report.ambiguousAbbreviation.push(
          `${tf} (${vendorType}): ${rows.map((r) => `${r.abbreviation} "${r.label}"`).join(", ")}`,
        );
      }
    }
    if (curation?.abbreviation_variants) {
      variants = curation.abbreviation_variants.flatMap((v) => {
        const row = labelled(tf, v.abbreviation_row);
        return row ? [{ when: v.when, abbreviation: row.abbreviation }] : [];
      });
    }

    // Validity rules.
    let rules: NameRules | null = null;
    const row =
      vendorType && !curation?.exclude_rules ? rulesByType.get(key(vendorType)) : undefined;
    if (
      curation?.exclude_rules &&
      (curation.min_length !== undefined || curation.max_length !== undefined)
    ) {
      errors.push(`${tf}: curation both excludes the rules and sets a length`);
    }
    if (row) {
      const parsed = parseLength(row.lengthText);
      let min = parsed?.min ?? null;
      let max = parsed?.max ?? null;
      const stated = lengthNumbers(row.lengthText);
      for (const [field, value] of [
        ["min_length", curation?.min_length],
        ["max_length", curation?.max_length],
      ] as const) {
        if (value === undefined) continue;
        if (!stated.includes(value)) {
          errors.push(
            `${tf}: curated ${field} ${value} is not a number Microsoft states ("${plainText(row.lengthText)}")`,
          );
        }
        if (field === "min_length") min = value;
        else max = value;
      }
      if (!parsed && curation?.min_length === undefined && curation?.max_length === undefined) {
        report.unparsedLength.push(`${tf}: "${plainText(row.lengthText)}"`);
      }

      const avm = (avmByType.get(key(vendorType!)) ?? []).filter((e) => e.validation_complete);
      const patterns = [...new Set(avm.map((e) => e.regex).filter((r): r is string => !!r))];
      let pattern: string | null = null;
      if (patterns.length === 1) {
        const unportable = dialectProblem(patterns[0]!);
        try {
          new RegExp(patterns[0]!);
          if (unportable) {
            report.avmPatternConflict.push(`${tf}: the AVM pattern has ${unportable}`);
          } else if (unreviewedNesting(patterns[0]!)) {
            report.avmPatternConflict.push(
              `${tf}: the AVM pattern has a repetition inside a repetition`,
            );
          } else pattern = patterns[0]!;
        } catch {
          report.avmPatternConflict.push(`${tf}: the AVM pattern does not compile`);
        }
      } else if (patterns.length > 1) {
        report.avmPatternConflict.push(`${tf}: ${patterns.length} different patterns`);
      }
      if (parsed) {
        for (const e of avm) {
          if (e.min_length !== parsed.min || e.max_length !== parsed.max) {
            report.avmLengthDisagreement.push(
              `${tf}: Microsoft ${parsed.min}-${parsed.max}, AVM ${e.min_length}-${e.max_length}`,
            );
            break;
          }
        }
      }

      const characters = plainText(row.charactersText);
      if (pattern && /consecutive hyphens/i.test(characters)) {
        const narrowed = withoutConsecutiveHyphens(pattern);
        if (narrowed) pattern = narrowed;
        else
          errors.push(
            `${tf}: Microsoft bars consecutive hyphens but the AVM pattern ${pattern} has a shape this generator cannot narrow`,
          );
      }
      const corrected = curation?.allowed_characters;
      if (
        corrected !== undefined &&
        !(characters.endsWith(corrected) && characters.length - corrected.length <= 1)
      ) {
        errors.push(
          `${tf}: curated allowed_characters must be Microsoft's text ("${characters}") without at most its first character`,
        );
      }
      rules = {
        min_length: min,
        max_length: max,
        length_text: plainText(row.lengthText),
        pattern,
        allowed_characters: corrected ?? characters,
        scope: normaliseScope(row.scopeText),
        scope_text: plainText(row.scopeText),
      };
    } else if (
      curation?.min_length !== undefined ||
      curation?.max_length !== undefined ||
      curation?.allowed_characters !== undefined
    ) {
      errors.push(`${tf}: curated rules, but Microsoft publishes no rules row for ${vendorType}`);
    }

    const entry: ResourceEntry = {
      vendor_type: vendorType,
      name_attribute: "name",
      abbreviation,
      rules,
    };
    if (variants.length > 0) entry.abbreviation_variants = variants;
    if (curation) entry.curation = curation.reason;
    resources[tf] = entry;
  }

  const vendorTypes = new Set(
    Object.values(resources).flatMap((e) => (e.vendor_type ? [key(e.vendor_type)] : [])),
  );
  const curatedLabels = new Set(
    Object.values(inputs.curation).flatMap((c) => [
      ...(c.abbreviation_row ? [c.abbreviation_row] : []),
      ...(c.abbreviation_variants ?? []).map((v) => v.abbreviation_row),
    ]),
  );
  for (const row of inputs.abbreviations) {
    if (!vendorTypes.has(key(row.armType)) && !curatedLabels.has(row.label))
      report.unconsumedRows.push(
        `abbreviation ${row.abbreviation} "${row.label}" (${row.armType})`,
      );
  }
  for (const armType of rulesByType.keys()) {
    if (!vendorTypes.has(armType))
      report.unconsumedRows.push(`name rules (${rulesByType.get(armType)!.armType})`);
  }

  if (errors.length > 0)
    throw new Error(`the Azure rule set did not build:\n  ${errors.join("\n  ")}`);
  return { resources, report };
}
