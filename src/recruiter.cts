import { availableTitle, detailId, observeDecision, readPublication } from "./publication-reader.cjs"
import { moduleKey } from "./module-key.js"
import type { Publication, Comparison, PublicationTarget } from "./publication.js"
import { moduleNameKey } from "./workbook-validation.js"
import { assessmentControls, selectionControls } from "./assessment-controls.js"
import { assembleAssessment, pickerLink, type AssemblyResult } from "./assembly.cjs"
import type { Assembly } from "./assessment.js"
import { allocation, categoryField, companyMenu, closeAccount, readReference, referenceLink } from "./weighted.cjs"
import { essayType } from "./essay.cjs"
import { runModule, editorId, type Creation, type ModuleOperation, type Checkpoint, type Progress } from "./editor.cjs"
import { readControls, type Workspace } from "./workspace.cjs"
import { searchLibrary, readSelection, type ExistingModule } from "./library.cjs"
import type { CreationResult } from "./preload.cjs"
import type { SessionStore } from "./session.js"
import { chromium, type Browser, type ElementHandle, type Page } from "playwright-core"

const origin = "https://team2.algobash.com"
export type Identity = { account: string, organization: string }
type StoppedAssembly = Exclude<AssemblyResult, "ready" | "duplicate" | "previous">
export type Status = (
  | { state: "review" | "offline" | "login" | "challenge" | "paused" | "cleanup" | "unconfirmedIdentity" | "mismatch" | "restricted" | "blocked" | "failed" }
  | { state: "assemblyStopped", reason: StoppedAssembly }
  | { state: "verified", identity: Identity, locale: "en" | "id" | "mixed" }) & { publication?: Publication, reservationLost?: boolean }

const tutorialSelector = ":is([data-tutorial],[data-onboarding],[data-demo])"
const dashboard = /^\/(?:dashboard|modules|assessments)?\/?$/
const authentication = /^\/(?:login|2fa|verify|otp|auth)\/?$/
const modules = new Map<string, "en" | "id">([["Modules", "en"], ["Modul", "id"]])
const assessments = new Map<string, "en" | "id">([["Assessments", "en"], ["Asesmen", "id"]])

function allowed(url: string, editor = false) {
  if (editor && editorId(url)) return true
  const target = new URL(url)
  return target.origin === origin && (dashboard.test(target.pathname) || authentication.test(target.pathname))
    && !/participant|invitation|invite|candidate/i.test(target.search + target.hash)
}

type Inspection = { manual?: boolean, review?: boolean, openMenu?: boolean, library?: boolean, weighted?: boolean, pickerMenu?: ElementHandle, editor?: boolean, picker?: boolean }

