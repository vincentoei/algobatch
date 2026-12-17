# Algobatch desktop

The Dashboard opens in English on first launch. In Settings, choose English
or Bahasa Indonesia. Algobatch remembers your choice in SQLite on this device.
Open New Import, Module Library, Run History,
Presets or Settings and use Back to return. Actions marked unavailable are
placeholders. This version works offline and needs no Algobash account.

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
and previous approvals are excluded from recovery.

Use **Export copy** for a permanent workbook. Its values become explicit
inputs when imported. **Delete recovery data** removes the local changes for
this workbook and pauses autosave for the open draft. The original file
and exported copies stay unchanged.

## Open a build

Use the artifact for your operating system. These development builds are unsigned.
Only use builds from a trusted source that your device policy permits.

- **Windows** — Run the setup EXE, then open Algobatch from Start.
- **macOS** — Open the DMG, drag Algobatch into Applications and open it there.
- **Linux** — Allow the AppImage to run as a program in file properties and open it.
  The host needs AppImage support (FUSE) and support for Chromium sandboxing.

## Build and test

Use Node.js 24 and npm. Run `npm ci` once, then `npm start` for a local build
and launch. The first build needs internet access to download build tools.

- `npm run typecheck` checks the main process, renderer and Playwright tests.
- `npm run test:workbook` runs the offline reader tests with Vitest.
- `npm test` runs the reader tests, builds the unpacked native package and drives its executable with
  Playwright in a fresh profile. On headless Linux use `xvfb-run -a npm test`.
- `npm run package` creates the native distribution in `release/`. The Desktop
  workflow runs `npm audit` and builds on all three operating systems. It runs
  the Linux AppImage, installs the Windows setup EXE silently, and copies the
  macOS app from the DMG to Applications before ejecting the image. Playwright
  checks first launch and navigation from each distribution. These checks do
  not exercise interactive prompts or OS trust checks on downloaded files.

To retest a locally installed build, set `ALGOBATCH_EXECUTABLE` to the absolute
path to the installed executable and run `npx playwright test`. The test expects
a packaged app and uses no live tenant or recruiter data.
