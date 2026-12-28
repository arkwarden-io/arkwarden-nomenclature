<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/arkwarden-io/.github/main/brand/logo-white.svg">
  <img alt="ArkWarden" src="https://raw.githubusercontent.com/arkwarden-io/.github/main/brand/logo-black.svg" width="240">
</picture>

# ArkWarden Nomenclature

[![Licence: Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-blue.svg)](LICENSE)
[![CI](https://github.com/arkwarden-io/arkwarden-nomenclature/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/arkwarden-io/arkwarden-nomenclature/actions/workflows/ci.yml)

**Cloud resource naming rules and abbreviations for every Terraform resource type, taken from the cloud vendor's own pages.**

For each resource type, it tells you:

- the vendor's recommended **abbreviation** (`azurerm_storage_account` → `st`);
- the **length** limits and allowed **characters** of the name, with a regular expression where one exists;
- where the name must be **unique** (globally, per subscription or project, per resource group, per parent resource);
- the vendor's resource type behind the Terraform type (`Microsoft.Storage/storageAccounts`, `compute.googleapis.com/Network`);
- the Terraform argument that holds the name (`name`, `project_id` for `google_project`, `bucket` for `aws_s3_bucket`, or `tags.Name` for an AWS resource named by its `Name` tag).

The data is plain JSON with a JSON Schema, so any language can read it. A small TypeScript package
checks names against it.

ArkWarden Refactor uses it to report names that break the vendor's rules or your convention. It is
published separately so that anyone can use or correct it.

<!-- coverage:start -->
| Cloud | Provider | Status |
| --- | --- | --- |
| Azure | `hashicorp/azurerm` 5.16.0 | Available: 917 resource types, 353 with Microsoft's naming rules, 188 with an abbreviation ([report](data/azure/REPORT.md)) |
| Google Cloud | `hashicorp/google` 8.12.0 | Available: 694 resource types, 313 with Google's naming rules, 16 with an abbreviation ([report](data/google/REPORT.md)) |
| AWS | `hashicorp/aws` 6.75.0 | Available: 1,119 resource types, 416 with AWS's naming rules, 284 named by their `Name` tag; AWS publishes no abbreviations ([report](data/aws/REPORT.md)) |
<!-- coverage:end -->

## Where the data comes from

Every abbreviation, length, character rule and scope comes from the vendor. For Azure, that means
Microsoft's two pages:

- [Abbreviation recommendations for Azure resources](https://learn.microsoft.com/azure/cloud-adoption-framework/ready/azure-best-practices/resource-abbreviations) (Cloud Adoption Framework);
- [Naming rules and restrictions for Azure resources](https://learn.microsoft.com/azure/azure-resource-manager/management/resource-name-rules).

Both are read from their Markdown source at a pinned commit ([`data/azure/sources.json`](data/azure/sources.json)).
Two other inputs connect them to Terraform, and decide nothing on their own:

- [aztft](https://github.com/magodo/aztft) maps each `azurerm` resource type to its Azure resource type.
- The [Azure Verified Modules naming utility](https://github.com/Azure/terraform-azure-avm-utl-naming) provides the regular expressions it compiled from Microsoft's character rules. A pattern is used only when all of its entries for the Azure type agree.

Where Microsoft's pages do not decide on their own, a person decides in
[`data/azure/curation.json`](data/azure/curation.json). Examples are a Terraform type that maps to
an Azure type with several abbreviations, or a length stated in words. Each choice gives its reason
and names the Microsoft row or number it rests on. The generator refuses a choice that is not on
the page.

Everything the generator could not settle is listed in [`data/azure/REPORT.md`](data/azure/REPORT.md).
An entry with no rules has `"rules": null`: unknown is never presented as valid.

### Google Cloud

Google publishes no naming table like Microsoft's. Its rules are in the API reference, field by
field, so the generator reads them from there:

- **Rules** come from the descriptions in Google's [API discovery documents](https://developers.google.com/discovery),
  the text the API reference pages are built from, read from [google-api-go-client](https://github.com/googleapis/google-api-go-client)
  at a pinned commit. For each resource the generator reads the create call's ID parameter (`serviceId`)
  and the resource's own field. A length is taken from Google's numbers; a pattern only from a regular
  expression Google gives, from "RFC 1035" (which Google's Compute Engine reference defines as
  `[a-z]([-a-z0-9]*[a-z0-9])?`, 1-63 characters), or from a handful of sentence forms Google repeats
  ("must start with a lowercase letter followed by up to 62 lowercase letters, numbers, or hyphens").
  Any other sentence stays in words, with no pattern: a guessed pattern could reject a name Google accepts.
- **Abbreviations** come from the naming table of Google's [enterprise foundations blueprint](https://docs.cloud.google.com/architecture/blueprints/security-foundations/summary#naming-conventions)
  (`vpc`, `sn`, `fw`, `cr`, `prj`, `sa`, `bkt`, …), transcribed in [`data/google/abbreviations.json`](data/google/abbreviations.json).
  It covers the foundation resources only, so most Google types have no abbreviation.
- The provider's own `*_meta.yaml` files map each Terraform type to the API resource it creates.
  A type that edits part of another type's resource (`google_compute_router_nat`) gets neither
  that resource's rules nor its abbreviation.

Where the API reference is silent, [`data/google/curation.json`](data/google/curation.json) may add a
rule from a Google docs page (Cloud Storage bucket names). Every curated rule quotes Google's words,
and the generator refuses a quote that is not in the API description; quotes from docs pages are
checked against the live page every week. Open items are in [`data/google/REPORT.md`](data/google/REPORT.md).

Every pattern in the data runs in JavaScript without flags and in Go's RE2: no lookarounds,
back-references, Unicode classes, or `\s`, `\S` and `.` (which the two read differently; the data
spells them out as classes, apart from the whole-class `[\s\S]`, which means every character in both). A test runs every pattern against long names built to make a
backtracking engine slow, because Refactor runs them on names from pull requests. The checker also
runs the length rules first and never hands a pattern a name over its maximum or over 4096 characters.

### AWS

AWS publishes no naming table and no abbreviations. Its rules are in its API models, field by field.

- **Rules** come from the `length` and `pattern` of the field the name is sent as, in AWS's
  [API models](https://github.com/aws/api-models-aws) (Smithy, pinned to a commit).
  [tflint-ruleset-aws](https://github.com/terraform-linters/tflint-ruleset-aws) says which model field
  each Terraform argument is. A pattern is kept only when it is anchored, runs the same way in
  JavaScript and RE2, and cannot backtrack without limit (no repetition inside a repetition, no two
  overlapping repetitions side by side); otherwise only the length is checked.
- **Where the model field is a plain `String`**, [`data/aws/curation.json`](data/aws/curation.json)
  quotes the create call's documentation in the same pinned model (SQS queues, SNS topics, load
  balancers, RDS, ElastiCache, security groups) or the S3 bucket naming page. The generator checks
  every quote against the model, and the weekly drift run checks the page.
- **Where tflint-ruleset-aws maps no shape**, curation can cite the create call's input member
  (`com.amazonaws.codebuild#CreateProjectInput$name`) with no quote. The rule is then the `length`
  and `pattern` of that member's target shape (`ProjectName`), which the entry's words name; the
  same checks on the pattern apply. Models that only such a citation reads are pinned too.
- **Many AWS resources have no name argument**: their console name is the `Name` tag
  (`aws_instance`, `aws_vpc`, `aws_subnet`). Their entry has `name_attribute: "tags.Name"` and no
  rules. A tag changes in place, so renaming one never replaces the resource.
- **Reserved prefixes and suffixes** (`xn--` and `-s3alias` on S3 buckets, `sg-` on security groups,
  `internal-` on load balancers) are set in curation as `forbidden_prefixes` and `forbidden_suffixes`;
  each must appear in the quoted words.
- **Scope**: AWS's API models state no uniqueness rule, so an `aws` entry has `scope: "other"` with an empty `scope_text`, which means unknown, unless curation quotes a docs page that says where the name is unique (S3 buckets: `global`).
- **No abbreviations**: every `aws` entry has `abbreviation: null`. Use your own `pattern`.

Open items are in [`data/aws/REPORT.md`](data/aws/REPORT.md).

## The data

[`data/azure/rules.json`](data/azure/rules.json), described by [`schema/rules.schema.json`](schema/rules.schema.json):

```json
{
  "azurerm_storage_account": {
    "vendor_type": "Microsoft.Storage/storageAccounts",
    "name_attribute": "name",
    "abbreviation": "st",
    "rules": {
      "min_length": 3,
      "max_length": 24,
      "length_text": "3-24",
      "pattern": "^(?:[a-z0-9]|[a-z0-9][a-z0-9]*[a-z0-9])$",
      "allowed_characters": "Lowercase letters and numbers",
      "scope": "global",
      "scope_text": "global"
    },
    "curation": "\"VM storage account\" is a role (boot diagnostics), not something the resource's arguments show."
  },
  "azurerm_cognitive_account": {
    "abbreviation": null,
    "abbreviation_variants": [
      { "when": { "path": "kind", "equals": "OpenAI" }, "abbreviation": "oai" },
      { "when": { "path": "kind", "equals": "AIServices" }, "abbreviation": "aif" }
    ]
  }
}
```

Some abbreviations depend on the resource's arguments: an Azure OpenAI account is a cognitive
account of kind `OpenAI`. `abbreviation_variants` are tried in order before `abbreviation`.
Their `path` goes through nested blocks (`capabilities.name`), and a variant holds when any value
on that path matches.

`allowed_characters` holds only the vendor's words, and is empty when the vendor states the rule as
data rather than in words (most AWS entries). The package's own words about a rule, such as where it
was read from, are in the optional `note`.

On AWS and Google Cloud, `source_path` is the file a rule was read from, relative to the root of the
repository that `sources` pins (aws/api-models-aws or googleapis/google-api-go-client). The link to it
is `https://github.com/<repository>/blob/<commit>/<source_path>`, with the commit of that source's
URL. It is absent when the rule comes from a docs page.

Some vendors reserve a name prefix or suffix (an S3 bucket cannot start with `xn--`, a security group
cannot start with `sg-`). Patterns in the data stay portable, with no lookahead, so `rules` lists these
separately:

```json
"rules": {
  "forbidden_prefixes": ["sg-"],
  "affixes_case_insensitive": true
}
```

`forbidden_prefixes` and `forbidden_suffixes` are optional arrays: a name that starts or ends with
one is rejected by the vendor. They are compared exactly, unless the vendor says names are
case-insensitive; then `affixes_case_insensitive` is `true` and case is ignored. Both are absent when
the vendor states none.

## Using it from TypeScript

```bash
npm install @arkwarden/nomenclature
```

```ts
import { azureResource } from "@arkwarden/nomenclature/azure";
import { abbreviationFor, checkName } from "@arkwarden/nomenclature/check";

const storage = azureResource("azurerm_storage_account")!;
checkName(storage, "st-app-prod");
// [{ code: "characters", message: '"st-app-prod" breaks the character rule: Lowercase letters and numbers' }]

abbreviationFor(azureResource("azurerm_cognitive_account")!, { kind: "OpenAI" }); // "oai"
```

`checkName` returns `null` when there are no rules to check against (no rules at all, or rules that
only describe the name in words: no length, pattern or reserved affix), and an empty array when every
published rule holds. A maximum at the 32-bit limit (2147483647) is read as no maximum. A violation's `code` is `too_short`, `too_long`, `characters` or `reserved` (the name
starts or ends with a prefix or suffix the vendor reserves; the message names it).

Google Cloud and AWS work the same way, with `googleResource` from `@arkwarden/nomenclature/google`
and `awsResource` from `@arkwarden/nomenclature/aws`.
The name is in the argument `name_attribute` names:

```ts
import { googleResource } from "@arkwarden/nomenclature/google";

const project = googleResource("google_project")!; // name_attribute: "project_id", abbreviation: "prj"
checkName(project, "prj-c-logging-a1b2"); // []

import { awsResource } from "@arkwarden/nomenclature/aws";

checkName(awsResource("aws_s3_bucket")!, "My_Logs"); // a "characters" violation
awsResource("aws_instance")!.name_attribute; // "tags.Name"
```

From another language, read `data/<cloud>/rules.json` from a tagged release.

## Regenerating the data

```bash
pnpm install
pnpm generate:azure    # needs terraform on PATH, for the provider schema
pnpm generate:google   # also needs git, for the provider's metadata files
pnpm generate:aws      # also needs git, for the models and mappings
```

The generator fetches its inputs at the pinned commits (cached in `.cache/`), joins them, and
rewrites `rules.json` and `REPORT.md`. To take a newer vendor page or provider version, change
`sources.json`, regenerate, and review the diff.

## Contributing

Corrections are welcome, especially where the vendor's page and the data disagree. Open an issue
with a link to the vendor's page, or a pull request that changes `curation.json` or `sources.json`
and the regenerated files. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Apache-2.0, see [LICENSE](LICENSE). The data contains material from Microsoft Learn (CC BY 4.0),
the Azure Verified Modules naming utility (MIT), aztft (MPL-2.0), the Google Cloud documentation
(CC BY 4.0), Google's API discovery documents as published in google-api-go-client (BSD-3-Clause)
terraform-provider-google (MPL-2.0), AWS's API models (Apache-2.0), the Amazon S3 User Guide
(CC BY-SA 4.0, for the quoted bucket rule) and tflint-ruleset-aws (MPL-2.0), attributed in [NOTICE](NOTICE).

## Trade marks

ArkWarden™ is a trade mark of ArkWarden Ltd. Terraform is a trademark of HashiCorp, Inc. AWS is a trademark of Amazon.com, Inc. or its affiliates. Azure is a trademark of Microsoft Corporation. Google Cloud is a trademark of Google LLC. Other names are trademarks of their owners. ArkWarden is not affiliated with, endorsed by or sponsored by any of them; their names are used only to say what the software works with.
