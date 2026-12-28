# Algobatch desktop

The Dashboard opens in English on first launch. In Settings, choose English
or Bahasa Indonesia. Algobatch remembers your choice in SQLite on this device.
Open New Import, Module Library, Run History,
Presets or Settings and use Back to return. Actions marked unavailable are
placeholders. Workbook preparation works offline without an Algobash account.

## Activate a device

On the Dashboard, enter the exact organization heading from Algobash and
the single-use code supplied by the maintainer. Choose **Activate device**.
On subsequent launches Algobatch checks this device automatically. A locked
keychain or unavailable service blocks connection. Unlock secure storage or
restore connectivity and retry. Offline workbook preparation stays available.
After revocation, request a fresh code. Signing out of Algobash leaves the
device activated.

### Maintainer setup

Before upgrading, stop all Runs and resolve any open Assessment Reviews.
Let in-flight writes finish and close older desktops. As the Supabase
PostgreSQL owner, apply missing migrations in order.

1. [Device Activation](supabase/migrations/0001_devices.sql)
2. [Run reservations](supabase/migrations/0002_runs.sql)
3. [Require coordinated desktops](supabase/migrations/0003_coordinated_devices.sql)
4. [Build compatibility](supabase/migrations/0004_builds.sql)

The third migration retires the legacy activation and authorization RPCs
in one transaction. Existing credentials and pending codes survive the
upgrade. Older desktops that use Device Activation lose dashboard access
on their next check. Upgrade those desktops before reconnecting. Retire
any builds that predate Device Activation separately.

Keep the `activation` schema private. Expose
`public` through the Supabase Data API. Configure the desktop launch environment
with `ALGOBATCH_SUPABASE_PROJECT` (the project reference in
`https://<ref>.supabase.co`) and `ALGOBATCH_PUBLISHABLE_KEY` (a
`sb_publishable_` key). Never distribute database passwords, secret or service
role keys. The app has no maintainer commands.

Before resuming Runs, confirm the target project reference and run this
read-only check from the repository root with the desktop settings in
`.env` or the environment.

```sh
node --env-file-if-exists=.env scripts/verify-coordination.mjs
```

Expect exit code 0 and `Coordination ready` for the intended project.
The check verifies the reservation table, RPC signatures, anonymous
execution grants, private schema and removal of the old endpoints. It
creates no records. If it fails, keep Runs stopped. Check the migration
results and run `select public.build_coordination_ready();` in the SQL editor.
If SQL returns true, check the project, publishable key and Data API
schema cache. Repeat the desktop check before resuming. For rollback,
stop Runs and reconcile outstanding reservations before restoring older
clients or endpoints.

Run each operation separately in the Supabase SQL editor as the owner.
Issue one code per laptop using the exact organization heading.

```sql
select * from activation.issue('Example Labs');
```

Record the returned device ID privately so you can identify the laptop later.
Deliver only the code to the intended recruiter over a private channel.
To cancel an unused code or revoke an activated laptop, substitute the
recorded ID below.

```sql
select activation.revoke_device('00000000-0000-0000-0000-000000000000');
```

The server retains only the device ID, organization and a hash of either
the pending code or the active credential. The desktop stores the credential
in `device.bin` encrypted with Electron safeStorage. Linux requires a working
keyring. If redemption succeeds but the response or encrypted file is lost,
revoke that ID and issue a fresh code. For an unrecoverable keychain, close
the app and remove the unreadable `device.bin` from the profile after revoking.

Revocation takes effect on the server immediately. The app rechecks on
launch, connection, subsequent dashboard operations, before each batch
Module and assembly, and on the next idle session poll after 30 seconds.
An operation already in flight may finish. Revocation signs out the local
Algobash session. A temporary outage pauses automation and leaves a live
Assessment Review open. Retry after reconnecting.

### Coordinate Runs across laptops

Configure each authorized laptop with its designated operator and the same
Supabase project. Upgrade all participating laptops before concurrent use.
Independent dashboard edits remain outside coordination.

