// SPDX-License-Identifier: Apache-2.0

/**
 * Where a name must be unique.
 *
 * - `global`: across the whole cloud (it usually becomes part of a DNS name).
 * - `tenant`, `subscription`, `project`, `resource_group`, `region`: within that container.
 * - `parent`: within the parent resource named in `scope_text`.
 * - `other`: the vendor's wording does not reduce to one of the above; read `scope_text`.
 *
 * AWS's API models state no uniqueness, so most AWS entries are `other` with an empty `scope_text`, which means unknown.
 */
export type Scope =
  | "global"
  | "tenant"
  | "subscription"
  | "project"
  | "resource_group"
  | "region"
  | "parent"
  | "other";

/**
 * A condition on a resource's Terraform arguments. `path` is dotted through nested
 * blocks (`capabilities.name`); it holds when ANY value it reaches matches.
 */
export type Condition = { path: string; equals: string } | { path: string; present: true };

export interface AbbreviationVariant {
  when: Condition;
  abbreviation: string;
}

/** The vendor's validity rules for a resource's name. */
export interface NameRules {
  min_length: number | null;
  max_length: number | null;
  /** The length as the vendor states it, for the cases a min and max cannot express. */
  length_text: string;
  /** A regular expression for the allowed characters, or null when none is published. */
  pattern: string | null;
  /** The vendor's own words on the allowed characters; empty when the vendor gives none. */
  allowed_characters: string;
  /** This package's words about the rule, such as where it was read from. Never a quote. */
  note?: string;
  scope: Scope;
  /** The vendor's own wording of the scope, e.g. "storage account". */
  scope_text: string;
  /**
   * The file the rule was read from, relative to the root of the repository of the cloud's
   * pinned API input in `sources` (aws/api-models-aws, googleapis/google-api-go-client).
   * Absent when the rule comes from a docs page, and on Azure, whose source URL is the file.
   */
  source_path?: string;
  /**
   * Prefixes the vendor reserves: a name that starts with one is rejected on apply.
   * Kept apart from `pattern` because the data's patterns stay portable (no lookahead).
   */
  forbidden_prefixes?: string[];
  /** Suffixes the vendor reserves: a name that ends with one is rejected on apply. */
  forbidden_suffixes?: string[];
  /**
   * True when the vendor says names are case-insensitive: the affixes above are then
   * compared ignoring case. Absent, they are compared exactly.
   */
  affixes_case_insensitive?: true;
}

export interface ResourceEntry {
  /** The vendor's resource type, e.g. `Microsoft.Storage/storageAccounts`; null when unknown. */
  vendor_type: string | null;
  /**
   * The Terraform argument that holds the cloud name, or a key of a map argument:
   * `tags.Name` for an AWS resource whose name is its `Name` tag.
   */
  name_attribute: string;
  /** The vendor's recommended abbreviation, or null when it publishes none for this type. */
  abbreviation: string | null;
  /** Abbreviations that depend on the resource's arguments, checked in order before `abbreviation`. */
  abbreviation_variants?: AbbreviationVariant[];
  /** Null when the vendor publishes no naming rules for this type. */
  rules: NameRules | null;
  /** Why this entry was curated by hand, when it was. */
  curation?: string;
}

export interface Source {
  name: string;
  url: string;
  licence: string;
}

export interface RuleSet {
  cloud: "azure" | "aws" | "google";
  provider: { source: string; version: string };
  sources: Source[];
  resources: Record<string, ResourceEntry>;
}