async function inspect(page: Page, identity: Identity, options: Inspection = {}): Promise<Status> {
  const { library, editor, picker } = options
  if (!allowed(page.url(), editor)) return { state: "restricted" }
  const snapshot = await page.evaluate(({ allowMenu, weighted, pickerMenu, tutorialSelector }) => {
    const visible = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector))
      .filter(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        && node.getClientRects().length && !node.closest('[hidden],[aria-hidden=true],[inert]'))
    function label(selector: string) {
      const nodes = visible(selector)
      if (nodes.length === 1) return nodes[0].innerText.trim()
    }
    const expired = visible('h1,h2,h3,[role="heading"],[role="alert"],[role="status"],dialog,[role="dialog"],[role="alertdialog"]')
      .some(node => /^(?:(?:your )?session (?:has )?expired|sesi (?:anda )?(?:telah |sudah )?(?:berakhir|kedaluwarsa))\b/i.test(node.innerText.trim()))
    const challenge = visible('input[autocomplete="one-time-code"],input[name="otp"]').length > 0
    const login = visible('input[type="password"],input[type="email"]').length > 0
    const overlay = visible('[aria-modal="true"],dialog[open]').length > 0
    const organization = label('[aria-label="Organization"],[aria-label="Organisasi"],[itemprop="organization"],img[alt="Logo"] + div h1')
    const navigation = 'nav, [role="navigation"]'
    const modules = label(`:is(${navigation}) a[href="/modules"]`)
    const assessments = label(`:is(${navigation}) a[href="/assessments"]`)
    const accounts = visible('[aria-label="Account"],[aria-label="Akun"],[itemprop="email"],[role="banner"] a[href="/profile"] p')
      .map(node => node.innerText.trim()).filter(value => /^[^@\s]+@[^@\s]+$/.test(value))
    const menu = visible('[role="banner"] button:is([aria-label="Menu akun"],[aria-label="Account menu"])[aria-expanded="false"]')
    if (allowMenu && !expired && !login && !challenge && !overlay && (["/", "/assessments"].includes(location.pathname) && organization || location.pathname === "/modules" || weighted && location.pathname === "/modules/edit/weighted")
      && modules && assessments && accounts.length === 0 && menu.length === 1) {
      menu[0].click()
      return { opened: true, url: location.href }
    }
    return {
      url: location.href, tutorial: visible(tutorialSelector).length > 0, expired, challenge, login, overlay, organization, modules, assessments,
      closedAccount: !accounts.length && menu.length === 1,
      assessment: visible('input[aria-label="Judul asesmen"],input[aria-label="Judul Ujian"],input[aria-label="Assessment title"]').length === 1,
      sameMenu: overlay && !accounts.length && menu.length === 1 && menu[0] === pickerMenu,
      account: accounts.length === 1 ? accounts[0] : undefined,
    }
  }, { tutorialSelector, allowMenu: !!options.openMenu, weighted: options.weighted, pickerMenu: options.pickerMenu })
  if (!allowed(snapshot.url, editor) || page.url() !== snapshot.url) return { state: "blocked" }
  if (snapshot.opened) return inspect(page, identity, { ...options, openMenu: false })
  if (snapshot.challenge) return { state: "challenge" }
  if (snapshot.login) return { state: "login" }
  if (snapshot.expired || authentication.test(new URL(snapshot.url).pathname)) return { state: "paused" }
  const moduleLanguage = modules.get(snapshot.modules ?? "")
  const assessmentLanguage = assessments.get(snapshot.assessments ?? "")
  const withoutHeading = snapshot.organization === undefined &&
    (library && new URL(snapshot.url).pathname === "/modules" || options.weighted && editorId(snapshot.url))
  // A completed picker is a manual handoff. Never reopen the account menu
  // over the form or grant verified access on the strength of a closed menu.
  if (options.review && snapshot.assessment && !snapshot.overlay && moduleLanguage && assessmentLanguage &&
    (snapshot.closedAccount || snapshot.account === identity.account) &&
    (withoutHeading || snapshot.organization === identity.organization)) return { state: "review" }
  if (options.review) return { state: "blocked" }
  const current = new URL(snapshot.url)
  if (options.manual && !current.searchParams.has("ca") && /^\/(?:modules|dashboard)?\/?$/.test(current.pathname)) {
    if (snapshot.overlay || snapshot.tutorial || !moduleLanguage || !assessmentLanguage) return { state: "blocked" }
    if ((snapshot.account && snapshot.account !== identity.account) ||
      (snapshot.organization && snapshot.organization !== identity.organization)) return { state: "mismatch" }
    if (!snapshot.account || !snapshot.organization) return { state: "unconfirmedIdentity" }
  }
  const samePicker = picker && options.weighted && options.pickerMenu && snapshot.sameMenu
  if ((snapshot.overlay && !picker) || (!samePicker && snapshot.account !== identity.account) || (!withoutHeading && snapshot.organization !== identity.organization)
    || !moduleLanguage || !assessmentLanguage) return { state: "blocked" }
  return { state: "verified", identity, locale: moduleLanguage === assessmentLanguage ? moduleLanguage : "mixed" }
}

