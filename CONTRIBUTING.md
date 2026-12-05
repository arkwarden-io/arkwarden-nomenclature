# Contributing to ArkWarden Nomenclature

By participating in this project you agree to abide by the [Code of Conduct](CODE_OF_CONDUCT.md).

## The most useful contribution: a correction

If a name rule or abbreviation here disagrees with the vendor's page, open an issue with:

- the Terraform resource type;
- what the data says and what the vendor says;
- a link to the vendor's page (the exact row, if you can).

The vendor's page is the authority. If the page itself is wrong or unclear, say so too; the fix may
be a curated choice with its reason, or a report to the vendor.

## Contributor License Agreement (required)

All contributions are accepted under the [Contributor License Agreement](CLA.md). Signing is
automated by the **CLA Assistant** workflow: on your first pull request, comment

> I have read the CLA Document and I hereby sign the CLA

once, and it covers all your future pull requests.

## Development setup

Node **24** and pnpm **11** (pinned in [`package.json`](package.json)):

```bash
corepack enable
pnpm install --frozen-lockfile
```

## Submitting a change

1. Fork the repository and create a branch.
2. Change the inputs, not the output: `data/<cloud>/sources.json`, `data/<cloud>/curation.json`, or
   the generator in `scripts/`. Then regenerate (`pnpm generate:azure`, which needs `terraform`)
   and commit the regenerated `rules.json` and `REPORT.md` with your change.
3. Every curated entry needs a `reason`, and every value it sets must be one the vendor's page
   states. The generator refuses anything else.
4. Ship new behaviour with a test. Don't weaken or delete a test to go green.
5. Run the checks CI runs:

   ```bash
   pnpm lint:ci
   pnpm typecheck
   pnpm test:coverage
   pnpm build
   pnpm check:package
   ```

6. Use a [Conventional Commits](https://www.conventionalcommits.org) title, for example
   `fix(azure): take the WAF policy abbreviation from Microsoft's table`.

## Releases

release-please reads the commit subjects on `main`, opens a release pull request, and merging it
publishes to npm. Don't hand-edit `version`, `CHANGELOG.md` or `.release-please-manifest.json`.

## Pinning GitHub Actions

Pin every third-party action to a full commit SHA with a version comment
(`uses: actions/checkout@<sha> # v7.0.1`). CI runs pinact and zizmor over the workflows.

## Reporting security issues

Don't open a public issue. Follow [SECURITY.md](SECURITY.md).
