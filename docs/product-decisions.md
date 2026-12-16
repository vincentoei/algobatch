# Algobatch product decisions

## Round 1 · Recruiter workflow

These decisions supersede conflicting proposals in PRD v0.1. See the consolidated [PRD v1.0](algobash-automation-prd.md).

- The MVP is an internal graphical application for nontechnical recruiters and the project owner. Recruiters must be able to complete the workflow without terminal commands or hand-written JSON.
- Recruiters start with prepared questions and answers in Excel. Measure any reformatting time as part of the workflow. Question authoring is outside the MVP.
- Automate module creation, question entry, answer-key configuration, verification and assessment assembly. Include reuse of existing modules in the MVP.
- The recruiter reviews the assembled assessment and performs the final publication action. Verify the live behavior of Save during discovery.

## Round 2 · Excel import and corrections

- The team uses Microsoft 365 exclusively. Accept Excel `.xlsx` uploads only. Google Sheets integration is out of scope for the product.
- Provide a downloadable standard template that supports pasting entire columns. Each workbook covers at most one assessment and contains four worksheets named Assessment, Modules, Multiple Choice and Essay. Keep module settings on the Modules sheet and use one row per question on the question sheets.
- Prefill the graphical interface from the workbook. Recruiters can review and override title, deadline, module durations where editable, order, randomization, proctoring and existing module selections. Confirm available controls in the live dashboard.
- Use option letters for single-correct questions and separate numeric score columns for weighted options.
- Show all detected errors together with worksheet, row, field and a suggested fix. Allow inline corrections, revalidation and a corrected workbook download. Block automation until all blocking errors are resolved.
- Support one language per module, English or Indonesian. Defer bilingual versions of a question. Preserve Unicode, mathematical symbols, paragraphs, line breaks and code indentation. Check that these survive saving and reloading in Algobash. The draft verifier collapses whitespace and must be revised to detect indentation loss.
- Defer rich formatting, images, diagrams, tables, rendered LaTeX and attachments.

## Round 3 · Modules and assembly

- Support creating modules alone, assembling an assessment entirely from existing modules, and combining new and existing modules. Only assessment workflows require assessment details.
- Provide a searchable picker for Company Modules and the Algobash library. Show available metadata and retain stable remote identifiers where available. Allow reuse of other module types where supported.
- For a name collision, offer explicit reuse, creation under a different name or removal from the import. Recommend reuse only after verifying identical content. Never infer identity from a name alone. Resolve dependent references before proceeding.
- Keep existing modules read-only. To correct one, create a new version from recruiter-supplied content. Restrict overrides for reused modules to assessment-specific settings.
- Suggest module names using the team's role abbreviation, Paket label and level. Preserve capitalization, as in `BA - Paket A - Intermediate` and `PjM - Paket B - Advanced`. Allow overrides. After checking existing names, suggest the next available version suffix starting at `v2` for revisions. Leave original names unchanged.
- Provide reusable, editable presets for language, difficulty, duration, randomization, category and instructions. Keep proctoring choices explicit and visible.
- Update the summary as the recruiter reorders modules by drag and drop or changes settings. Show module counts by source, total questions and duration, highlight unknowns and offer configurable duration warnings.
- Create Multiple Choice modules with single-correct or weighted scoring and Essay modules with paragraph, file upload or whiteboard answers and optional AI scoring. Verify supported combinations during discovery. Essay file upload is a candidate response format. Question attachments remain deferred.
- Require approval of a preview listing planned actions before any remote changes. For assessments, require a second review of the actual result before the recruiter publishes.

## Round 4 · Naming, review and publication

- Paket A and Paket B distinguish different question sets for individual modules. A correction keeps the same Paket. Assessment titles are separate.
- Provide a searchable, editable role directory. Preserve abbreviation casing and check for duplicates.
- Default Beginner to Easy, Intermediate to Medium and Advanced to Complex if the dashboard supports those values. Allow configurable mapping and per-module overrides.
- The same recruiter prepares, reviews and publishes. Show an expandable comparison of intended and observed values alongside the native Algobash review. Verify all accessible fields against available expectations. Identify unavailable content and missing comparison data explicitly. Count only actual comparisons as verified.
- Block the application's handoff for publication on known discrepancies in questions, answer keys, scoring, module selection, order, duration or settings. Guide the recruiter through resolution. The recruiter clicks Save in Algobash. The application cannot guarantee that a person with independent dashboard access will follow the review workflow.
- On cancellation, retain verified modules for reuse and allow the recruiter to return later. Never automatically delete remote content. Distinguish confirmed non-publication from an unknown outcome.
- Show completion status, direct links, module and question counts, duration and elapsed automation time. Provide a downloadable report and run history with access to prior results and recovery actions. Claim publication only after confirmation.

