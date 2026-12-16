# M0 · Algobash discovery checklist

**Status — in progress.** See the [discovery report](discovery-report.md) for observations and remaining tests. The [archived draft](archive/algobash-automation-prd-v0.1.md) contains historical references and hypotheses.

## Before live testing

- [ ] Obtain written confirmation of permitted tenant automation, permitted concurrency and test scope. Check for an approved bulk import or integration that meets the need.
- [ ] Identify test organization, named recruiter, subscription, allowed test records and cleanup owner. Use synthetic content. Keep candidates and participant data outside scope.
- [ ] Time five manual workflows for baseline measurement. Record active time, workbook shape and module mix.

## Read-only evidence collected

- [x] Verify recruiter entry, assisted login and dashboard language behavior.
- [x] Inspect module source filters and test duplicate names, search and reload.
- [x] Review the published API operation list for authoring alternatives.

## Authorized module test

- [x] Create one synthetic Multiple Choice module and match its identity in the library.
- [x] Verify single-correct and weighted answers, including zero, after reopening and reloading.
- [x] Recover the same Essay module after an unconfirmed save. Verify the prompt, paragraph-only format and AI off on reopen.
- [x] Assemble both test modules, inspect defaults and verify title, order, counts and durations before publication.
- [x] Publish the authorized synthetic assessment once and verify active status, matching identity, duration and module order after reload.

## Evidence to collect

- [ ] Identify recruiter URL, organization, stable account identifier, language, login expiry, session storage and reauthentication flow.
- [ ] Check whether opening creation controls creates remote records. Capture stable identities, autosave boundaries, drafts, save confirmations, orphan handling and cleanup options.
- [ ] Inspect both libraries for search, pagination, duplicate names, ordering, accessible metadata and unambiguous selection.
- [ ] Confirm available categories, positions, languages, difficulty values and actual limits for names, duration, questions, options, scores and modules per assessment. Test the draft's six-module hypothesis.
- [ ] Map accessible controls, frames, editor behavior, validation and read-back. Test Indonesian text, symbols, blank lines, indented code, zero scores and option order after reload.
- [ ] Test Essay response combinations and AI settings, prerequisites and credit notices without triggering candidate submissions.
- [ ] Confirm deadline cutoff with timezone, randomization, duration, weighting, passing score, proctoring controls and defaults. Document any manual notice requirements with TA Ops.
- [ ] Identify publishing control, drafts, lock behavior, publication evidence and cancellation. Use only explicitly authorized test publication. Verify safe handoff in the same browser on each OS.
- [ ] Test lost connectivity, competing creation, expired sessions, interrupted saves and restart with an unknown outcome. Record what can be reconciled.
- [ ] Confirm supported OS versions, Linux distributions, browser dependencies and installer/update requirements.

## Discovery report

Record date, environment, tester, operation, observed behavior, safe selector, evidence location, limits, recovery method, classification and owner. Exclude credentials and confidential inputs.

| Classification | Decision |
| --- | --- |
| Fully supported | Automate and verify the result |
| Assisted | Describe the manual step in preview and require evidence of completion |
| Unsupported | Explain the limitation and block the affected operation |

Proceed only when permitted and a safe, verifiable workflow exists. Missing authorization, uncontrolled publication or an inability to verify critical new answers blocks the affected scope. Record a go/no-go decision, unresolved risks and scope changes for owner review before full implementation. Update the PRD and acceptance tests when evidence changes assumptions.
