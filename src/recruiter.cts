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

async function inspect(page: Page, identity: Identity): Promise<Status> {
  if (!allowed(page.url())) return { state: "blocked" }
  const snapshot = await page.evaluate(() => {
    const visible = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector))
      .filter(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        && node.getClientRects().length && !node.closest('[hidden],[aria-hidden=true],[inert]'))
    function label(selector: string) {
      const nodes = visible(selector)
      if (nodes.length === 1) return nodes[0].innerText.trim()
    }
    return {
      url: location.href,
      challenge: visible('input[autocomplete="one-time-code"],input[name="otp"]').length > 0,
      login: visible('input[type="password"],input[type="email"]').length > 0,
      account: label('[aria-label="Account"],[aria-label="Akun"],[itemprop="email"]'),
      organization: label('[aria-label="Organization"],[aria-label="Organisasi"],[itemprop="organization"]'),
      modules: label('a[href="/modules"]'),
      assessments: label('a[href="/assessments"]'),
      overlay: visible('[aria-modal="true"],dialog[open]').length > 0,
    }
  })
  if (!allowed(snapshot.url) || page.url() !== snapshot.url) return { state: "blocked" }
  if (snapshot.challenge) return { state: "challenge" }
  if (snapshot.login || authentication.test(new URL(snapshot.url).pathname)) return { state: "login" }
  const moduleLanguage = modules.get(snapshot.modules ?? "")
  const assessmentLanguage = assessments.get(snapshot.assessments ?? "")
  if (snapshot.overlay || snapshot.account !== identity.account || snapshot.organization !== identity.organization
    || !moduleLanguage || !assessmentLanguage) return { state: "blocked" }
  return { state: "verified", identity, locale: moduleLanguage === assessmentLanguage ? moduleLanguage : "mixed" }
}

export class Recruiter {
  private browser?: Browser
  private page?: Page
  private identity?: Identity
  private verified = false
  private paused = false
  private denied = false
  private cleanup = false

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
      if (request.isNavigationRequest() && !allowed(request.url())) {
        this.denied = true
        return route.abort()
      }
      return route.fallback()
    })
    this.page = await context.newPage()
    // Playwright routes only see the initial request. Intercept each Chromium
    // document hop too, including redirects, before it reaches the network.
    const protocol = await context.newCDPSession(this.page)
    protocol.on("Fetch.requestPaused", ({ requestId, request: { url } }) => {
      const permitted = allowed(url)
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
    const status = this.denied ? { state: "blocked" as const } : await inspect(this.page, this.identity)
    if (status.state === "verified") {
      if (!this.verified) this.store.save(this.identity, await this.page.context().cookies(origin))
      this.verified = true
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
    this.verified = this.paused = this.denied = false
  }
}