Each Run reserves the verified dashboard email within the organization and
all proposed Module names and Assessment titles together. Different accounts
can work on unrelated items. The client trims and lowercases each key before
hashing it with the organization. The database stores the organization, typed
resource key, device ID, random Run ID and lease deadline. When no stable
account identifier is available, the service uses the activated device ID.
That fallback cannot identify one person on two laptops. Dashboard login
still requires a verified email.

The app rechecks the workspace after reservation. A verified Module releases
its name. Keep Assessment Review open until the publication check confirms
the outcome. If another Run holds a reservation, wait for it to finish and
check the organization again. If coordination fails, inspect the last attempt
in Algobash before resuming from the original laptop. Offline validation
remains available.

### Reconcile an expired reservation

The lease lasts two minutes and renews during automation and review. Expiry
stops further automated writes. It never authorizes another attempt by itself.
A stopped Run can also leave an uncertain creation for immediate review.
As the database owner, identify the laptop and Run in the SQL editor.

```sql
select device_id, run_id, resource, expires_at
from activation.reservations
where organization = 'Example Labs' and expires_at <= now();
```

Confirm the original worker has stopped and any open form has been resolved.
Match the laptop's local Run History and checkpoints against Algobash,
including unfinished Modules, drafts and publication status. Check every
target in the Run. If any effect remains uncertain, leave the reservation
in place. Once reconciled, substitute the recorded Run ID below. The function
returns false if the Run is still active or absent.

```sql
select activation.resolve_run('Example Labs', '00000000-0000-0000-0000-000000000000');
```

Recheck the live workspace before proceeding. Reuse confirmed records or
resume the original local Run. Never repeat an uncertain creation.

## Connect to Algobash

Check the activated organization and enter your recruiter email on the Dashboard.
Choose **Connect to Algobash** and complete login and any verification challenge
in the separate Chromium window at https://team2.algobash.com/. Keep it open.
Use the exact workspace heading beside the organization logo. Algobatch
opens the account menu to check the visible email, workspace and navigation
labels. If you close that menu, reopen it to resume verification.
The result shows the dashboard language independently of Settings. If the
session expires, sign in again with the same identity. An expired session
stays paused even if the old dashboard remains visible. If no login form
appears, sign out in Algobatch and reconnect. Missing or unfamiliar
controls stop verification. This check grants no permission to make changes.

**Sign out** closes the isolated browser and removes local session data.
On systems with secure OS storage, Algobatch can restore encrypted cookies
when you reconnect with the same email and organization. Otherwise, sign in
again. Browser storage other than cookies is temporary. These checks use
controlled fixtures in tests. No live login is required for the suite.

## Select an Existing Module

After connecting, open **Module Library**. Enter a Module name or leave it
blank to browse. **Search modules** resets the library filters and searches
both Company and Algobash results. Chromium returns to the Dashboard to
confirm your organization before Algobatch displays results. Leave that
window open during the search. Compare the source, ID and visible details
when names repeat. Questions and Answer Keys remain unverified in this view.
Acknowledge this on the intended result, then choose **Select**.

### Configure an Assessment without Excel

Add each Module with **Select**. Algobatch saves the ordered selection locally
for this recruiter and organization. Drag a row onto another row or use
**Move up** and **Move down**. **Remove** only changes the local selection.
Older versions show only the first Module. A selection made in an older
version moves to the front on upgrade, preserving the remaining order.

Enter an Assessment title and optionally set **Warn above (minutes)**.
The warning threshold is saved locally and can also be changed in Settings.
Partial totals include only the known values. The warning uses known minutes.

Choose **Check assessment** to refresh library identities and check the
workspace limit. Compact cards show durations such as `15m`. Algobatch
opens the selected Modules’ read-only details to verify question counts
by ID. Remove missing Modules or select replacements before previewing.
The preview makes no changes in Algobash.

When **New Assessment** links to the Module picker, capacity and settings
are visible only after approval. Review the requested settings first.
Algobatch counts the visible numbered slots and checks the Assessment
settings before editing. This picker supports immediate start with no
deadline. Assembly stops if capacity is unknown or insufficient, or if
the form or selected Module settings differ from the approved values.

### Review Assessment settings

