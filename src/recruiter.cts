import { createModule, editorId, type Creation, type Checkpoint } from "./editor.cjs"
import { readControls } from "./workspace.cjs"
import { searchLibrary } from "./library.cjs"
import type { SessionStore } from "./session.js"
import { chromium, type Browser, type Page } from "playwright-core"

const origin = "https://team2.algobash.com"
export type Identity = { account: string, organization: string }
export type Status =
  | { state: "offline" | "login" | "challenge" | "paused" | "cleanup" | "blocked" | "failed" }
  | { state: "verified", identity: Identity, locale: "en" | "id" | "mixed" }

const dashboard = /^\/(?:dashboard|modules|assessments)?\/?$/
const authentication = /^\/(?:login|2fa|verify|otp|auth)\/?$/
const modules = new Map<string, "en" | "id">([["Modules", "en"], ["Modul", "id"]])
const assessments = new Map<string, "en" | "id">([["Assessments", "en"], ["Asesmen", "id"]])

function allowed(url: string) {
  const target = new URL(url)
  return target.origin === origin && (dashboard.test(target.pathname) || authentication.test(target.pathname))
    && !/participant|invitation|invite|candidate/i.test(target.search + target.hash)
}

async function inspect(page: Page, identity: Identity, openMenu: boolean, library = false, editor = false): Promise<Status> {
  if (!allowed(page.url()) && !(editor && editorId(page.url()))) return { state: "blocked" }
  const snapshot = await page.evaluate(allowMenu => {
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
    if (allowMenu && !expired && !login && !challenge && !overlay && (location.pathname === "/" && organization || location.pathname === "/modules")
      && modules && assessments && accounts.length === 0 && menu.length === 1) {
      menu[0].click()
      return { opened: true, url: location.href }
    }
    return {
      url: location.href, expired, challenge, login, overlay, organization, modules, assessments,
      account: accounts.length === 1 ? accounts[0] : undefined,
    }
  }, openMenu)
  if ((!allowed(snapshot.url) && !(editor && editorId(snapshot.url))) || page.url() !== snapshot.url) return { state: "blocked" }
  if (snapshot.opened) return inspect(page, identity, false, library)
  if (snapshot.challenge) return { state: "challenge" }
  if (snapshot.login) return { state: "login" }
  if (snapshot.expired || authentication.test(new URL(snapshot.url).pathname)) return { state: "paused" }
  const moduleLanguage = modules.get(snapshot.modules ?? "")
  const assessmentLanguage = assessments.get(snapshot.assessments ?? "")
  const absentOnLibrary = library && new URL(snapshot.url).pathname === "/modules" && snapshot.organization === undefined
  if (snapshot.overlay || snapshot.account !== identity.account || (!absentOnLibrary && snapshot.organization !== identity.organization)
    || !moduleLanguage || !assessmentLanguage) return { state: "blocked" }
  return { state: "verified", identity, locale: moduleLanguage === assessmentLanguage ? moduleLanguage : "mixed" }
}

export class Recruiter {
  private browser?: Browser
  private page?: Page
  private identity?: Identity
  private verified = false
  private paused = false
  private needsLogin = false
  private openMenu = true
  private denied = false
  private cleanup = false
  private editing = false

  private permitted(url: string) {
    return allowed(url) || (this.editing && !!editorId(url))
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
    page.on("response", response => {
      if (this.page !== page || response.status() !== 401 || new URL(response.url()).origin !== origin) return
      if (response.frame() !== page.mainFrame() || !["document", "xhr", "fetch"].includes(response.request().resourceType())) return
      this.needsLogin = true
      // A stale header can outlive the authenticated session, even across a restart.
      try { this.store.clear() } catch { this.cleanup = true }
    })
    // Playwright routes only see the initial request. Intercept each Chromium
    // document hop too, including redirects, before it reaches the network.
    const protocol = await context.newCDPSession(this.page)
    protocol.on("Fetch.requestPaused", ({ requestId, request: { url } }) => {
      const permitted = this.permitted(url)
      if (!permitted) this.denied = true
      const action = permitted
        ? protocol.send("Fetch.continueRequest", { requestId })
        : protocol.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
      void action.catch(() => { this.denied = true })
    })
    await protocol.send("Fetch.enable", { patterns: [{ resourceType: "Document", requestStage: "Request" }] })
    context.on("page", popup => void popup.close().catch(() => {}))
    await this.page.goto(origin, { waitUntil: "domcontentloaded" })
  }

  async check(): Promise<Status> {
    if (this.cleanup) return { state: "cleanup" }
    if (!this.identity) return { state: "offline" }
    if (!this.page || this.page.isClosed()) return { state: "failed" }
    let status: Status = this.denied ? { state: "blocked" } : await inspect(this.page, this.identity, this.openMenu && !this.needsLogin)
    if (status.state === "login" || status.state === "challenge") {
      this.openMenu = true
      this.needsLogin = false
    } else if (status.state === "paused") {
      this.needsLogin = true
    }
    const cookies = status.state === "verified" && !this.verified && !this.needsLogin
      ? await this.page.context().cookies(origin) : undefined
    if (this.denied) status = { state: "blocked" }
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
      await this.page.bringToFront()
    }
    if (this.paused && status.state === "login") return { state: "paused" }
    return status
  }

  async search(query: string) {
    const { page, identity } = this
    if (!page || !identity || typeof query !== "string" || query.length > 250 ||
      (await this.check()).state !== "verified") throw Error("Invalid search")
    // The library omits the workspace heading. Check the signed-in account on
    // every page and require full Dashboard verification before releasing results.
    const verify = async () => {
      if (this.denied || this.needsLogin || (await inspect(page, identity, true, true)).state !== "verified") {
        throw Error("Unverified library")
      }
    }
    try {
      return await searchLibrary(page, verify, query)
    } finally {
      if (new URL(page.url()).pathname === "/modules" && !this.needsLogin && !this.denied) {
        await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 15000 })
        await page.locator('[aria-label="Organization"],[aria-label="Organisasi"],[itemprop="organization"],img[alt="Logo"] + div h1')
          .first().waitFor({ timeout: 8000 })
        this.openMenu = true
      }
      if ((await this.check()).state !== "verified") throw Error("Unverified workspace")
    }
  }

  async workspace() {
    const page = this.page
    if (!page || !this.identity) throw Error("Offline")
    const library = await this.search("")
    const controls = await readControls(page)
    if ((await this.check()).state !== "verified") throw Error("Unverified workspace")
    return { identity: this.identity, library, ...controls }
  }

  async create(creation: Creation, existing: Set<string>, checkpoint: Checkpoint) {
    const { page, identity } = this
    if (!page || !identity) throw Error()
    const verify = async () => {
      if (this.denied || this.needsLogin || (await inspect(page, identity, false, false, true)).state !== "verified" ||
        await page.locator("[data-tutorial]:visible,[data-onboarding]:visible,[data-demo]:visible").count()) throw Error()
    }
    this.editing = true
    page.setDefaultTimeout(4000)
    try {
      return await createModule(page, creation, existing, verify, checkpoint)
    } finally {
      this.editing = false
      page.setDefaultTimeout(30000)
      if (!this.denied && !this.needsLogin) {
        await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => {})
        this.openMenu = true
      }
    }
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
    this.browser = this.page = this.identity = undefined
    this.verified = this.paused = this.needsLogin = this.denied = false
    this.openMenu = true
  }
}