export class WorkspaceBlock extends Error {
  constructor(readonly state: "changed" | "quota" | "subscription" | "throttled") {
    super(state)
  }
}

type Handoff = {
  url?: string, report: Publication, target: PublicationTarget,
  decision: Awaited<ReturnType<typeof observeDecision>>,
  checkpoint: (stage: string, id?: string) => void
}

export class Recruiter {
  private browser?: Browser
  private page?: Page
  private identity?: Identity
  get organization() { return this.identity?.organization }
  private verified = false
  private paused = false
  private needsLogin = false
  private openMenu = true
  private denied = false
  private cleanup = false
  private allocating = false
  private editing = false
  private reviewUrl?: string
  private reader?: Promise<Page>
  private handoff?: Handoff
  private stoppedPicker?: StoppedAssembly
  private retryAt = 0
  private deferredDashboard = false
  private paymentRequired = false
  private throttled = false

  private async checkLimits(page: Page) {
    if (this.throttled || Date.now() < this.retryAt) return "throttled"
    if (this.paymentRequired) return "subscription"
    const notices = await page.locator('[role=alert]:visible,[role=alertdialog]:visible,[role=status]:visible,h1:visible,h2:visible').allInnerTexts()
    for (const text of notices) {
      if (/quota (?:exceeded|reached)|kuota (?:habis|terlampaui)/i.test(text)) return "quota"
      if (/subscription (?:required|expired|inactive)|langganan (?:berakhir|tidak aktif)/i.test(text)) return "subscription"
      if (/too many requests|rate limit|terlalu banyak permintaan/i.test(text)) {
        this.retryAt = Date.now() + 5000
        return "throttled"
      }
    }
  }

  private async requireAvailability(page: Page) {
    const limit = await this.checkLimits(page)
    if (limit) throw new WorkspaceBlock(limit)
    // Searching the library navigates away and can erase a dashboard warning.
    if (await page.locator('[role=alert]:visible,[role=alertdialog]:visible').count()) throw new WorkspaceBlock("changed")
  }

  private permitted(url: string) {
    return this.allocating && url === allocation || allowed(url, this.editing || url === this.reviewUrl)
  }

  constructor(private executablePath: string, private store: SessionStore) {}