After checking the workspace in the library or Automation Preview, choose
Webcam and Screen explicitly if the workbook leaves them blank. Review the
workspace defaults for sequential completion and other available controls.
Check each Multiple Choice selection separately. These choices never edit an
Existing Module. For unavailable controls, check the Assessment form in
Algobash before proceeding. Recheck after changing the selection or settings.

For a Deadline, check the displayed workspace timezone, cutoff and UTC instant.
Missing timezone or cutoff, an ambiguous or nonexistent local time, or an
Excel time that differs from the cutoff blocks approval. Expected Minutes
compares the selected durations locally. A partial total cannot establish a
match. Passing Score (0–100) appears only in the local report.

### Assemble an Assessment from the library

The designated operator (see **Create Company Modules**) can choose
**Approve and assemble** after checking the selection and settings. Every
Module needs a confirmed identity, question count and duration. Algobatch
rechecks the workspace and records the attempt on this laptop before opening
the form. It checks the visible slots, adds each Module by its library and ID,
then compares the ordered selection, title, counts, minutes and settings.

Review the open form yourself. Algobatch leaves Save to you and never opens
invitations. If assembly stops, check the form before taking any further
action. A local checkpoint prevents another attempt with the same title in
this organization, even if Algobash issued no Assessment ID. An open form
or checkpoint does not establish that a draft was saved or published.

### Review and check publication

Expand **Compare verified form** to see the approved values alongside the
values checked at handoff. Compare them with the same Chromium window.
Only you can choose Save or cancel in Algobash. Either choice leaves
verified Company Modules available for reuse.

Allow time for the redirect after Save. Algobatch reads the Assessment
list and detail page in a separate tab of the same browser session. **Assessment published** requires
a matching ID, title, active status, duration and ordered Module identities.
**Confirmed unpublished** requires the same checks with an explicit draft
or unpublished status. Closing the browser alone proves neither outcome.

If the form stays open, choose **Check publication**. If publication is
unconfirmed, do not save again. Choose **Recheck publication** and sign in
again if prompted. Recheck reads the dashboard without submitting the form.
If the form has no draft ID, Algobatch can confirm only a detail page
opened directly by the Save or cancel action. A later redirect or manual
visit to a matching Assessment leaves publication unconfirmed. Check the
dashboard manually if evidence is missing.
The ID and outcome are recorded locally. The comparison and recheck are
available during this desktop session until sign-out.

## Preview an Assessment Workbook

Open New Import to download the blank template or worked example. Keep the
four sheet names and row 3 headers, then paste values starting in row 4.
Leave Assessment blank for Modules only. Choose the saved .xlsx file to see
row counts and cell values. Preview runs locally and does not start a Run.

For a new Module, leave Name blank to generate it from Role, Paket and Level.
The preview labels generated names. The Excel copy keeps those cells blank.
Choosing **Use next version** on a generated name writes the revision to Excel
with an Algobatch note. Changing Role, Paket or Level in Algobatch starts a
fresh name without the previous version suffix. Typed names and names without
the note stay fixed. Choose **Use generated name** to resume automatic naming.

## Approve an Automation Preview

Connect from Dashboard, then open a valid workbook and choose **Continue**
and **Check organization**. Keep Chromium open while Algobatch reads both
libraries and checks visible workspace controls. **Approve workbook** covers
offline values only.

Check the account, organization and module order. For a matching name,
select the exact source and ID, create the suggested revision, or remove
the new Module from the plan. Confirm any excluded questions. These
choices leave the workbook and Existing Modules unchanged.

Approval requires visible evidence for the requested operations, limits
and choices. Some organizations may expose these only inside editors.
Algobatch leaves those operations blocked because opening an editor can
create a Module. AI grading remains blocked until its prerequisites
can be verified.

**Approve automation plan** checks the workspace again and freezes the
reviewed plan with a SHA-256 fingerprint in memory. It makes no remote
changes and starts no Run. Use **Check organization** to refresh after
external changes. Leaving the preview, changing a choice or losing the
verified session clears approval.

### Combine new and Existing Modules

