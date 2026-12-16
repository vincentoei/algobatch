# Algobatch architecture

The desktop app runs on a recruiter's own laptop. Supabase coordinates authorized devices. Only the local Playwright browser interacts with Algobash.

| Component | Responsibility |
| --- | --- |
| Electron renderer | React, Tailwind CSS and shadcn/ui. Localized wizard, comparison views and progress. |
| Desktop process | Narrow validated commands for files, jobs, secure storage and updates. Keep browser sessions and privileged operations outside the renderer. |
| Workbook domain | ExcelJS import and export, Zod validation, stable references and approved plan snapshots |
| Local worker | Playwright with bundled Chromium. Page-specific adapters for session, library, editors and assembly. Centralize locators. |
| SQLite | Local run checkpoints, module references, history, preferences, role directory and presets |
| Supabase PostgreSQL | Device authorization, active reservations, minimal operation identifiers and reconciliation status |
| Delivery | Single TypeScript repository, Vitest, Playwright tests and electron-builder builds for all three operating systems |

## Trust boundaries

A maintainer issues a single-use activation code outside the app. Exchange it once for a revocable device credential held in OS secure storage. Validate device authorization and organization on the backend before reservations. Keep privileged Supabase keys off laptops. Revocation prevents further coordinated writes. It cannot erase previously downloaded files.

Keep Algobash login in an isolated local browser. Check account, organization and dashboard language before work and after reauthentication. Never store passwords, collect 2FA secrets, visit candidate workflows or automate invitations. Keep sessions local, protect persisted secrets with OS storage, clear on sign-out and prompt again if secure persistence is unavailable. Never expose question text, keys, workbooks, sessions, screenshots or full history to Supabase.

## Execution and coordination

1. Validate locally. Read live options and identities without creating records. Freeze the approved plan and retain a local content fingerprint. Invalidate approval if settings, identities or content change.
2. Atomically reserve one active run per organization and stable recruiter identifier, falling back to device when unavailable. Independently reserve each intended creation by organization, item type and normalized name or title. Use opaque coordination identifiers where practical. A collision opens review, never automatic adoption. Allow unrelated runs within platform limits.
3. Check remote state again after reserving. Record intent locally before a write and capture any remote identity immediately. Retain the last confirmed checkpoint. Use one write at a time per worker.
4. Save new modules once, reload and compare ordered content, settings and keys. Normalize line endings only where equivalent. Preserve indentation. Resolve existing selections by identity. Block dependent work on uncertainty.
5. Assemble only after all dependencies are ready. Verify the form and surface the same live browser for the human publication step. Do not depend on reopening an unsaved form in another session. Check observable publication evidence after handoff.
6. Release completed reservations. If the process disappears or loses coordination, stop new writes. An expired reservation with uncertain remote effects requires reconciliation before another attempt. Check external dashboard edits too. Coordination only serializes participating clients.

## Failure and recovery

| Condition | Behavior |
| --- | --- |
| Navigation or safe fill timeout | Retry at most twice after checking current state. Wait through connectivity loss and back off on throttling. |
| Session expiry | Pause, authenticate and recheck identity and progress. |
| Unexpected UI, quota or subscription block | Stop batch and explain. Capture minimal evidence where permitted. |
| Isolated rejection or mismatch | Mark affected item for review. Continue safe independent modules. |
| Crash before remote ID captured | Inspect possible orphan with recruiter. Never issue a second create on uncertainty. |
| Save or publication uncertain | Reconcile by identity and observable state. Keep unconfirmed if inconclusive. |
| Pause, cancel or restart | Stop at a safe boundary. Resume only on original laptop after reconciling recorded outcomes. Require fresh input and matching content if recovery data has expired. |

Distinguish planned, in progress, verified, needs review, failed and cancelled items. Assessment outcomes additionally distinguish ready for review, published, confirmed unpublished and publication unconfirmed. A reported click alone proves no outcome.

## Retention and release

Apply the [retention table](product-decisions.md#retention) to local data and applicable shared identifiers. Protect recovery copies, redact technical logs and disable routine sensitive traces. Run cleanup at launch and periodically. Offer manual deletion and corrected export before clearing temporary inputs. Leave recruiter-owned source files and downloads untouched.

Verify updates before installation, preserve local records through migrations and block known incompatible automation versions. Test packaging and same-session review on each OS. See [module immutability](adr/0001-keep-existing-modules-read-only.md), [coordination](adr/0002-coordinate-creation-across-computers.md) and [device activation](adr/0003-activate-devices-and-keep-work-local.md).
