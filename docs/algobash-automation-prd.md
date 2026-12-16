# Algobatch · Product requirements v1.0

16 December 2026 · Owner Vincent Oei · Internal desktop application · Approved scope, pending live discovery

A recruiter starts with prepared Excel questions and finishes with verified Company Modules or an assembled assessment ready for personal review in Algobash. Algobatch handles repetitive entry, answer keys and verification. The recruiter decides whether to publish.

**First launch is in English.** Settings → Language offers Bahasa Indonesia. Remember the preference on this laptop. Interface language, Algobash dashboard language and module content language are independent.

## 1. Outcome and audience

Nontechnical recruiters work on personal Windows, macOS and Linux laptops. They need to complete the workflow without terminal commands, developer tools or engineering help. One recruiter can prepare, review and publish. A maintainer handles device access and releases separately.

The reference job is one assessment with four modules and 127 questions. This comes from a real workload and sets no capacity limit. Measure active time from the prepared spreadsheet through publication, including reformatting, corrections and review. Track unattended time separately.

| Pilot measure | Release target | Longer term |
| --- | ---: | ---: |
| Active time saved | ≥60% | ≥80% |
| Accuracy of compared fields | ≥99.5% | ≥99.9% |
| Module creation runs without intervention | ≥90% | ≥95% |
| Known critical discrepancies at handoff | 0 | 0 |
| Retry-induced duplicates | 0 | 0 |
| Unintended publications | 0 | 0 |

Use the [measurement and release tests](acceptance-criteria.md). No fixed execution-time promise applies before measurement.

## 2. Recruiter workflows

| Goal | Starting point | Successful endpoint |
| --- | --- | --- |
| Create modules only | New Import with new module rows | Verified modules and report, no assessment opened |
| Assemble existing modules | Create Assessment and search the library | Recruiter reviews and saves in Algobash |
| Combine creation and reuse | Import a workbook, optionally add existing modules | New modules verified and correct selection assembled for review |

The [guided workflow](user-flows.md) adapts to each goal. Offer a [blank Excel template](algobatch-template.xlsx) and [worked example](algobatch-sample.xlsx).

## 3. Functional requirements

| ID | Required behavior |
| --- | --- |
| FR1 · Access | Guide installation and one-time device activation. Open directly thereafter. Use the recruiter's own Algobash session, verify organization and pause for human login or 2FA as needed. |
| FR2 · Import | Accept standard .xlsx workbooks. Validate offline, group all detectable errors by sheet, row and field, suggest fixes, support inline editing, revalidation and corrected download. Preserve the original. Block automation on unresolved errors. |
| FR3 · Configure | Prefill editable settings. Provide a local role directory, reusable presets, naming suggestions and explicit proctoring choices. Show deadlines with verified cutoff and timezone. Flag unavailable settings before approval. |
| FR4 · Create | Create Multiple Choice modules with single-correct or per-option scoring and single-question Essay modules with paragraph, file upload or whiteboard responses. Offer optional AI scoring with credit notice. Verify controls and combinations in M0. |
| FR5 · Reuse | Search Company Modules and the Algobash library, including other selectable types. Show available metadata. Require unambiguous selection and preserve existing content. Resolve conflicts through reuse, versioning or removal. |
| FR6 · Assemble | Support ordered modules, applicable randomization controls and assessment settings. Recalculate counts, duration and configurable warnings as selections change. Show unknowns. Discover actual limits before enforcement. |
| FR7 · Preview | Before any write, show the organization, planned creations, reuse, settings, warnings and manual steps. Require explicit approval. Invalidate approval on material change. |
| FR8 · Execute | Use an isolated local browser. Show progress, pause and cancel. Record checkpoints, coordinate competing runs and recover without blindly repeating writes. Continue safe independent work where possible. |
| FR9 · Verify | Reload saved modules, compare accessible fields including keys, scores and whitespace. Compare the assembled form with the approved plan. Show expected and observed values, unavailable checks and actionable differences. |
| FR10 · Publish | Block handoff on discrepancies or unresolved critical checks for new content. Show the live Algobash form for final review. Only the recruiter clicks the publishing control. Confirm the outcome independently before reporting publication. |
| FR11 · Report | Provide local history, downloadable summaries, links, elapsed time, counts, statuses and recovery actions. Preserve verified modules after cancellation. Offer corrected download before clearing temporary inputs. |
| FR12 · Maintain | Provide verified updates, preserve local data and prevent automation on known incompatible versions. Keep preparation and validation available during a coordination outage. |

## 4. Content and decisions

- The [Excel contract](excel-template-spec.md) covers one optional assessment per workbook, one language per module, English or Indonesian, and plain text including Unicode, mathematical symbols, paragraphs and indented code.
- Name an individual module using role, Paket and level. BA - Paket A - Intermediate and BA - Paket B - Intermediate are variants. A correction to the first becomes BA - Paket A - Intermediate v2. Suggest the next available version and allow overrides. Assessment titles are independent.
- Preserve role abbreviation casing, check duplicates and support search and editing. Default Beginner, Intermediate and Advanced to Easy, Medium and Complex respectively only if confirmed. Allow configurable mappings and module overrides.
- Presets cover language, duration, difficulty, category, instructions and randomization. Only apply supported assessment-specific overrides to existing modules.
- Distinguish fully supported, assisted and unsupported operations. Never silently omit requested settings. Do not represent a local duration check or report-only passing score as applied remotely.

## 5. Boundaries and release

No candidate invitations, results, participant data, automatic assessment publication, editing existing modules, automatic deletion, credential collection, bypassing authentication challenges or undocumented private APIs. Google Sheets integration is excluded. Defer question generation, bilingual versions, rich formatting, images, tables, rendered LaTeX, question attachments and authoring additional module types. Candidate file responses are a separate Essay feature.

Follow the [architecture and retention rules](architecture.md). Require [discovery](discovery-checklist.md) before full implementation. Use the [milestones](implementation-roadmap.md) for private rollout. Desktop support, verified capabilities and performance are requirements awaiting evidence.

See the [glossary](../GLOSSARY.md), [interview decisions](product-decisions.md) and [archived v0.1](archive/algobash-automation-prd-v0.1.md). This version supersedes the draft.
