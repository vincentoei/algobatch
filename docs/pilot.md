# Private pilot record for #29

**Rollout remains open.** No owner sign-off, live authorization, recruiter observations or timings have been supplied for this build. The [manual baseline](discovery-baseline.csv) has five empty rows. No incident audit has been recorded. No rates can be inferred from automated tests.

## Packaged regression evidence

Run `npm test` with Node 24 for the unpacked application. The [Desktop workflow](../.github/workflows/desktop.yml) runs the suite after native installation and upgrade on Linux, Windows and macOS. Attach the job URL, commit, version, OS and reviewer for each platform before signing off. A configured job alone leaves the result open.

### 2026-12-21 controlled checks

Codex ran the following on Ubuntu 24.04.4 LTS x64 under WSL2 with Node 24.22.2 and Algobatch 0.2.0. The reruns overlap the full suite.

| Check | Observed result |
| --- | --- |
| Linux packaged directory, initial #29 suite | `npm test` passed all 186 Playwright tests in 31.1 minutes. The injected wrong Answer Key left 126/127 questions verified and blocked the affected Module. |
| Review fixes in `d9ee754` | Typecheck, all 101 Vitest tests and 12 affected Playwright cases passed. The rerun covered decimal savings at exactly 60% and Indonesian library selection through human publication. |
| Linux AppImage, isolated build of `d9ee754` | Both staging checks passed on the 0.1.0 version fixture. The verified replacement matched the 0.2.0 build byte for byte. All 13 selected checks passed after replacement, including retained activation and local records, presets, bilingual Essay recovery, conflicts, pause and resume, mixed order and publication handoff. |
| Open platform checks | Linux used extract-and-run and controlled credentials. FUSE launch, native prompts, real keyring and independent installation remain open. Windows and macOS have no #29 branch results. The [base workflow](https://github.com/vincentoei/algobatch/actions/runs/50805414016) predates these cases. |

| Area | Controlled evidence in [desktop tests](../tests/desktop.spec.ts) |
| --- | --- |
| Modules only | English and Indonesian inline Essay correction and recovery on one identity, batch pause and resume, 127-question wrong-key detection |
| Existing Modules only | Library selection by identity, Indonesian draft and cancellation, verified handoff and simulated human Save, English delayed redirect and read-only recheck |
| Mixed Assessment | Both languages check two creations interleaved with two chosen identities, one form opening and no automatic publication |
| Presets and access | Preset persistence across both languages, activation, replay, revocation, unavailable secure storage, blocked builds |
| Competing devices | Both languages stop before creation on conflict. [Two PostgreSQL clients](../tests/activation.test.ts) independently exercise atomic reservations and revocation. |

## Outstanding live checks

[Discovery](discovery-report.md) covers one Ubuntu session, selected question formats, an Essay restored on the same identity, and a separately authorized human publication. That approval expired with the trial. Keep all rows open until new evidence is recorded.

| Open area | Evidence to capture privately |
| --- | --- |
| Permission and cleanup | Owner, permitted tenant, approved synthetic names, scope including publication, expiry, retained records and cleanup owner |
| Access and concurrency | Stable account identity, device fallback, concurrent limits, logout and expiry on each platform |
| Search and capacity | Pagination under active filters, slot and question limits, quotas, tenant alternatives and deadline timezone |
| Authoring | Multiline round trip, alternate Essay formats, AI prerequisites, credit approval and confirmation |
| Recovery and publication | Interrupted write reconciled to one identity, ambiguous publication resolved by fresh list and detail, no repeat Save |
| Platform | Native installation, upgrade, secure storage and both display languages on each OS |

Use only expressly authorized synthetic records for live work. Check the organization and capacity before approval. Keep credentials, workbook content, screenshots, raw history and remote identities on the original device. Never invite candidates or access participant data. Only the recruiter publishes. Stop on a retry duplicate, unintended publication or critical discrepancy at handoff. Preserve evidence and reconcile before any retry.

## Owner and recruiter sessions

1. Owner runs the [release cases](acceptance-criteria.md), records failures and verifies fixes before inviting recruiters. Record the build, OS, language, case, expected and observed result, date, reviewer and local evidence reference.
2. Time five representative manual Assessments first. Repeat with automation using the same content, question types and reuse mix under distinct approved names. Record each phase in minutes for both arms, from prepared input through formatting, login, correction, entry, review and human publication. Pause the active clock during unattended work. Keep unmatched trials visible in the worksheet with a reason.
3. For a controlled exercise the maintainer can run `node scripts/pilot-workbook.ts Trial01` with a fresh alphanumeric ID. Give each recruiter a separate generated file from `inputs/`. Three 42-question Multiple Choice Modules and one paragraph Essay require 80 minutes of Assessment duration. Confirm tenant support first. The reference key is B for every choice and the missing prompt is “Explain 1 + 1.” The workbook deliberately contains Z at Multiple Choice L4 and a blank Essay B4. Record whether the recruiter locates and fixes both independently.
4. At least three nontechnical recruiters independently install, activate, correct, prepare, verify and review all four Modules and 127 questions without developer intervention. Record unsuccessful attempts and assistance too. Check order, settings, content and Answer Keys. For at least three authorized workflows confirm the outcome against refreshed list and detail identity, status, title, duration and order. Leave ambiguous outcomes open.
5. Audit a sample manually against source and first read-back. Count missing comparisons and record reasons. Include failed or interrupted creation Runs in the denominator. Only completed Runs without unscheduled intervention count as unattended. Planned approvals are allowed.

Keep one local row per observation and append reruns. Broader rollout requires owner review of the evidence, resolved findings and passing reruns.

| Stage | Trial / build / OS / language | Observed result or feedback | Owner / fix | Rerun build / result / evidence |
| --- | --- | --- | --- | --- |
| Owner testing | Pending | Open | — | — |
| Private pilot | Pending | Open | — | — |
| Month follow-up | Pending | Open | — | — |

## Local measurement report

Run `npm run pilot -- runs/pilot.json` on the maintainer's computer. Use a private JSON file of de-identified totals and unique local aliases. The following example illustrates **synthetic** partial input.

```json
{
  "pairs": [{ "job": "T1", "manual": 100, "automated": 40, "unattended": 12 }],
  "recruiters": ["R1"],
  "confirmed": ["W1"],
  "fields": { "expected": 250, "compared": 200, "matching": 199 },
  "auditedFields": 10,
  "runs": { "started": 10, "unattended": 9 },
  "incidents": { "retryDuplicates": 0, "unintendedPublications": 0, "criticalHandoffs": 0 }
}
```

Include only matched jobs, qualifying independent recruiters and authorized confirmed workflow aliases. Include all first-read field counts, started Module creation Runs and incidents across the period, even outside matched pairs. Omit unknown counts or groups until measured. Enter zero incidents only after auditing. The script checks counts and uniqueness. The owner must verify the underlying observations and investigate coverage gaps.

The report uses fractions. Savings use matched active totals, accuracy uses compared fields, coverage uses expected fields and unattended share uses started Runs. The pilot requires 60%, 99.5% and 90% respectively for savings, accuracy and unattended share. For a separate full UTC calendar month add a `month` field in `YYYY-MM` format and use that month's data. Targets rise to 80%, 99.9% and 95%. The month must have ended. Pilot recruitment quotas apply only to the initial pilot.

An empty input reports `open`. Missing evidence, a zero denominator, below-target results, invalid input and stops all exit nonzero. A single known incident takes precedence over incomplete samples. A successful exit indicates quantitative targets only. Review the platform, live and feedback records before any rollout decision.