Fill in the Assessment row and list new Multiple Choice, Company and
Algobash Modules in the order you want them to appear. In Automation
Preview, check the organization and choose each Existing Module by source
and ID. Review the settings and approve the plan. The designated operator
can then choose **Create modules and assemble assessment**.

Algobatch verifies the new Modules and checks the approved selection again
before opening the Assessment. Only you can save the form in Algobash.

If a Module fails verification, check its reported differences. Correct
the workbook if needed and choose **Check organization** again. Select a
new revision for the failed Module. For each verified creation, select its
Company ID, confirm the exclusion of its imported questions and review any
unavailable comparisons. Approve the corrected plan before continuing.
If a revision was verified before another interruption, select that
revision by Company ID in **Existing module**. If every new Module already
verified, choose **Assemble assessment** to finish without creating any
more Modules.

When the library shows question content, Algobatch compares it with the
approved questions again before assembly. A changed Answer Key or other
content mismatch clears verification for that Module and blocks assembly.

## Create Company Modules

Designate the authorized recruiter for each laptop. Set
`ALGOBATCH_OPERATOR` to that recruiter's exact dashboard email before
launching Algobatch. Without a match, creation stays disabled. The shared
reservation service must also be available. Use only explicitly
authorized synthetic records for live checks.

If the Dashboard hides editor settings, the designated operator can set
`ALGOBATCH_REFERENCE_MODULE` to the exact title of an authorized synthetic
Company Module and `ALGOBATCH_REFERENCE_POSITION` to its visible job title.
Algobatch opens that existing record read-only during each check. Use the
observed category, position, duration choice and option count. Keep the
question count within the number shown on the reference. Weighted scoring
requires a visible, enabled scoring choice on the reference. Leave both
randomization fields, Description and Instructions blank. This path retains
the editor defaults and does not establish organization-wide maxima.

Leave Assessment blank and prepare one or more new Multiple Choice Modules. Enter
questions in workbook order. For Single, enter the correct letter in Answer.
For Weighted, leave Answer blank and fill each option's score, including
zero. At least one score must be positive. You can mix both modes.

For a single Essay, leave Assessment blank and use one new Essay Module
with one question. Choose Paragraph, File Upload, Paragraph + File Upload
or Whiteboard alone. The workspace must offer the exact format and AI
Scoring choice before creation. A Multiple Choice reference cannot establish
these choices.

Blank AI Scoring means None. For either format with Paragraph, you can also
choose Default, Hints or Custom Prompt. The organization check must see
the requested format selected when it reads the available AI modes.
AI scoring requires answers in the same language as the question and
may use credits.

For Hints, enter one hint per line in AI Guidance. For Custom Prompt,
enter the full prompt. Both require a visible, editable AI Guidance field
during the organization check. Keep guidance within the character limit,
if any. Review the guidance before approval. Algobatch checks the saved
settings and guidance without submitting answers or triggering grading.
Missing or different guidance prevents verification.

If the save notification is missing, Algobatch reopens the captured Essay
ID. It checks a saved record without rewriting it. During the same Run,
it can restore the inputs once if the editor explicitly shows an unfinished
record with untouched defaults. If the record is unclear or differs, use
the result link to inspect it in Algobash.

After approval, choose **Create and verify modules** (**Create and verify
module** for a single Module). Algobatch rechecks the workspace before each
creation and works in workbook order. Keep the isolated Chromium editor open
and untouched. You can work in other applications. The progress view shows
elapsed time, the current Module and question, and counts verified after
reopening. Open a result link after the Run to inspect that Module.

Choose **Pause Run** or **Cancel Run** during Module progress. Algobatch
finishes the current Module before stopping. Cancellation keeps saved records
and ends that Run. Pause leaves it available for **Resume Run**. A request
during a workspace check takes effect before the next creation. Leave an
Assessment already opened for review under recruiter control.

For a library-only Run, pause or cancel during the final check before the
Assessment opens. After restart, enter the same settings with the original
selection and approve the matching plan again. With a recorded Assessment
ID, Algobatch checks the list and detail pages for publication evidence.
Without an ID, inspect the dashboard yourself. The app will not reopen
creation or click Assessment Save.

