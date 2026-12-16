# PRD: Algobash Module & Assessment Automation

Draft v0.1 · 16 December 2026 · Owner: Vincent Oei · Working name: `algo-builder`

## Read first: what the public docs change

Algobash’s help center differs from some assumptions in the original brief. Most of these pages date from August 2023, so confirm each one in the live dashboard before building.

| Topic | What the docs say | Design response |
| --- | --- | --- |
| Drafts | [Creating an assessment](https://faq.algobash.com/docs/create-an-assessment-in-algobash-2-0/) ends with **Save**, which publishes. No draft state is described. | Default to **review mode**: fill the form, stop before Save, and let a human decide. Use a real draft only if one is found. |
| Module limit | An assessment takes at most 6 modules. | Enforce in the schema. |
| Duration and passing score | Duration is set per module. No assessment-level duration or passing score is described. | Treat both as local checks and report metadata until verified. |
| Module creation | Choosing a type appears to generate an “Untitled Module” immediately ([Multiple Choices](https://faq.algobash.com/docs/create-a-multiple-choices-module-in-algobash-2-0/)). | Record its URL at once and resume into it. Dry runs must never click the create button. |
| Post-save edits | An assessment’s module list is locked. Name, deadline and configuration are described as editable, though one passage on the same page says otherwise. | Verify the module list before any save. |

## 1. Executive summary and goals

**Objective.** A local CLI that reads validated JSON or CSV and uses Playwright to create Company Modules and assemble them into assessments in the Algobash 2.0 recruiter dashboard.

**Users.** Recruiters and Talent Acquisition (TA) Ops.

**Non-goals for v1.** Inviting candidates, reading candidate results, editing Algobash library modules, bypassing 2FA or CAPTCHA, and calling undocumented private APIs.

**Success metrics.** Targets are proposals. Before building, time 5 manual assessments to set the baseline.

| Metric | v1 target | How measured |
| --- | --- | --- |
| Recruiter active time per assessment | At least 80% below baseline | Timed trial, including input preparation and review |
| Field-level accuracy | At least 99.5% | Read-back verification and a sampled manual audit |
| Runs completing without intervention (module creation) | At least 90% | Run reports |
| Duplicate modules caused by retries | 0 | Library audit |
| Unintended publishes | 0 | Run reports and dashboard audit |

## 2. Personas and core workflows

| Persona | Needs | Friction today |
| --- | --- | --- |
| Recruiter | Turn a question set into an assessment quickly | Repetitive typing, wrong answer keys, locked mistakes |
| TA Ops lead | Consistent naming, scoring and proctoring across roles | Configuration drifts between recruiters |
| Maintainer (engineer) | Fix the tool quickly when the UI changes | Scattered, brittle selectors |

### Workflow A: bulk-create Company Modules

1. Recruiter fills `modules.json`, or a CSV for Multiple Choice.
2. `algo validate modules.json` checks it offline.
3. `algo plan modules.json` checks the session, existing module names and allowed category values, without changing anything.
4. `algo run modules.json` creates modules one at a time, saves each and reads it back.
5. Recruiter receives a report with created, skipped and needs-review items.

### Workflow B: assemble an assessment

1. Recruiter lists up to 6 modules, by local key (new) or exact name (existing), plus title, deadline and proctoring settings.
2. The tool resolves every reference before opening the assessment form. A missing or ambiguous name stops the run.
3. The tool fills the form, adds modules in order and sets per-module options.
4. In review mode (default, headed), the recruiter checks the screen and clicks Save or abandons it. The tool records which happened.
5. Publishing by the tool requires `--publish` and typing the assessment title to confirm.

## 3. Input data schema

Rules worth noting: Multiple Choice has `questions[]`, while Essay has a single `question`, so the one-question rule is structural. Every declared language needs its own text. Limits marked “assumed” must be checked in the UI.

```ts
import { z } from "zod";

const Key = z.string().regex(/^[a-z0-9][a-z0-9-]{2,63}$/);
const L10n = z.object({
  en: z.string().min(1).optional(),
  id: z.string().min(1).optional(),
}).strict();

const moduleBase = {
  key: Key, // stable idempotency key, never shown to candidates
  name: z.string().min(3).max(100), // max assumed
  languages: z.array(z.enum(["en", "id"])).min(1).max(2),
  durationMinutes: z.number().int().min(5).max(60),
  difficulty: z.enum(["none", "easy", "medium", "complex"]).default("none"),
  category: z.string().min(1),
  suitablePositions: z.array(z.string().min(1)).min(1),
  description: z.string().optional(),
  instruction: L10n.optional(), // omit to keep Algobash's default
};

const Option = z.object({
  text: L10n,
  correct: z.boolean().optional(),
  score: z.number().min(0).optional(),
}).strict();

const McModule = z.object({
  ...moduleBase,
  type: z.literal("multiple_choice"),
  questions: z.array(z.object({
    prompt: L10n,
    scoring: z.enum(["single_correct", "by_score"]),
    options: z.array(Option).min(2).max(8), // max assumed
  }).strict()).min(1),
}).strict();

const AiScoring = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("none") }),
  z.object({ mode: z.literal("default") }),
  z.object({ mode: z.literal("hints"), hints: z.array(z.string().min(1)).min(1) }),
  z.object({ mode: z.literal("custom_prompt"), prompt: z.string().min(20) }),
]);

const EssayModule = z.object({
  ...moduleBase,
  type: z.literal("essay"),
  question: z.object({ prompt: L10n }).strict(),
  answerFormats: z.array(z.enum(["paragraph", "file_upload", "whiteboard"])).min(1),
  aiScoring: AiScoring.default({ mode: "none" }),
}).strict();

const ModuleRef = z.object({
  moduleKey: Key.optional(),
  existingName: z.string().min(1).optional(),
  source: z.enum(["company", "algobash"]).default("company"),
  randomizeQuestions: z.boolean().optional(), // Multiple Choice only
  randomizeOptions: z.boolean().optional(), // Multiple Choice only
}).strict();

const Assessment = z.object({
  key: Key,
  title: z.string().min(3).max(120), // max assumed
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  modules: z.array(ModuleRef).min(1).max(6),
  proctoring: z.object({ webcam: z.boolean(), screen: z.boolean() })
    .default({ webcam: false, screen: false }), // verify 2.0 toggles
  expectedDurationMinutes: z.number().int().positive().optional(), // local check
  passingScore: z.number().min(0).max(100).optional(), // report only
}).strict();

export const InputFile = z.object({
  schemaVersion: z.literal("1.0"),
  modules: z.array(z.discriminatedUnion("type", [McModule, EssayModule])).default([]),
  assessments: z.array(Assessment).default([]),
}).strict().superRefine((file, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  const keys = new Set<string>();
  const names = new Set<string>();

  for (const m of file.modules) {
    if (keys.has(m.key) || names.has(m.name)) fail(`${m.key}: duplicate key or name`);
    keys.add(m.key);
    names.add(m.name);

    const texts = m.type === "essay"
      ? [m.question.prompt]
      : m.questions.flatMap(q => [q.prompt, ...q.options.map(o => o.text)]);
    if (m.instruction) texts.push(m.instruction);
    for (const lang of m.languages)
      if (texts.some(t => !t[lang])) fail(`${m.key}: missing ${lang} text`);

    if (m.type === "multiple_choice") {
      for (const [i, q] of m.questions.entries()) {
        const ok = q.scoring === "single_correct"
          ? q.options.filter(o => o.correct).length === 1 &&
            q.options.every(o => o.score === undefined)
          : q.options.every(o => o.score !== undefined && o.correct === undefined) &&
            q.options.some(o => (o.score ?? 0) > 0);
        if (!ok) fail(`${m.key} Q${i + 1}: invalid answer key`);
      }
    } else {
      if (m.answerFormats.includes("whiteboard") && m.answerFormats.length > 1)
        fail(`${m.key}: whiteboard cannot be combined`);
      if (m.aiScoring.mode !== "none" && !m.answerFormats.includes("paragraph"))
        fail(`${m.key}: AI scoring requires paragraph answers`);
    }
  }

  for (const a of file.assessments)
    for (const r of a.modules) {
      if (!r.moduleKey === !r.existingName) fail(`${a.key}: use moduleKey or existingName`);
      if (r.moduleKey && !keys.has(r.moduleKey)) fail(`${a.key}: unknown ${r.moduleKey}`);
    }
});
```

### Sample payload

```json
{
  "schemaVersion": "1.0",
  "modules": [
    {
      "key": "be-http-basics-v1",
      "type": "multiple_choice",
      "name": "Backend - HTTP Basics v1",
      "languages": ["en"],
      "durationMinutes": 15,
      "difficulty": "easy",
      "category": "Programming",
      "suitablePositions": ["Backend Developer"],
      "questions": [
        {
          "prompt": { "en": "Which HTTP method is idempotent by definition?" },
          "scoring": "single_correct",
          "options": [
            { "text": { "en": "PUT" }, "correct": true },
            { "text": { "en": "POST" } },
            { "text": { "en": "PATCH" } }
          ]
        },
        {
          "prompt": { "en": "A client sends no credentials. Best status code?" },
          "scoring": "by_score",
          "options": [
            { "text": { "en": "401" }, "score": 10 },
            { "text": { "en": "403" }, "score": 3 },
            { "text": { "en": "500" }, "score": 0 }
          ]
        }
      ]
    },
    {
      "key": "be-incident-essay-v1",
      "type": "essay",
      "name": "Backend - Incident Analysis v1",
      "languages": ["en"],
      "durationMinutes": 30,
      "difficulty": "medium",
      "category": "Programming",
      "suitablePositions": ["Backend Developer"],
      "question": {
        "prompt": { "en": "API latency tripled after a deploy. How do you investigate?" }
      },
      "answerFormats": ["paragraph"],
      "aiScoring": {
        "mode": "custom_prompt",
        "prompt": "Score 0-100 on hypothesis quality, use of evidence and safe rollback."
      }
    }
  ],
  "assessments": [
    {
      "key": "be-screen-q1-2027",
      "title": "Backend Screening - Q1 2027",
      "deadline": "2027-03-31",
      "modules": [
        { "moduleKey": "be-http-basics-v1", "randomizeOptions": true },
        { "moduleKey": "be-incident-essay-v1" }
      ],
      "proctoring": { "webcam": true, "screen": false },
      "expectedDurationMinutes": 45,
      "passingScore": 70
    }
  ]
}
```

Category and position values above are placeholders. `plan` must compare them with the live dropdown options.

**CSV (Multiple Choice, v1).** One row per question, converted to the same schema before validation. Module columns repeat and must agree across rows.

```csv
module_key,module_name,duration,difficulty,category,positions,lang,question,scoring,opt1,opt2,opt3,answer
be-http-basics-v1,Backend - HTTP Basics v1,15,easy,Programming,Backend Developer,en,Which method is idempotent?,single_correct,PUT,POST,PATCH,1
```

For `by_score`, `answer` holds pipe-separated scores such as `10|3|0`.

## 4. System architecture and tech stack

**Recommendation:** a TypeScript CLI using the Playwright library, with Zod for validation. TypeScript matches Playwright’s primary tooling and lets the schema produce the types. A local web UI can wrap the same core in Phase 2.

| Concern | Choice |
| --- | --- |
| Runtime | Node.js LTS, TypeScript |
| Browser | Playwright with Chromium |
| Validation and CSV | Zod, `csv-parse` |
| CLI and logs | `commander`, `pino` (JSON lines) |
| State | SQLite ledger (`better-sqlite3`) |
| Tests | Vitest for schema and ledger; Playwright tests for page objects and a live smoke check |

```text
src/
  cli.ts            # auth, validate, plan, run, resume, doctor
  schema/           # Zod schema, CSV adapter, lint warnings
  core/             # planner, ledger, step runner, errors
  algobash/
    session.ts
    locators.ts     # the only place selectors live
    pages/          # modules, mcEditor, essayEditor, assessment
    richText.ts
inputs/             # gitignored: contains answer keys
runs/<runId>/       # log.jsonl, report.md, screenshots, trace
.auth/state.json    # gitignored
```

The flow is: input, schema, planner (diff against the ledger), page objects, read-back verifier, report.

### Session management

Algobash uses email and password with [optional 2FA](https://faq.algobash.com/docs/algobash-2-0-authentication/). It also separates the recruiter and candidate app domains, so configure the recruiter URL only.

- `algo auth login` opens a headed browser. The human enters credentials and the 2FA code; the tool never stores a TOTP secret.
- On reaching the dashboard, the tool saves `storageState`.
- Every run probes the session first. If expired, it exits with `AUTH_EXPIRED` and never loops on login.
- `storageState` covers cookies, localStorage and optionally IndexedDB, not sessionStorage. If the token lives in sessionStorage, add an init script or log in once per run.

```ts
import { chromium, type Browser } from "playwright";
import { chmod } from "node:fs/promises";
import { ui } from "./locators";

const STATE = ".auth/state.json";
const BASE = process.env.ALGOBASH_BASE_URL!;

export async function login() {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(BASE);
  console.log("Log in (including 2FA) in the browser window.");
  await ui.modulesNav(page).waitFor({ timeout: 300_000 });
  await context.storageState({ path: STATE, indexedDB: true });
  await chmod(STATE, 0o600); // use OS ACLs on Windows
  await browser.close();
}

export async function openSession(browser: Browser, headed: boolean) {
  const context = await browser.newContext({ storageState: STATE });
  const page = await context.newPage();
  await page.goto(BASE);
  await ui.modulesNav(page).or(ui.loginEmail(page)).first().waitFor();
  if (await ui.loginEmail(page).isVisible()) throw new Error("AUTH_EXPIRED");
  return { context, page };
}
```

### Execution modes and pacing

| Mode | Browser | Writes to Algobash |
| --- | --- | --- |
| `validate` | None | No |
| `plan` | Headless | No: navigation and reads only |
| `run --modules-only` | Headless, or `--headed --slowmo 250` | Creates modules |
| `run` (review, default) | Headed, required | Creates modules; human saves the assessment |
| `run --publish` | Either | Creates and publishes after typed confirmation |

Run one browser and one write at a time. Add a configurable 0.5 to 1.5 second pause between saved items and back off on HTTP 429. The pause limits server load; it is not for evading bot detection. Within a form, wait on UI state and never on fixed sleeps.

## 5. Functional requirements and automation flows

### FR-1 Login and session check

*As a recruiter, I log in once and reuse the session safely.*

- [ ] A headed login completes with and without 2FA.
- [ ] An expired session fails within 15 seconds with the command to fix it.
- [ ] The tool shows the active organization or team and aborts if it differs from `ALGOBASH_ORG`.
- [ ] The UI language is set or detected; unsupported languages fail early.

### FR-2 Validate and plan

*As a TA Ops lead, I see every problem before anything is created.*

- [ ] `validate` reports all errors in one pass, with file paths to each.
- [ ] `plan` lists each item as create, skip, resume, conflict or needs review.
- [ ] `plan` flags unknown category or position values and name collisions.
- [ ] Neither command clicks a create or save control.

### FR-3 Module creation

*As a recruiter, I turn a file into Company Modules that match it exactly.*

1. Check the ledger, then search Company Modules by exact name.
2. Open **Modules**, click **+ New Module** and pick **Multiple Choices** or **Essay and Whiteboard**.
3. Record the new module URL in the ledger immediately.
4. Set name, duration, languages, description, instruction, difficulty, category and suitable positions.
5. Multiple Choice: for each question and language, fill the prompt and options, choose **1 correct answer** or **By Score**, and set the key.
6. Essay: fill the prompt, select answer formats, then set AI scoring (None, Default, Hints or Custom Prompt, per the [AI Essay guide](https://faq.algobash.com/docs/ai-essay/)).
7. Click **Save**, wait for confirmation, reload, and compare every field.

- [ ] A module is `verified` only after read-back matches, including the answer key.
- [ ] Filling overwrites existing values, so resuming never appends duplicate options.
- [ ] A mismatch marks the module `needs_review` and blocks assessments that use it.

### FR-4 Assessment assembly

*As a recruiter, I get a correctly configured assessment that I approve.*

1. Confirm every module reference is verified or resolves to exactly one existing module.
2. Start a new assessment (default title “Untitled Test”) and record its URL if one is issued.
3. Set the title and optional deadline. The docs say the cutoff is 00:00, so confirm which day is the last usable one and in which timezone.
4. Add modules with the **+** control, in input order.
5. Set question and option randomization, programming language exclusions (Phase 2) and proctoring.
6. Compare the on-screen summary with the input and take a screenshot.
7. Review mode: wait in the terminal while the human saves or abandons, then verify the outcome in the list.
8. Publish mode: require the typed title, click **Save** once, then verify.

- [ ] Without `--publish`, the tool never clicks the publishing control.
- [ ] Any module count, order or setting mismatch aborts before save.
- [ ] The tool never opens participant invitation screens.
- [ ] `passingScore` appears in the report as “not applied in Algobash” unless a matching field is found.

### FR-5 Resume and reporting

- [ ] `algo resume <runId>` continues from the ledger and creates no second copy.
- [ ] Changed content under an existing key is reported as a conflict. The user chooses a new key and name.
- [ ] Each run writes a report with links, statuses and errors.

## 6. Error handling, edge cases and observability

| Code or case | Behavior |
| --- | --- |
| `VALIDATION_FAILED` | Stop before launching the browser. |
| `AUTH_EXPIRED` | Save progress, stop, ask for `auth login`. |
| `LOCATOR_NOT_FOUND` | Screenshot and stop the whole batch: the UI probably changed. |
| `UI_TIMEOUT` on navigation or fill | Retry up to 2 times. |
| `SAVE_UNKNOWN` (no confirmation after Save) | Never click again blindly. Reload and reconcile. |
| `VERIFY_MISMATCH` | Mark `needs_review`, continue with independent modules. |
| `NAME_CONFLICT` | Skip and report; never adopt a module by name alone. |
| Crash after create click, before URL recorded | Mark `needs_review`; a human checks for an orphan “Untitled Module”. |
| Quota, subscription or locked module | Stop with the on-screen message. Module creation needs an active subscription. |
| Unexpected modal or toast | Handle known ones; otherwise screenshot and stop. |

**Ledger states:** `planned`, `creating`, `draft_created` (URL known), `save_clicked`, `verified`, `needs_review`, `failed`. Each row stores key, content hash, name, remote URL, run ID and timestamps, scoped by organization.

### Step runner: retries and evidence

```ts
type Ctx = { page: Page; runDir: string; itemKey: string; log: Logger };

// Set retries only for idempotent work. Never for create, save or publish clicks.
export async function step<T>(
  ctx: Ctx, name: string, fn: () => Promise<T>, retries = 0,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    try {
      const result = await fn();
      ctx.log.info({ item: ctx.itemKey, step: name, attempt, ms: Date.now() - started });
      return result;
    } catch (err) {
      const shot = `${ctx.runDir}/${ctx.itemKey}-${name}-${attempt}.png`;
      await ctx.page.screenshot({ path: shot, fullPage: true }).catch(() => {});
      ctx.log.error({ item: ctx.itemKey, step: name, attempt, shot, err });
      if (attempt > retries) throw err;
    }
  }
}
```

### Resume-safe module creation

```ts
export async function ensureModule(ctx: Ctx, m: ModuleInput) {
  const hash = contentHash(m); // SHA-256 of stably serialized JSON
  const row = ledger.get(m.key);

  if (row && row.hash !== hash) throw new AlgoError("CONTENT_CHANGED");
  if (row?.status === "verified") return row;

  if (row?.remoteUrl) {
    await ctx.page.goto(row.remoteUrl);
    if (row.status === "save_clicked" && await matches(ctx.page, m))
      return ledger.set(m.key, { status: "verified" });
  } else {
    if (row?.status === "creating") throw new AlgoError("NEEDS_REVIEW");
    if (await findByName(ctx.page, m.name)) throw new AlgoError("NAME_CONFLICT");
    ledger.set(m.key, { status: "creating", hash, name: m.name });
    await createBlankModule(ctx.page, m.type); // clicked once
    ledger.set(m.key, { status: "draft_created", remoteUrl: ctx.page.url() });
  }

  await fillModule(ctx, m); // overwrite semantics
  ledger.set(m.key, { status: "save_clicked" }); // written before the click
  await saveModule(ctx.page);
  await ctx.page.reload();
  if (!(await matches(ctx.page, m))) throw new AlgoError("VERIFY_MISMATCH");
  return ledger.set(m.key, { status: "verified" });
}
```

### Resilient locators and rich text

Prefer role, then label, placeholder, text and test ID. Scope modal actions to the dialog. A CSS fallback is allowed only in `locators.ts`, with a comment explaining why. The names below are guesses until codegen confirms them.

```ts
export const ui = {
  modulesNav: (p: Page) => p.getByRole("link", { name: /^modules$/i }),
  loginEmail: (p: Page) => p.getByLabel(/email/i),
  newModule: (p: Page) => p.getByRole("button", { name: /new module/i }),
  moduleName: (p: Page) => p.getByRole("textbox", { name: /module name/i }),
  save: (p: Page) => p.getByRole("button", { name: /^save$/i }),
};

import { expect } from "@playwright/test";

export async function fillRichText(editor: Locator, text: string) {
  const keyboard = editor.page().keyboard;
  await editor.click();
  await editor.press("ControlOrMeta+A");
  await editor.press("Backspace");
  for (const [i, line] of text.split("\n").entries()) {
    if (i > 0) await keyboard.press("Enter");
    await keyboard.insertText(line);
  }
  const clean = (s: string) => s.replace(/\s+/g, " ").trim();
  await expect.poll(async () => clean(await editor.innerText())).toBe(clean(text));
}
```

If the editor sits in an iframe, locate it with `frameLocator`. v1 supports plain text with line breaks only.

### Observability

```json
{"level":"info","runId":"20261216-0930-a1","item":"be-http-basics-v1","step":"fill_question_2","attempt":1,"ms":812}
```

Keep screenshots on failure and before every assessment save. Record a Playwright trace after login and keep it only for failed items. Exit codes: 0 success, 1 partial failure, 2 invalid input, 3 authentication, 4 UI changed. `algo doctor` checks critical locators without writing anything; run it before large batches.

## 7. Security and compliance

- **Permission first.** Get written confirmation that Algobash’s terms allow UI automation of your tenant.
- **Account.** Use a named account with the least role that can create modules and assessments. Keep 2FA on.
- **Secrets.** `.env` holds `ALGOBASH_BASE_URL`, `ALGOBASH_ORG` and optionally the email. Prefer typing the password at login, or use the OS keychain.
- **Sensitive files.** `storageState`, traces and screenshots can expose sessions. Inputs expose answer keys. Gitignore them all, restrict access and delete run artifacts after 14 days (proposed).
- **Log redaction.** Never log cookies, tokens, passwords or answer keys.
- **Candidate boundary.** Block the candidate app domain with `context.route`, and include no locators for invite, resend or delete submission. Do not read participant data.
- **Proctoring and privacy.** Webcam and screen capture affect candidates. TA Ops should own the defaults and candidate notice, checked against Indonesia’s PDP Law and any other applicable rules.
- **AI scoring.** Essay AI grading uses credits when candidates submit. Show this in the plan and keep a human in hiring decisions.

## 8. MVP scope and roadmap

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| 0: Discovery spike | Codegen, permission check, answers to the questions below | Locator map and a go or no-go decision |
| 1: MVP | Auth, validate, plan, Multiple Choice and Essay, assessment in review mode, ledger, reports, JSON and MC CSV | 3 real assessments with no duplicates or unintended publishes |
| 1.1 | Existing module reuse, `--publish`, `doctor` on a schedule, bilingual hardening | Success metrics met for one month |
| 2 | Spreadsheet, SQL, Programming (starter file, grading file, test cases, memory and runtime limits), Interview, images, local web UI | Each type passes read-back tests |
| 3 | LLM drafts schema-valid JSON from a job description | A named reviewer approves every question and answer key before ingestion |

Existing-module references can ship in Phase 1 if search proves simple. The LLM step should only produce an input file, never drive the browser. It also needs checks for bias, duplicate questions and wrong keys.

## Assumptions and open questions

### Working assumptions

- The tenant has an active subscription covering the module types used.
- The recruiter account can create modules and assessments.
- A test workspace or clearly named test modules are available.
- The dashboard supports Chromium and an English UI.

### To inspect with codegen

```bash
# First session: log in by hand and save state (treat this file as a secret)
npx playwright codegen --save-storage=.auth/state.json "$ALGOBASH_BASE_URL"
# Later sessions
npx playwright codegen --load-storage=.auth/state.json "$ALGOBASH_BASE_URL"
```

Codegen performs real actions, so use test names and never save a real assessment while exploring.

| # | Question | Why it matters |
| --- | --- | --- |
| 1 | Is there a draft state or a second button besides Save? | Decides the default assessment mode |
| 2 | Does picking a module or assessment create a server record at once, with a stable URL? | Resume and orphan handling |
| 3 | Are there duration, passing score or weighting fields anywhere? | Schema scope |
| 4 | Which proctoring toggles exist in 2.0, and what are their defaults? | The 2.0 overview mentions copy and IP flagging; webcam and screen toggles come from [older docs](https://faq.algobash.com/docs/create-a-new-test/) |
| 5 | Which rich-text editor is used (ProseMirror, Quill, TinyMCE, other)? Is it in an iframe? | Text entry and read-back |
| 6 | Are fields accessible by role or label? Any test IDs? | Locator stability |
| 7 | Are category, position and language controls native selects or custom comboboxes? | Interaction pattern |
| 8 | What are the real limits on name length, options, questions and scores? | Schema constraints |
| 9 | Is there autosave? What confirms a successful Save? | Avoids lost or double writes |
| 10 | Where is the session token stored, and how long does it last? | `storageState` viability |
| 11 | Is module search exact, paginated, and are duplicate names allowed? | Idempotency |
| 12 | Can modules be deleted or archived? | Cleanup of test and orphan records |
| 13 | Will Algobash offer bulk import, an API or a [custom module service](https://faq.algobash.com/docs/custom-module-request/) that meets the need? | Could shrink or replace this build |

**Decision needed before Phase 1:** if there is no draft state, is review mode (a human clicks Save) acceptable? This PRD assumes yes.
