# Private release roadmap

Each milestone produces a testable increment. Begin platform builds in M1. Include verification, safe retries, local progress recording and duplicate checks with the first write. Keep live development single-operator until shared coordination passes.

| Stage | Deliverable | Exit evidence |
| --- | --- | --- |
| M0 · Discovery | [Dashboard and permission checks](discovery-checklist.md) | Capability report, baseline and recorded go/no-go |
| M1 · Foundation | Desktop shell, activation interface, navigation, localization, SQLite, Excel import and validation | Three OS builds, template round-trip and offline correction demo |
| M2 · Modules | Local login, organization check, Multiple Choice entry and read-back | Test single and weighted keys, interrupted save and idempotent retry |
| M3 · Assessments | Search, reuse, ordering, settings, preview and personal publication | Test all three workflows, cancellation and unknown publication |
| M4 · Authoring | Essay, AI configuration, role directory, naming and presets | Test supported combinations, overrides and version collisions |
| M5 · Recovery | Pause, cancel, restart, reports, retention and local history | Inject failures and prove recovery without duplicates |
| M6 · Team | Supabase activation, revocation, reservations and concurrent work | Two-device collision, outage and stale reservation tests pass |
| M7 · Release | Verified installers and updates, onboarding and recruiter guidance | [Acceptance suite](acceptance-criteria.md), pilot results and release decision |

## Rollout

Use authorized test records first. Vincent performs owner testing before inviting at least three recruiters through device activation. Run the private pilot, fix issues, rerun affected tests and record remaining limitations before expanding access. Stop rollout on any unintended publication, retry duplicate or critical discrepancy at handoff. Disable incompatible automation builds while preserving local work.
