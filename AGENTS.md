# arkwarden-nomenclature

Node **24** for development (the built package runs on Node 20 and later; Vitest needs 22.12), pnpm **11**, TypeScript **7.0.2**, Biome, Vitest. One package, `@arkwarden/nomenclature`,
Apache-2.0, published to npm. The product is the data in `data/<cloud>/rules.json`; the TypeScript
in `src/` only loads and checks it.

## Gates

```bash
pnpm lint:ci && pnpm typecheck && pnpm test:coverage && pnpm build && pnpm check:package
```

That mirrors CI. Coverage thresholds in `vitest.config.ts` are a ratchet: raise them, never lower them.

## The data is generated, never hand-edited

`data/azure/rules.json` and `data/azure/REPORT.md` come from `pnpm generate:azure`. Change the inputs
instead (the coverage table in `README.md` comes from `pnpm generate:readme`, run after any
regeneration; a test fails when it differs):

- `data/azure/sources.json` pins every input to a full commit SHA and the provider to an exact version.
  Microsoft's `cloud-adoption-framework` repository is no longer public, so its page is read from
  `data/azure/resource-abbreviations.md`, a copy at the pinned commit (`copy`). The weekly drift run
  compares its tables with the live page, which Microsoft Learn also serves as Markdown.
- `data/azure/curation.json` holds the choices a person made. Each entry needs a `reason`, and every
  abbreviation or length it sets must name a row or a number on Microsoft's page. The generator
  fails otherwise. Keep it that way: a value nobody can trace to the vendor is not a vendor rule.

`data/google/` works the same way with `pnpm generate:google` (needs git and terraform). Its
inputs are `sources.json`, `abbreviations.json` (Google's blueprint table, transcribed) and
`curation.json`, whose rules must quote Google's words: the generator checks a quote against the API
description, and the weekly drift run checks quotes from docs pages against the live page.

`data/aws/` works the same way with `pnpm generate:aws` (needs git and terraform). Its inputs are
`sources.json` and `curation.json`, whose rules quote either a member of a pinned AWS model
(`com.amazonaws.sqs#CreateQueueRequest$QueueName`, checked by the generator) or an AWS docs page
(checked weekly by the drift run).
A `member` citation may leave the quote out: the rule is then the `length` and `pattern` traits of the
member's target shape (or of the member itself), checked as any model pattern is, and nothing else
can be curated on that entry. `sources.json` `models.paths` lists every model a mapping imports and
every model a curated member cites; the generator fails on a path nothing reads.

Each `data/<cloud>/.terraform.lock.hcl` holds the hashes of the pinned provider, and the generators
run `terraform init -lockfile=readonly` with it, so they never install an unlisted binary. Bumping a
provider means moving `sources.json` and the lock file together, after vetting the release:
`terraform providers lock -platform=linux_amd64 -platform=darwin_arm64 -platform=darwin_amd64
-platform=windows_amd64` in a directory that pins the new version. The weekly drift run lists newer
provider releases as information only, and fails only when the latest vendor sources would change a
rule, a generator refuses them or a quoted page moved.

The `upstream` workflow regenerates on every pull request that touches the data or the generator
and fails when the committed files differ.

## Rules that are easy to lose

- **The vendor is the only authority.** Microsoft's pages decide abbreviations, lengths, characters
  and scope. aztft only maps types; the AVM utility only supplies compiled patterns, used when all
  its entries for a type agree. Do not add a source that invents slugs (azurecaf was rejected for
  that: its lengths disagree with Microsoft's, for example 1-63 for container registries against 5-50).
- **Google's API reference is the authority for Google Cloud.** A pattern comes only from a regular
  expression Google gives, from "RFC 1035" as Google defines it, or from a sentence form the parser
  recognises in full. Anything else stays in words with `pattern: null`, because `name-invalid` in
  Refactor is a verified finding: a pattern stricter than Google rejects names Google accepts.
- **AWS's API models are the authority for AWS.** tflint-ruleset-aws only maps arguments to model
  shapes. AWS publishes no abbreviations: never add one. A resource with no name argument is named
  by `tags.Name`, with no rules. An argument such as `function_name` is the type's own name only when
  the type's name ends with its stem; on `aws_lambda_permission` it names the function.
  `name` is the type's own unless the type attaches to or reports on another resource (`_policy`,
  `_association`, `_status`...) and tflint-ruleset-aws sends `name` as a shape about something else
  (`aws_ssm_association.name` is a `DocumentARN`; the type's own is `association_name`).
- **Patterns must not backtrack without limit.** Refactor runs them on pull-request text. The AWS
  generator refuses unanchored patterns, nested repetition (a repeated group that can read one text
  two ways counts) and two overlapping repetitions side by side (`^.*\S.*$`), after writing `\s`,
  `\S` and `.` as explicit classes and splitting the one common ambiguous shape. The Google and
  Azure generators refuse nested repetition too, except the reviewed patterns listed in
  `scripts/aws/parse.ts`; `test/patterns.test.ts` checks every pattern of every cloud for both
  shapes and times it against hostile names ending in each kind of invalid character, some built
  from the pattern's own characters.
  `checkName` runs the length rules first and skips the pattern for a name over the maximum or
  over 4096 characters.
- **A reserved prefix or suffix is data, not a pattern.** When the vendor forbids a name start or end
  (`sg-`, `internal-`, S3's `xn--`), set `forbidden_prefixes` or `forbidden_suffixes` in the curation
  with the vendor's words in the quote (the generator checks each affix is in the quote). They are compared
  exactly; set `affixes_case_insensitive` only when the vendor says names are case-insensitive.
- **Patterns must run in RE2** (Go reads the same JSON): no lookarounds, back-references or `\p{…}`.
- **Unknown is not valid.** `rules: null` and `checkName` returning `null` mean "cannot check".
  Never default a missing rule to a permissive one.
- **Parsers fail loudly.** A table row they do not understand throws. Do not change that to a skip:
  a silently dropped row is a rule that disappears.
- Licences: the data carries CC BY 4.0, CC BY-SA 4.0 (quoted S3 sentences), MIT, MPL-2.0 and Apache-2.0 material; `NOTICE` attributes it. A new
  source needs its licence in `sources.json`, `NOTICE` and the README.

## Releases

release-please owns `version`, `CHANGELOG.md` and `.release-please-manifest.json`. Commit and PR
titles are Conventional Commits; there are no attribution trailers.
