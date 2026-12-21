# Algobatch release acceptance

Status — planned tests. Record build, OS, input, expected and observed results, reviewer and evidence for each case. Use approved synthetic data for destructive or failure scenarios.

Track release evidence and outstanding checks in the [private pilot record](pilot.md).

## Pilot protocol

Time five manual assessments before automation. Match automated trials by question count, type and reuse mix, ideally using the same prepared content in an approved test workspace. Count formatting, input, correction, sign-in, review and publication time. Track unattended time separately. Report raw times and counts. Never infer a capacity limit from the example.

At least three nontechnical recruiters independently install, activate, prepare, verify and review a four-module, 127-question assessment without developer intervention. Include deliberate errors in at least one workbook. Complete at least three authorized assessment workflows with confirmed outcomes. Record user confusion and remediate before wider rollout.

| Measure | Calculation | Pilot / later |
| --- | --- | --- |
| Active time saved | 1 − total automated active minutes / total matched manual active minutes | ≥60% / ≥80% |
| Field accuracy | Matching fields / fields actually compared at first read-back. Audit a sample manually. Report missing comparisons separately. | ≥99.5% / ≥99.9% |
| Unattended creation | Module-creating runs completed without unscheduled intervention / all runs starting module creation. Exclude planned approvals from interventions. | ≥90% / ≥95% |
| Critical discrepancies at handoff, duplicate creations caused by retries, unintended publications | Count each separately from reports and dashboard audit | Zero each |

Report sample sizes and verification coverage alongside percentages. An empty denominator is unmeasured. A good aggregate never overrides a critical failure. Track longer-term results over a month.

## M0 regression cases

- [ ] **FR10** Simulate a delayed redirect after the recruiter saves. Check the live list outside tutorial mode and match the detail identity, active status, title, duration and ordered modules after reload. Never infer success from a click or title alone. Keep ambiguous results unconfirmed without repeating Save.

- [ ] **FR4, FR8** Simulate an Essay save with no confirmation and a blank record on reopen. Reconcile by ID and restore only the confirmed unfinished record. Verify all response settings after reload and assert exactly one creation.
- [ ] **FR6, FR10** Show 15 slots and reversed library search order. Assemble two modules by identity in approved order. Verify three questions and 30 minutes after switching tabs. Never click assessment Save.

- [ ] **FR4, FR9** Handle the tutorial overlay, distinguish the job picker save from module save, and confirm pending question edits before switching. Reopen by module identity despite question URL changes. Check exactly one correct selection, all ordered option texts and numeric scores including zero. A blank score cannot count as zero.

- [ ] **FR1** With English HTML metadata and Indonesian dashboard controls, locate the correct module view without changing the recruiter's language preference.
- [ ] **FR5** Start with a persisted search and repeated titles across pagination. Clear or explicitly set filters, verify the intended source and bind the chosen identity across reload. Never choose the first name match automatically.

## Release tests

- [ ] **FR1, FR12** Install on Windows, macOS and Linux without a terminal. Activate once, reject replay and revocation, reopen directly. Verify English first launch and persisted Bahasa Indonesia after switching. Upgrade without losing work.
- [ ] **FR2** Import both [sample](algobatch-sample.xlsx) and blank template. Blank input cannot run. Inject missing refs, duplicate names, invalid letters, missing scores, formulas and invalid dates. Locate errors together, edit, export and reimport without data loss.
- [ ] **FR3–FR6** Exercise modules only, existing only without Excel and mixed assessment. Check roles, presets, mapping overrides, v2 versus Paket B, order, totals, unknowns, deadline and explicit proctoring. Test supported Essay formats and AI guidance.
- [ ] **FR7** Confirm no remote changes during validation or preview. Block unsupported settings, wrong organization and ambiguous reuse. Reapprove after edits.
- [ ] **FR8** Pause, cancel, disconnect, expire login, crash around creation and save, then restart. Verify independent work continues only when safe. Never duplicate an uncertain action.
- [ ] **FR8** Start competing jobs from two devices. One gets the conflicting reservation. Unrelated authorized jobs can proceed. Stop new writes when coordination fails. Verify the per-account limit and device fallback.
- [ ] **FR9** Alter one key in a 127-question test, a zero score, module order and indentation. Show exact differences and block handoff. Mark unavailable library data explicitly.
- [ ] **FR10** Verify only the human publishes. Test abandonment, confirmed save and closing after save without confirmation. Retain verified modules. Reconcile before retrying.
- [ ] **FR11–FR12** Check report links, totals, deletion windows, manual cleanup, redaction, local-only content and blocked incompatible versions. Confirm no participant screens or invitation actions.
