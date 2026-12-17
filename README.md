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
row counts and original cell values. Correct structural errors in Excel and
choose the file again. Preview runs locally and does not start a Run.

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