After a restart, reconnect on the same laptop with the same account and
organization. Import the same workbook, restore any corrections and choose
**Check organization**. **Resume Run** checks the approved plan and rereads
captured records before continuing. The workbook is required even when
saved choices are available. After seven days, repeat the original choices.
If the session expires or connectivity fails, reconnect before resuming.
Algobatch can retry a temporary gateway failure twice while reopening an
editor. It never retries the creation click. Inspect possible unfinished
records in Algobash when identity or content cannot be established.

For Multiple Choice, **Resume Run** checks the original Module ID, settings,
ordered questions, options and Answer Keys. If you finished the Module
manually and everything matches, Algobatch verifies it without saving again.
In the reference editor, it can fill an untouched starter or continue at
the recorded blank question after checking the saved questions. If the
question ID is missing or changed, inspect the original Module in **Run
History**. A matching name alone cannot identify it.

A rejected Module or a wrong Answer Key leaves independent Modules eligible
to continue. Check the first reported difference locally. Create a revision
for corrected content. Unexpected controls, missing evidence, quota and
subscription blocks stop new creations. Rate limits stop the Run and delay
further requests. Check the last attempt before preparing the remaining
Modules. Never repeat an uncertain save.

If the editor notification goes missing when using a reference, Algobatch
checks the Company library for one matching title and the captured ID.
It reopens that ID and compares the saved content and settings with the
approved plan. For a single-Module Run, reopen the original workbook and choose
**Check organization** on the same laptop. This read-only check requires
the same operator, workspace evidence and approved plan fingerprint.

Algobatch reopens the Module and checks each prompt, ordered option and
Answer Key. A difference shows the field and approved → observed values.
An empty field appears as ∅ and differs from a score of 0. A missing
confirmation or unavailable field leaves the Module unverified. Inspect
the linked record, or check the Company library if no ID was captured.
Algobatch keeps the attempt in local SQLite and blocks another creation
for the same organization, type and normalized name, even after restart.
It never retries an uncertain save or deletes an unfinished Module.

## Review Run History

Open **Run History** on the original laptop. Search by Module name,
Assessment title, Run number, status or UTC date. Expand a Run to see
its approved counts and duration, verified new Modules, gaps and next
steps. Elapsed time runs from approval to the last recorded update,
including pauses. Links open Algobash in your default browser. Check
the account and organization there before inspecting the record.

**Ready for review** leaves publication unconfirmed. Check the existing
Assessment in Algobash before taking further action. Only a successful
publication check produces **Assessment published**.

Choose **Download report** and a new .txt filename to save the summary
in your display language. The file includes names, links and issue
locations. Keep it private. Detailed comparisons stay in local review.
History is available offline in this desktop profile for 90 days after
the last update. Earlier versions did not record these summaries.
Downloads remain wherever you saved them.

## Reuse Module settings

In Presets, save a named preset on this device. Each Level has an editable
difficulty mapping. Modules without a Level use the fallback difficulty.
Check availability in Algobash before relying on these offline choices.

In New Import, apply a preset to fill blank settings on new Modules.
Applying another preset updates preset values in the open workbook.
Imported values and individual corrections take precedence. Randomization
applies only to Multiple Choice. Existing Modules, Webcam and Screen stay
unchanged. Changing Level updates preset-derived Difficulty until you edit
Difficulty yourself. Review effective settings before approving.

### Resume a workbook

Algobatch saves confirmed changes (including edited question or Answer Key
text) to local SQLite for seven days after the last edit. It records a
fingerprint of the original file and the changes. Keep the original file.
Open the unchanged original in New Import and choose **Resume changes**.
Review the recovered values again before approving. Edits still in a form
and approvals for work that has not started are excluded from recovery.

Use **Export copy** for a permanent workbook. Its values become explicit
inputs when imported. **Delete recovery data** removes the local changes for
this workbook and pauses autosave for the open draft. The original file
and exported copies stay unchanged.

### Clear local data

When a Run finishes, choose **Export and clear workbook** to save the
corrected values to a new file and remove the open draft and saved edits.
Cancelling the save dialog or a failed save leaves the draft available.
To discard it, choose **Clear without exporting** and confirm.

