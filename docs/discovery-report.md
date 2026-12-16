# M0 · Algobatch discovery report

16 December 2026 · In progress · Owner Vincent Oei · Operator Codex

**Decision — proceed with the tested module workflows and assisted assessment review.** The first session was read-only. Two subsequent authorized sessions each created one synthetic Company Module. The third session assembled one synthetic assessment, paused for review and then published it under separate owner authorization. Existing modules were left unchanged. No credentials, browser state, screenshots, participant data or tenant-specific links are included in the report.

## Observations

| Test | Evidence | Interpretation |
| --- | --- | --- |
| Local smoke | Ubuntu 24.04 x86_64, Node 20.20.2, Playwright 1.63.0, Chromium 153.0.8010.12. Intercepted synthetic form reloaded with exact Indonesian text, Unicode, blank line, four spaces of indentation and score 0. | Local browser passed. Remote whitespace preservation remains untested. |
| Recruiter entry | [Algobash homepage](https://www.algobash.com/en/) links to [team2](https://team2.algobash.com/). Headed browser received HTTP 200, title Login, email and password inputs and a button labeled Log in. | Login page reached. Human sign-in and challenges are assisted. Keep candidate domains outside scope. |
| Baseline | [Five trial worksheet](discovery-baseline.csv) | No timing data yet. |

## Signed-in findings

| Operation | Direct evidence | Consequence |
| --- | --- | --- |
| Login and organization | The recruiter signed in manually. The dashboard loaded and remained signed in through navigation and reload. Organization branding exposed a workspace name. A subscription plan and quota headings were visible. | Assisted login. A display name alone cannot prove stable tenant identity or write entitlement. Expiry, restart and immutable account IDs remain unverified. |
| Language | The page declared English while the active locale showed ID. Navigation included Modul and Asesmen. English labels also appeared in the library. | Detect visible controls per view. Do not infer all labels from the HTML language or Algobatch preference. |
| Library filters | The Modul link led to /modules. The Semua Grup filter offered Perusahaan and Algobash. Semua Level offered Mudah, Medium and Kompleks. Search, type, category and job filters were visible. | Both sources are surfaced. Library filter values alone do not establish creation fields. Use visible controls and wait for menus and transient overlays to settle. |
| Read-only search | The Cari input returned an empty state for a synthetic unmatched string. Searching Untitled Module produced 12 identically titled links with 12 different destinations, with numbered pagination. The same query and link set persisted after reload. Clearing it returned the unfiltered view. | Basic search and distinguishing these links passed in this session. Explicitly clear stale filters before planning. Check all relevant pages and confirm source and identity. A single page or a name cannot establish uniqueness. |
| Integration alternatives | The integration screen linked to [Algobash OpenAPI](https://api.algobash.com/v1/docs/) and its [published schema](https://api.algobash.com/v1/docs/openapi.yaml). Swagger UI version 1.0.0 listed 15 operations. Assessment listing and configuration read/update are present. No module or assessment creation operation was listed. | Keep browser-based creation as a hypothesis. No API key was created and no authenticated API operation was invoked directly. Tenant-specific import options remain unconfirmed. |

## Public evidence and tenant tests

Treat guide values as hypotheses. No selector or save behavior below is verified by public documentation alone.

| Topic | Evidence | Test or decision |
| --- | --- | --- |
| Access | [Authentication](https://faq.algobash.com/docs/algobash-2-0-authentication/) separates recruiter and candidate accounts and describes optional 2FA. | Verify visible organization, account identity, locale and sign-in recovery without exporting session data. |
| Import alternative | [Custom module requests](https://faq.algobash.com/docs/custom-module-request/) describes assisted creation. The reviewed material did not establish self-service Excel import or a supported authoring API. | Inspect the tenant before ruling out native import. Check plan-specific integrations with the owner. |
| Creation | [Multiple Choice](https://faq.algobash.com/docs/create-a-multiple-choices-module-in-algobash-2-0/) describes an automatically generated module, 5–60 minutes, four difficulty choices, single-correct and per-option scoring. | Treat type selection as a possible write. Capture identity before editing. Check both scoring modes, zero, order, text fidelity and key after reload. Stop on uncertain creation. |
| Essay | [Essay](https://faq.algobash.com/docs/create-an-essay-and-whiteboard-module-in-algobash-2-0/) describes combined paragraph and file responses and standalone whiteboard. [AI Essay](https://faq.algobash.com/docs/ai-essay/) requires paragraph answers and matching languages. Its credit guidance conflicts on language failures. | Check enabled controls and visible credit terms. Avoid participant submissions and promises about refunds. |
| Assessment | [Assessment guide](https://faq.algobash.com/docs/create-an-assessment-in-algobash-2-0/) describes six modules, a midnight deadline, randomization and publication on Save. It conflicts on later configuration edits but consistently treats module selection as locked. | Verify cutoff timezone, selection order, proctoring, actual limits and whether a draft exists. Keep publication manual. If outcome is unclear, inspect the list before retrying. |

## Remaining evidence

Follow the [checklist](discovery-checklist.md). For each operation record a safe locator, observed limits, recovery evidence and classification. Withhold classification where evidence is incomplete. Outstanding items include full pagination, identity across sessions, multiline rich text fidelity, interrupted saves, uncertain publication recovery, cross-platform handoff and five timed manual workflows.

## Live Multiple Choice test · 16 December 2026

**Passed for the tested two-question workflow.** One synthetic module named ALGOBATCH-M0 - Scoring Check 20261216 was created after manual login and workspace confirmation. An exact search before creation showed no match. A subsequent search returned one matching title with the same remote identity. The module remains available for owner review. No assessment was assembled or published.

| Operation | Observed behavior and implementation consequence |
| --- | --- |
| Library readiness | An onboarding overlay showed example library content and intercepted clicks. Dismiss the tutorial before evaluating search results. Check the visible Cari field and the no-results message. |
| Creation | Module Baru opened a type menu. Selecting Pilihan Ganda once navigated to a weighted editor with a moduleId before the main save. Capture that identity immediately. Persistence before any save remains unproven. |
| Metadata | Kept the 15-minute default. Cognitive and Logic and Business Analyst persisted alongside the title. The job picker has its own Simpan. Scope save controls to the current operation and match case-insensitively because CSS capitalizes lowercase text. |
| Question entry | Target the visible TinyMCE Rich Text Area frame. Hidden frames share its title. An empty option marked aria-disabled accepted ordinary keyboard input through focus and Tab. Check its value after blur. |
| Question transition | Tambah Pertanyaan triggered Pindah Pertanyaan for pending edits. Choosing Ya saved the first question and advanced asynchronously. Wait for the new question and editor state before typing. The second opened with no options and required a positive score. |
| Identity | The editor kept moduleId and added questionId when switching. Library titles used show and the view link used moduleId. Match the identifier rather than comparing complete URLs. |
| Verification | After one main save, returned to the library, matched the new identity and reopened the original editor. Compared both prompts and all six options in order. Confirmed exactly one intended radio selected and all three numeric scores including explicit zero. Reloaded on question two and checked both again. All comparisons passed. |

Classification is fully supported for the observed creation and key read-back case after assisted login. This single trial does not establish interrupted-save recovery, pre-save persistence, larger batches, rich text fidelity or support across OS versions. Keep publication manual and separate.

## Live Essay and assembly test · 16 December 2026

**Essay passed after recovery.** The library initially contained the expected Multiple Choice module and no matching Essay title. Selecting Esai dan Papan Tulis opened an editor with a new moduleId. The first save attempt lacked a success confirmation. Library search found no matching title and reopening that ID showed an untitled record with default content. The cause is unknown. The operator restored the inputs on the same ID using keyboard entry and waited for the saved message and title change. No second creation was needed.

Reopening verified ALGOBATCH-M0 - Essay Check 20261216, the complete English prompt, Cognitive and Logic category, Business Analyst tag, paragraph only and AI scoring off. The library returned one match for each expected ID. Whiteboard, upload, combined formats and AI grading remain untested.

**Assessment assembly passed through review.** Asesmen Baru opened the module picker with ca=create. Its title started as Untitled Test. The operator set ALGOBATCH-M0 - Assembly Check 20261216, searched for the test prefix and matched each library link's show parameter to its moduleId. Use the Gunakan modul button scoped to the matching row. Verify the selected list separately from search results.

| Order | Module | Questions | Minutes |
| --- | --- | ---: | ---: |
| 1 | Scoring Check | 2 | 15 |
| 2 | Essay Check | 1 | 15 |

- Rechecked both selections, their order and counts, and the assessment title after viewing configuration. The displayed durations sum to 30 minutes.
- The empty form displayed 15 slots, differing from the historical six-module guide. Only two were tested. Discover capacity per workspace before enforcing a limit.
- Defaults observed here were immediate start, no deadline and sequential completion enabled. Webcam and screen snapshots, fullscreen, unique links, AI summarization, desktop restriction and score visibility were off. Multiple Choice question and option randomization and allowing blank answers were off. No defaults were changed.
- Simpan was initially disabled and became enabled with modules selected. The form was left open for review. No assessment Save, publication, invitation or candidate action occurred. No assessmentId was visible in the query string. Server-side draft persistence remains unknown.

## Controlled publication test · 16 December 2026

The owner authorized publication of the prepared synthetic assessment after review. This one-time M0 action leaves the MVP requirement for human publication unchanged.

1. In a separate tab, dismissed the tutorial and confirmed the live assessment list showed no match for the exact synthetic title across all statuses. The demo view is unsuitable for reconciliation.
2. Rechecked the title, two selected module identities, order, durations, question counts and configuration. The start was immediate with no deadline.
3. Clicked Simpan once. The form was still visible at the first observation. The browser subsequently navigated to a unique assessment detail page without a second click.
4. Refreshed the independent list and found one exact title match marked Aktif with a 30-minute duration. Its link matched the detail page identity. Reloading the detail page confirmed active status, title, duration and the two 15-minute modules in order, Multiple Choice then Essay.

**Result — confirmed active.** ALGOBATCH-M0 - Assembly Check 20261216 remains active. No invitations were sent. The isolated browser was closed. This establishes the successful publication path only. If navigation or list evidence is missing or ambiguous, retain publication unconfirmed and reconcile before any new action.