## Round 5 · Progress, recovery and trust

- Default the interface to English and offer Bahasa Indonesia in Settings independently of module language. Explain errors in the selected language, including what was preserved and how to continue. Put technical details behind an expandable control.
- Run in an isolated background browser without taking over the recruiter's input devices. Present the browser for login, intervention and final review. Show current activity, progress, elapsed time, completed items, details, pause and cancel. Defer time estimates until measured runs support them.
- Save progress across restarts. On resume, check recorded work against Algobash before continuing. Discovery must establish how much question-level progress survives. Never repeat an uncertain create, save or publication action blindly.
- Wait through temporary connection loss and retry safe slow operations up to twice. Pause for sign-in on session expiry. Stop the batch if the dashboard unexpectedly changes. Continue independent modules after isolated failures and block dependent assessments.
- Coordinate duplicate prevention across recruiters' computers within each Algobash organization. See [ADR 0002](adr/0002-coordinate-creation-across-computers.md).

### Retention

Apply internal retention requirements where applicable. Restrict access to sensitive recovery data and provide manual deletion controls.

| Data | Retention |
| --- | --- |
| Run history and status | 90 days |
| Module identifiers and duplicate prevention records | Until explicitly removed |
| Application copies of workbooks | Delete after completion, offering corrected workbook download first |
| Incomplete workbook recovery data | 7 days |
| Failure screenshots | 7 days |
| Technical logs | 14 days |
| Answer keys in technical logs | Never |
| Passwords | Never stored by the application |

## Round 6 · Deployment and access

- Support Windows, macOS and Linux from the first release on personally owned laptops. Installation is permitted. Automate platform-specific builds, package dependencies and provide guided installation without developer tools.
- Use a hybrid architecture with local Playwright execution and Supabase PostgreSQL for shared coordination. Each recruiter uses their own Algobash account. Keep sessions, questions, keys, screenshots and recovery content on the laptop.
- Allow concurrent work on independent modules subject to Algobash limits. Target one active run per recruiter. Block conflicting creation across laptops. If coordination is unavailable, allow offline preparation and validation and pause remote creation.
- Plan for one maintainer and a single TypeScript repository. Build Algobatch with Electron, React, Tailwind CSS, shadcn/ui, ExcelJS, Zod, Playwright with Chromium, SQLite for local recovery, Vitest and Playwright tests. Package with electron-builder.
- Provide one recruiter-facing role. A maintainer issues single-use activation codes and revokes devices outside the recruiter interface. After one-time device activation, launch directly without Algobatch signup or sign-in. Prompt for Algobash login when necessary.
- Limit Supabase to device authorization and coordination, including duplicate prevention and active reservations. Keep role directories, presets, preferences and history local. Resume incomplete work only on its original laptop.
- Use a stable Algobash account identifier for the one-run limit when reliably available, minimizing personal data. Otherwise enforce one run per activated device. In this fallback, a recruiter using two devices could run independent jobs concurrently.
- Notify recruiters of verified updates and guide installation. Preserve local data across upgrades. Block automation on versions known to be incompatible with Algobash.

## Usability test

Use one assessment with four modules and 127 questions as a realistic test case. Measure recruiter time from the prepared spreadsheet through review and publication. Record unattended automation time separately. The example establishes neither a capacity limit nor typical monthly volume.

## Round 7 · Release and usability

- English is the first-launch language. Remember the recruiter's choice of Bahasa Indonesia across launches. This final decision supersedes the earlier language preference.
- Use six navigation destinations and a guided workflow that preserves edits when moving back. See [user flows](user-flows.md).
- Require [discovery](discovery-checklist.md) and classify each operation as fully supported, assisted or unsupported.
- Deliver M0 through M7 incrementally. Start with authorized testing, then owner testing and a private pilot with at least three recruiters before wider release. See [roadmap](implementation-roadmap.md) and [acceptance criteria](acceptance-criteria.md).
- Preserve the [original draft](archive/algobash-automation-prd-v0.1.md) for context only.