**Settings → On this device** shows counts and lets you delete each category
separately. Removing recovery data clears saved edits and Run choices across
workbooks. Export open edits first. This pauses autosave for the open draft.
Resume interrupted work with the matching input and review choices again.
Module identifiers and duplicate prevention records survive these actions.
Original files, downloads and Algobash records stay untouched.

Cleanup runs on launch and hourly. Recovery expires after seven days and
Run History after 90 days since the last update. Routine screenshots, traces
and technical log files are disabled. Cleanup recognizes only numbered
`failure-<number>.png` and `technical-<number>.log` files in the app profile's
`diagnostics` directory. These expire seven and fourteen days after their
last modification, respectively.

Autosave requires OS-backed encryption. If secure storage is unavailable
(including Linux with only the basic text backend), new edits stay in
memory. **Export copy** before closing to keep them. Enable or unlock the
OS keyring to resume secure autosave on the next edit.

Cleanup encrypts older plaintext edits when secure storage is available,
without extending their seven-day deadline. Until then, older edits remain
available for recovery or manual deletion. Follow your organization's
device and retention policies.

## Install or update Algobatch

Use the private package supplied by your maintainer for your operating system
and processor. Electron and the matching Chromium browser are included.
You need a desktop session, an unlocked system keychain for activation, and
network access for activation and automation. Your maintainer configures the
coordination service and operator. You can prepare workbooks offline.
If the computer blocks an installer, stop and contact your maintainer.
Development builds are unsigned.

| System | First install | Update after verification |
| --- | --- | --- |
| Windows | Open the setup EXE and launch Algobatch from Start. | Run the highlighted EXE under the same account and reopen from Start. |
| macOS | Open the DMG, drag Algobatch into Applications, eject the disk and open Algobatch. | Open the highlighted DMG and replace the app in the same Applications folder. Eject and reopen. |
| Linux | Use a desktop with FUSE, Chromium sandbox support and a working keyring. Save the AppImage in a permanent folder, allow execution in file properties and double-click it. | Move the highlighted AppImage to the app folder. Open the new file and update any shortcut. |

Finish Runs and Assessment Reviews and save changes first. Keep both the
existing app and its local data until verification succeeds. In **Settings**
choose **Verify update** and select the maintainer's `.algobatch` file.
Only after success, quit Algobatch and use the highlighted installer in the
new Algobatch folder in Downloads. Leave room for both files. Keep your OS
account, keychain and app profile intact. Check your language, saved roles
and history after reopening. Existing retention periods still apply.
If verification fails, discard the download and ask for the correct signed
update. If installation fails, keep the profile and ask the maintainer for
help. A blocked build can still validate workbooks offline.

**Bahasa Indonesia** — Gunakan paket dari pengelola untuk sistem dan prosesor
Anda. Di Windows, buka EXE lalu jalankan Algobatch dari Start. Di macOS, buka
DMG, seret Algobatch ke Applications lalu keluarkan disk. Di Linux, izinkan
AppImage dijalankan melalui properti berkas lalu klik dua kali. Jika sistem
menolak pemasangan, hubungi pengelola.

Selesaikan proses dan tinjauan, lalu simpan perubahan. Di **Pengaturan**,
pilih **Verifikasi pembaruan** dan pilih berkas `.algobatch` dari pengelola.
Setelah berhasil, tutup Algobatch. Gunakan berkas yang disorot di Unduhan.
Jalankan EXE, ganti aplikasi di Applications dari DMG, atau pindahkan AppImage
baru ke folder aplikasi dan perbarui pintasannya. Gunakan akun komputer yang
sama dan pertahankan data lokal. Jika gagal, hubungi pengelola. Buku kerja
tetap dapat disiapkan secara luring.

### Maintainer release procedure

- Use a unique increasing three-part version per release. Build natively on
  each target OS and architecture. Set `ALGOBATCH_UPDATE_PUBLIC_KEY` to the
  path of your Ed25519 public PEM before `npm run package`. Keep the private
  key outside the project and distribution. Use the same trust root across
  releases. Deliver the initial trusted installer privately, including to
  users of builds without the verifier. Apply your platform signing and
  notarization policy before signing the finished installer.
