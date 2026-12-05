# ArkWarden Nomenclature

[![Licence: Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-blue.svg)](LICENSE)
[![CI](https://github.com/arkwarden-io/arkwarden-nomenclature/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/arkwarden-io/arkwarden-nomenclature/actions/workflows/ci.yml)

**Cloud resource naming rules and abbreviations for every Terraform resource type, taken from the cloud vendor's own pages.**

For each resource type, it tells you:

- the vendor's recommended **abbreviation** (`azurerm_storage_account` → `st`);
- the **length** limits and allowed **characters** of the name, with a regular expression where one exists;
- where the name must be **unique** (globally, per subscription, per resource group, per parent resource);
- the vendor's resource type behind the Terraform type (`Microsoft.Storage/storageAccounts`).

The data is plain JSON with a JSON Schema, so any language can read it. A small TypeScript package
checks names against it.

ArkWarden Refactor uses it to report names that break the vendor's rules or your convention. It is
published separately so that anyone can use or correct it.

| Cloud | Provider | Status |
| --- | --- | --- |
| Azure | `hashicorp/azurerm` 5.16.0 | Available: 917 resource types, 352 with Microsoft's naming rules, 187 with an abbreviation ([report](data/azure/REPORT.md)) |
| Google Cloud | `hashicorp/google` | Planned |
| AWS | `hashicorp/aws` | Planned |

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

`checkName` returns `null` when there are no rules to check against, and an empty array when every
published rule holds.

From another language, read `data/azure/rules.json` from a tagged release.

## Regenerating the data

```bash
pnpm install
pnpm generate:azure   # needs terraform on PATH, for the provider schema
```

The generator fetches its inputs at the pinned commits (cached in `.cache/`), joins them, and
rewrites `rules.json` and `REPORT.md`. To take a newer Microsoft page or provider version, change
`sources.json`, regenerate, and review the diff.

## Contributing

Corrections are welcome, especially where Microsoft's page and the data disagree. Open an issue
with a link to the vendor's page, or a pull request that changes `curation.json` or `sources.json`
and the regenerated files. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Apache-2.0, see [LICENSE](LICENSE). The data contains material from Microsoft Learn (CC BY 4.0),
the Azure Verified Modules naming utility (MIT) and aztft (MPL-2.0), attributed in [NOTICE](NOTICE).