  async connect(identity: Identity) {
    if (this.cleanup || this.browser || !identity || typeof identity.account !== "string" || typeof identity.organization !== "string"
      || !/^[^@\s]+@[^@\s]+$/.test(identity.account) || !identity.organization.trim()
      || identity.account.length > 254 || identity.organization.length > 200) return
    this.identity = { account: identity.account, organization: identity.organization }
    this.browser = await chromium.launch({ executablePath: this.executablePath, headless: false, chromiumSandbox: true })
    const context = await this.browser.newContext({ serviceWorkers: "block", acceptDownloads: false })
    await context.addCookies(this.store.read(this.identity))
    this.store.clear()
    await context.route("**/*", route => {
      const request = route.request()
      if (request.isNavigationRequest() && !this.permitted(request.url())) {
        this.denied = true
        return route.abort()
      }
      return route.fallback()
    })
    this.page = await context.newPage()
    const page = this.page
    page.on("framenavigated", frame => {
      if (frame === page.mainFrame()) this.stoppedPicker = undefined
      // A denied document stays blocked until a new Dashboard navigation.
      // The next check still needs fresh account and organization evidence.
      if (frame === page.mainFrame() && !this.editing && !this.handoff && allowed(frame.url()) &&
        /^\/(?:dashboard\/?)?$/.test(new URL(frame.url()).pathname)) this.denied = false
    })
    page.on("response", response => {
      if (this.page !== page || ![401, 402, 429].includes(response.status()) || new URL(response.url()).origin !== origin) return
      if (response.frame() !== page.mainFrame() || !["document", "xhr", "fetch"].includes(response.request().resourceType())) return
      if (response.status() === 429) {
        this.throttled = true
        const retry = response.headers()["retry-after"] ?? ""
        const until = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry)
        this.retryAt = Math.max(this.retryAt, Date.now() + 1000, until || Date.now() + 5000)
        return
      }
      if (response.status() === 402) {
        this.paymentRequired = true
        return
      }
      this.needsLogin = true
      if (this.handoff) this.handoff.report.comparisons = []
      // A stale header can outlive the authenticated session, even across a restart.
      try { this.store.clear() } catch { this.cleanup = true }
    })
    await this.guardNavigation(page)
    context.on("page", async popup => {
      if (popup !== await this.reader) await popup.close().catch(() => {})
    })
    await page.goto(origin, { waitUntil: "domcontentloaded" })
  }

  private async guardNavigation(page: Page) {
    // Playwright routes only see the initial request. Intercept each Chromium
    // document hop too, including redirects, before it reaches the network.
    const protocol = await page.context().newCDPSession(page)
    protocol.on("Fetch.requestPaused", ({ requestId, request: { url } }) => {
      const permitted = this.permitted(url)
      if (!permitted) this.denied = true
      const action = permitted
        ? protocol.send("Fetch.continueRequest", { requestId })
        : protocol.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
      void action.catch(() => { this.denied = true })
    })
    await protocol.send("Fetch.enable", { patterns: [{ resourceType: "Document", requestStage: "Request" }] })
  }

  private publicationEvidence(page: Page, identity: Identity, target: PublicationTarget) {
    return this.readAssessments(page, identity, (reader, verify) => readPublication(reader, target, verify))
  }

  private async readAssessments<T>(page: Page, identity: Identity,
    read: (reader: Page, verify: () => Promise<void>) => Promise<T>) {
    // The recruiter may still be looking at the unsaved form. Never reload it.
    this.reader = page.context().newPage()
    const reader = await this.reader
    try {
      await this.guardNavigation(reader)
      await page.bringToFront()
      return await read(reader, async () => {
        if (this.denied || this.needsLogin || (await inspect(reader, identity, { openMenu: true })).state !== "verified")
          throw Error("Unverified assessment")
        await this.requireAvailability(reader)
      })
    } finally {
      this.reader = undefined
      await reader.close().catch(() => {})
    }
  }

  private async reviewStatus(page: Page, identity: Identity, handoff: Handoff, requested: boolean): Promise<Status> {
    const { target, report, checkpoint } = handoff
    const result: Status = { state: "review", publication: report }
    const confirmed = report.outcome === "published" || report.outcome === "unpublished"
    if (confirmed && !report.comparisons.length) return result

    const current = page.url()
    const { redirect, save, waiting } = handoff.decision()
    if (handoff.url && current !== handoff.url) {
      handoff.url = undefined
      if (!target.id && redirect && redirect === detailId(current)) report.id = target.id = redirect
      requested = true
    }
    const onForm = !!handoff.url
    const access = await inspect(page, identity, { review: onForm, library: onForm, openMenu: !confirmed && !onForm && requested })
    if (access.state === "login" || access.state === "challenge") this.needsLogin = false
    if (waiting && report.outcome === "ready") requested = true
    const lostForm = access.state !== "review" || this.denied || this.needsLogin
    if (lostForm) report.comparisons = []
    // Publication evidence survives losing access to the live comparison.
    if (confirmed) return result
    if (requested || (lostForm && report.outcome === "ready")) {
      report.outcome = "unconfirmed"
      checkpoint(report.outcome, target.id || undefined)
    }
    if (access.state !== "review" && access.state !== "verified") return { ...access, publication: report }
    if (!requested || !target.id || this.denied || this.needsLogin) return result
    if (!onForm && detailId(current) !== target.id && current !== origin + "/assessments" && current !== origin + "/") return result
    try {
      const evidence = await this.publicationEvidence(page, identity, target)
      // A draft while Save is pending may still become active.
      if (evidence === "unpublished" && (onForm || save === true)) return result
      if (evidence === "published" && save === false) return result
      checkpoint(evidence, target.id)
      report.outcome = evidence
    } catch {
      report.outcome = "unconfirmed"
    }
    return result
  }

  async recheck(): Promise<Status> {
    const handoff = this.handoff
    const identity = this.identity
    if (!handoff || !identity) return this.check()
    if (!this.page || this.page.isClosed()) {
      // Restore the read-only check, never recreate an unsaved form.
      await this.close()
      this.handoff = handoff
      handoff.url = undefined
      await this.connect(identity)
    }
    return this.check("publication")
  }

  async check(mode: "session" | "publication" | "assembly" = "session"): Promise<Status> {
    if (this.cleanup) return { state: "cleanup" }
    if (!this.identity) return { state: "offline" }
    const page = this.page
    const identity = this.identity
    if (!page || page.isClosed()) {
      const publication = this.handoff?.report
      if (publication) publication.comparisons = []
      if (publication?.outcome === "ready") {
        publication.outcome = "unconfirmed"
        this.handoff?.checkpoint("unconfirmed")
      }
      return { state: "failed", publication }
    }
    if (this.handoff) return this.reviewStatus(page, identity, this.handoff, mode === "publication")
    if (this.deferredDashboard) {
      if (Date.now() < this.retryAt) return { state: "paused" }
      await this.returnToDashboard(page)
    }
    if (page.url() !== this.reviewUrl) this.reviewUrl = undefined
    let status: Status = this.denied ? { state: "restricted" } : await inspect(page, this.identity, {
      manual: mode === "session" && !this.reviewUrl,
      // Like the library, the Module picker has an account menu but no organization heading.
      library: mode === "assembly" && this.verified && new URL(page.url()).searchParams.get("ca") === "create",
      openMenu: this.openMenu && !this.needsLogin, editor: !!this.reviewUrl,
      weighted: !!this.reviewUrl && !!process.env.ALGOBATCH_REFERENCE_MODULE,
    })
    if (status.state === "login" || status.state === "challenge") {
      this.openMenu = true
      this.needsLogin = false
    } else if (status.state === "paused") {
      this.needsLogin = true
    }
    const cookies = status.state === "verified" && !this.verified && !this.needsLogin
      ? await page.context().cookies(origin) : undefined
    if (this.denied) status = { state: "restricted" }
    else if (this.needsLogin) status = { state: "paused" }
    if (status.state === "verified") {
      if (cookies) this.store.save(this.identity, cookies)
      this.verified = true
      this.openMenu = false
      this.paused = false
    } else if (this.verified) {
      this.store.clear()
      this.verified = false
      this.paused = true
      if (status.state !== "unconfirmedIdentity") await page.bringToFront()
    }
    // A failed picker can lack the workspace heading. Keep the result
    // visible without extending the active picker’s verification exception.
    if (this.stoppedPicker && status.state === "blocked" && !this.denied) {
      return { state: "assemblyStopped", reason: this.stoppedPicker }
    }
    if (this.paused && status.state === "login") return { state: "paused" }
    return status
  }

  private async returnToDashboard(page: Page) {
    // A read-only library or reference check can be throttled too. For a
    // long delay, let session polling finish navigation without taking focus.
    const wait = this.retryAt - Date.now()
    if (wait > 5000) {
      this.deferredDashboard = true
      throw new WorkspaceBlock("throttled")
    }
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
    this.deferredDashboard = false
    this.throttled = false
    // Session polling resumes as soon as the IPC command finishes. Wait for
    // the workspace heading before letting it invalidate the creation result.
    this.openMenu = true
    await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 15000 })
    await page.locator('[aria-label="Organization"],[aria-label="Organisasi"],[itemprop="organization"],img[alt="Logo"] + div h1')
      .first().waitFor({ timeout: 8000 })
  }

  async search(query: string, selected?: ExistingModule) {
    const { page, identity } = this
    if (!page || !identity || typeof query !== "string" || query.length > 250 ||
      (await this.check()).state !== "verified") throw Error("Invalid search")
    if (new URL(page.url()).searchParams.get("ca") === "create") throw Error("Assessment open")
    // The library omits the workspace heading. Check the signed-in account on
    // every page and require full Dashboard verification before releasing results.
    await this.requireAvailability(page)
    const verify = async () => {
      await this.requireAvailability(page)
      if (this.denied || this.needsLogin || (await inspect(page, identity, { openMenu: true, library: true })).state !== "verified") {
        throw Error("Unverified library")
      }
    }
    try {
      if (!selected) return await searchLibrary(page, verify, query)
      const [item] = await searchLibrary(page, verify, query, [selected.source], selected)
      if (!item) return []
      await closeAccount(page)
      return [await readSelection(page, item)]
    } finally {
      if (new URL(page.url()).pathname === "/modules" && !this.needsLogin && !this.denied) {
        await this.returnToDashboard(page)
      }
      if ((await this.check()).state !== "verified") throw Error("Unverified workspace")
    }
  }

  async assessment(selected: ExistingModule[]) {
    const page = this.page
    if (!page) throw Error("Offline")
    const picker = pickerLink(page)
    if (await picker.count() === 1) {
      const library = []
      for (const item of selected) library.push(...await this.search(item.name, item))
      await this.requireAvailability(page)
      if (await picker.count() !== 1) throw Error("Missing assessment link")
      const choices = Object.fromEntries([...assessmentControls, ...selectionControls].map(name => [name, ["Yes", "No"]]))
      return { identity: this.identity!, library, limits: {}, choices, operations: ["Assessment"], picker: true }
    }
    const library = await this.search("")
    await this.requireAvailability(page)
    const { limits, choices, defaults, operations } = await readControls(page)
    if ((await this.check()).state !== "verified") throw Error("Unverified workspace")
    return { identity: this.identity!, library, limits, choices, defaults, operations }
  }

  async recoverAssessment(plan: Assembly, id: string) {
    const { page, identity } = this
    if (!page || !identity || this.handoff) return "unconfirmed"
    return this.publicationEvidence(page, identity, {
      id, title: plan.settings.Title, minutes: plan.minutes, modules: plan.modules.map(({ item }) => moduleKey(item)),
    }).catch(() => "unconfirmed" as const)
  }

  async assemble(plan: Assembly, intent: () => number | bigint, checkpoint: (stage: string, id?: string) => void, renew: () => Promise<void>) {
    const page = this.page
    if (!page) throw Error("Offline")
    if (!this.identity) throw Error("Unverified workspace")
    if (!await this.readAssessments(page, this.identity,
      (reader, verify) => availableTitle(reader, plan.settings.Title, verify))) return "duplicate"
    const comparisons: Comparison[] = []
    const result = await assembleAssessment(page, plan, async () => {
      await renew()
      await this.requireAvailability(page)
      this.openMenu = true
      if ((await this.check("assembly")).state !== "verified") throw Error("Unverified workspace")
      await closeAccount(page)
      this.openMenu = true
    }, intent, id => checkpoint("opened", id), comparisons)
    if (result === "ready") {
      const url = page.url()
      const id = new URL(url).searchParams.get("assessmentId") ?? ""
      this.handoff = {
        url, report: { outcome: "ready", comparisons, id }, checkpoint,
        decision: await observeDecision(page, url, !!plan.workspace.picker),
        target: { id, title: plan.settings.Title, minutes: plan.minutes, modules: plan.modules.map(({ item }) => moduleKey(item)) },
      }
      await page.bringToFront()
    } else if (plan.workspace.picker && result !== "duplicate" && result !== "previous" &&
      new URL(page.url()).pathname === "/modules" && new URL(page.url()).searchParams.get("ca") === "create") {
      this.stoppedPicker = result
    }
    return result
  }

  async pickerWorkspace(live: Workspace, names: string[]) {
    if (!live.reference || !this.page || await pickerLink(this.page).count() !== 1) return live
    // Compact library cards omit counts. Read matching details by ID without opening the picker.
    const requested = new Set(names.map(moduleNameKey))
    const matches = live.library.filter(item => requested.has(moduleNameKey(item.name)))
    const evidence = await this.assessment(matches)
    if (!evidence.picker || evidence.library.length !== matches.length) throw new WorkspaceBlock("changed")
    for (const [index, item] of matches.entries()) Object.assign(item, evidence.library[index])
    return { ...live, picker: true, operations: [...live.operations, "Assessment", "Reuse"],
      choices: { ...live.choices, ...evidence.choices } }
  }

  async creationWorkspace() {
    const page = this.page
    if (!page || !this.identity) throw Error("Offline")
    const library = await this.search("")
    await this.requireAvailability(page)
    const name = process.env.ALGOBATCH_REFERENCE_MODULE
    const position = process.env.ALGOBATCH_REFERENCE_POSITION
    if (name && position && this.identity.account === process.env.ALGOBATCH_OPERATOR) {
      const matches = library.filter(item => item.source === "company" && item.name === name)
      if (matches.length !== 1) throw Error("Ambiguous reference")
      const { id } = matches[0]
      const identity = this.identity
      const verify = async () => {
        await this.requireAvailability(page)
        if (this.denied || this.needsLogin || (await inspect(page, identity, {
          openMenu: true, library: true, editor: !!this.reviewUrl, weighted: !!this.reviewUrl,
        })).state !== "verified") throw Error("Unverified reference")
      }
      page.setDefaultTimeout(8000)
      try {
        this.reviewUrl = await referenceLink(page, verify, id, name)
        await page.goto(this.reviewUrl, { waitUntil: "domcontentloaded" })
        await categoryField(page).waitFor()
        if (page.url() !== this.reviewUrl) throw Error()
        await verify()
        await closeAccount(page)
        const controls = await readReference(page, id, name, position)
        await verify()
        if (page.url() !== this.reviewUrl) throw Error()
        return { identity, library, ...controls }
      } finally {
        this.reviewUrl = undefined
        page.setDefaultTimeout(30000)
        await this.returnToDashboard(page)
        if ((await this.check()).state !== "verified") throw Error("Unverified workspace")
      }
    }
    const menu = page.getByRole("button", { name: /^(New Module|Module Baru|Modul Baru)$/i, expanded: false })
      .and(page.locator('[aria-haspopup="menu"]'))
    if (await menu.count()) {
      if (await page.locator(tutorialSelector + ":visible").count()) throw Error()
      await menu.click({ timeout: 4000 })
      await page.getByRole("button", { name: /^(Multiple Choice|Pilihan Ganda)$/i }).waitFor({ timeout: 4000 })
    }
    const controls = await readControls(page)
    if ((await this.check()).state !== "verified") throw Error("Unverified workspace")
    return { identity: this.identity, library, ...controls }
  }

  async run(creation: Creation, operation: ModuleOperation, checkpoint: Checkpoint, progress?: Progress, renew?: () => Promise<void>): Promise<CreationResult> {
    const weighted = operation.weighted
    const { page, identity } = this
    if (!page || !identity) throw Error()
    let limit: "quota" | "subscription" | "throttled" | undefined
    let pickerMenu: ElementHandle | null = null
    const verify = async (picker = false) => {
      await renew?.()
      limit = await this.checkLimits(page)
      if (limit) throw Error("Workspace unavailable")
      const status = await inspect(page, identity, {
        editor: true, picker, weighted, openMenu: weighted, library: weighted,
        pickerMenu: picker ? pickerMenu ?? undefined : undefined,
      })
      if (weighted && status.state === "verified") {
        await closeAccount(page)
        // The modal obscures the account menu. Bind the picker to the exact
        // verified header node and require fresh evidence again on dismissal.
        if (!picker && editorId(page.url())) {
          await pickerMenu?.dispose()
          const menu = page.locator('[role=banner] button:is([aria-label="Menu akun"],[aria-label="Account menu"]):visible')
          pickerMenu = await menu.count() === 1 ? await menu.elementHandle() : null
        }
      }
      if (["login", "challenge", "paused"].includes(status.state)) this.needsLogin = true
      if (this.denied || this.needsLogin || status.state !== "verified" ||
        await page.locator(tutorialSelector + ":visible").count()) throw Error()
    }
    this.editing = true
    page.setDefaultTimeout(weighted ? 10000 : 4000)
    try {
      const allocate = async () => {
        let url = page.url()
        let control = page.getByRole("button", { name: creation.settings.Type.trim() === "Essay" ? essayType : /^(Multiple Choice|Pilihan Ganda)$/i })
        if (weighted) {
          const { link, cards, target } = await companyMenu(page, verify, creation.settings.Name)
          if (cards.some(card => moduleNameKey(card.name) === moduleNameKey(creation.settings.Name))) throw Error()
          control = link
          url = target.href
        } else if (url !== origin + "/") return false
        await control.click({ trial: true })
        await verify()
        if (operation.kind !== "create") throw Error()
        operation.intent()
        this.allocating = weighted
        // Playwright may wait for a control. Check for late alerts and click
        // in the same browser task on both allocation paths.
        const clicked = await control.evaluate((node, { url, target }) => {
          if (location.href !== url || !(node instanceof HTMLElement) || !node.isConnected ||
            !node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
            node.closest(":disabled,[aria-disabled=true],[inert],[hidden],[aria-hidden=true]")) return false
          if (target && (!(node instanceof HTMLAnchorElement) || node.href !== target || node.target ||
            location.pathname !== "/modules")) return false
          for (const alert of document.querySelectorAll('[role=alert],[role=alertdialog]')) {
            if (alert.checkVisibility({ visibilityProperty: true }) && alert.getClientRects().length) return false
          }
          node.click()
          return true
        }, { url, target: weighted ? allocation : undefined })
        return clicked && url
      }
      const outcome = await runModule(page, creation, operation, allocate, verify, (stage, url, opened) => {
        this.allocating = false
        checkpoint(stage, url, opened)
      }, progress)
      limit ??= await this.checkLimits(page)
      if (limit) return {
        state: limit, url: "url" in outcome ? outcome.url : undefined,
        discrepancy: outcome.state === "difference" ? outcome : "discrepancy" in outcome ? outcome.discrepancy : undefined,
      }
      return outcome
    } finally {
      this.allocating = false
      this.editing = false
      page.setDefaultTimeout(30000)
      if (!this.denied && !this.needsLogin) {
        await this.returnToDashboard(page).catch(() => {})
      }
    }
  }

  async openModule(url: string) {
    const page = this.page
    if (!page || !editorId(url)) return false
    this.reviewUrl = url
    this.openMenu = true
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 10000 })
    if (process.env.ALGOBATCH_REFERENCE_MODULE) await categoryField(page).waitFor({ timeout: 8000 })
    if (page.url() !== url || (await this.check()).state !== "verified") return false
    await page.bringToFront()
    return true
  }

  async signOut() {
    this.cleanup = true
    try {
      await this.close()
    } finally {
      this.store.clear()
    }
    this.cleanup = false
  }

  async close() {
    await this.browser?.close()
    this.handoff = undefined
    this.stoppedPicker = undefined
    this.reviewUrl = undefined
    this.paymentRequired = this.throttled = this.deferredDashboard = false
    this.browser = this.page = this.identity = undefined
    this.verified = this.paused = this.needsLogin = this.denied = false
    this.openMenu = true
  }
}