- For a signed release, also set `ALGOBATCH_UPDATE_PRIVATE_KEY` to the
  matching private PEM path in the isolated release environment before
  packaging. The build signs its completed installer using the artifact's
  own version and architecture. Use a clean output directory. Distribute the
  `.algobatch` file. Its signature covers the version, platform, architecture
  and installer bytes. The desktop stages only verified newer installers.
  The recruiter completes the native installation. No background installer runs.
  Builds without a pinned key reject updates. Never distribute CI fixtures.
- To suspend a version, apply migration 0004 and run
  `insert into activation.blocked_builds values ('0.2.0') on conflict do nothing`
  as the database owner, substituting the affected version. Device checks
  block connection and further automation without revoking activation.
  An operation already in flight may finish. Clients from before the version
  check identify implicitly as 0.1.0 and show a service error when blocked.
  To lift the block delete that version's row and reopen Algobatch.

### Platform evidence for issue #28

| Environment | Observed | Still unverified |
| --- | --- | --- |
| Ubuntu 24.04.4 LTS x64 under WSL2 | Installed the 0.1.0 fixture, verified a signed 0.2.0 update and replaced the AppImage. Installed SHA-256 matched the build. Eight Playwright checks passed across both builds, covering malformed file rejection, fresh profile, restart, bundled Chromium, retained activation, language, role and legacy draft, blocked automation and offline sample import. | FUSE double-click, interactive OS prompts, real keyring and other distributions. AppImage used extract-and-run. |
| [Ubuntu 22.04.5 LTS](https://github.com/vincentoei/algobatch/actions/runs/50772638965/job/156678877900) and [macOS 26.7.3 arm64](https://github.com/vincentoei/algobatch/actions/runs/50772638965/job/156678877764) | Both runners passed two fixture checks and 181 desktop tests after replacing the AppImage or installing from the DMG. | Interactive launch, FUSE and macOS trust prompts. |
| [Windows Server 2025 Datacenter 10.0.26100](https://github.com/vincentoei/algobatch/actions/runs/50772638965/job/156678877434) | The setup EXE built successfully. PowerShell split a fixture build argument in this run. | Check the latest Desktop workflow for the install and upgrade result after quoting the arguments. Interactive setup on a recruiter laptop remains a release check. |

The previous-version fixture uses current code with lower version metadata.
It uses an isolated profile with a synthetic legacy checkpoint schema and
workbook draft. Default profile discovery, a historical installation,
real platform trust prompts, production signing and recruiter usability
remain release checks. Tests use synthetic activation and can substitute
secure storage when Linux has no keyring. No live tenant is required.

## Build and test

Use Node.js 24 and npm. Run `npm ci` and
`npx playwright install --no-shell chromium` once, then `npm start` for a local build
and launch. The first build needs internet access to download build tools.

- `npm run typecheck` checks the main process, renderer and Playwright tests.
- `npm run test:workbook` runs workbook, preview, session, activation, coordination and update tests
  with Vitest. Activation starts a disposable PostgreSQL cluster on loopback
  as a non-root user. Desktop tests use synthetic RPC responses.
- `npm test` runs the reader tests, builds the unpacked native package and drives its executable with
  Playwright in a fresh profile. On headless Linux use `xvfb-run -a npm test`.
- `npm run package` bundles the matching Playwright Chromium build (downloaded if missing) and creates the native distribution in `release/`. The Desktop
  workflow runs `npm audit` and builds on all three operating systems. It runs
  the Linux AppImage, installs the Windows setup EXE silently, and copies the
  macOS app from the DMG to Applications before ejecting the image. Playwright
  checks first launch and navigation from each distribution. These checks do
  not exercise interactive prompts or OS trust checks on downloaded files.

To retest a locally installed build, set `ALGOBATCH_EXECUTABLE` to the absolute
path to the installed executable and run `npx playwright test`. The test expects
a packaged app and uses no live tenant or recruiter data.
