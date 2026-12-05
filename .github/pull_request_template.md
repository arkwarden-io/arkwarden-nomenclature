<!--
Thanks for contributing. Keep the diff scoped to one concern. See CONTRIBUTING.md.
-->

## What and why

<!-- What does this change, and why? For a data change, link the vendor's page. -->

## Checklist

- [ ] The title is a [Conventional Commit](https://www.conventionalcommits.org/) (`fix(azure): ...`); the release version comes from it.
- [ ] Data changes are made in `sources.json`, `curation.json` or the generator, and the regenerated `rules.json` and `REPORT.md` are committed.
- [ ] Every curated value names the vendor row or number it rests on, with a reason.
- [ ] `pnpm lint:ci`, `pnpm typecheck`, `pnpm test:coverage` and `pnpm build` pass.
- [ ] I have read and signed the [CLA](../CLA.md) (the CLA Assistant check prompts on the first PR).
