# Security Policy

`@arkwarden/nomenclature` is data and a small, dependency-free checker. It runs inside ArkWarden
Refactor in customer CI, so a malicious or wrong rule set matters: a pattern that takes exponential
time on a crafted name, a rule that lets an invalid name through a gate, or a compromised release.

## Reporting a vulnerability

**Do not open a public issue for security vulnerabilities.**

Report privately via GitHub's [private vulnerability reporting](https://github.com/arkwarden-io/arkwarden-nomenclature/security/advisories/new)
(Security → Report a vulnerability), or email <security@arkwarden.io>. Include the affected version, a
description of the impact and steps to reproduce.

## What to expect

- **Acknowledgement** within 3 working days.
- **Triage and initial assessment** within 10 working days of the report.
- **Coordinated disclosure**: a fix in a new release and a GitHub security advisory, with a CVE where one
  applies, on a timeline agreed with you. Reporters are credited unless they ask not to be.

Once triaged, we aim to ship a fix within:

| Severity | Target |
| --- | --- |
| Critical: actively exploited, or exploitable without authentication | 7 days |
| High | 30 days |
| Medium | 90 days |
| Low | the next scheduled release |

These are targets from triage, not guarantees; if we are going to miss one, we tell you rather than let the
date pass quietly.

How a security fix is released without waiting for the normal cadence is in
[EMERGENCY-RELEASE.md](EMERGENCY-RELEASE.md).

The full policy is ArkWarden Refactor's [`SECURITY.md`](https://github.com/arkwarden-io/arkwarden-refactor/blob/main/SECURITY.md), which governs this repository too.

## Safe harbour

If you make a good-faith effort to follow this policy while researching a vulnerability, we will not
pursue or support legal action against you, and we will work with you to understand and resolve the issue
quickly. Good faith means: only test against your own repositories and files, do not access, modify or
retain data that is not yours, give us reasonable time to fix before public disclosure, and stop as soon
as you have enough to write the report. If you are unsure whether something is in bounds, ask first at
<security@arkwarden.io>. Asking is always in bounds.

This is not a bug-bounty programme; we pay no monetary rewards.

## Scope

In scope: the published package (`src/`, the data and the schemas) and the workflows that test,
generate and publish it. A wrong abbreviation or length is a bug, not a vulnerability: open an issue.

## Supported versions

Fixes target the latest published version. While the package is below 1.0.0, a minor release may
contain breaking changes, which the changelog lists.
