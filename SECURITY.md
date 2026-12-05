# Security Policy

`@arkwarden/nomenclature` is data and a small, dependency-free checker. It runs inside ArkWarden
Refactor in customer CI, so a malicious or wrong rule set matters: a pattern that takes exponential
time on a crafted name, a rule that lets an invalid name through a gate, or a compromised release.

## Reporting a vulnerability

**Do not open a public issue for security vulnerabilities.**

Report privately via GitHub's [private vulnerability reporting](https://github.com/arkwarden-io/arkwarden-nomenclature/security/advisories/new)
(Security → Report a vulnerability). Include the affected version, a description of the impact and
steps to reproduce.

## What to expect

Acknowledgement within 3 working days, triage within 10 working days, and a coordinated disclosure
timeline agreed with you. The full policy, including the safe-harbour terms for good-faith research,
is ArkWarden Refactor's [`SECURITY.md`](https://github.com/arkwarden-io/arkwarden-refactor/blob/main/SECURITY.md),
which governs this repository too.

## Scope

In scope: the published package (`src/`, the data and the schemas) and the workflows that test,
generate and publish it. A wrong abbreviation or length is a bug, not a vulnerability: open an issue.

## Supported versions

Fixes target the latest published version. While the package is below 1.0.0, a minor release may
contain breaking changes, which the changelog lists.
