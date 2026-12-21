import { moduleNameKey } from "./workbook-validation.js"
import { moduleKey } from "./module-key.js"
import type { Locator, Page } from "playwright-core"
import { reconcilePublication, type PublicationTarget } from "./publication.js"

const listUrl = "https://team2.algobash.com/assessments"
const timeout = 4000

export function detailId(url: string) {
  return /^https:\/\/team2\.algobash\.com\/assessments\?assessmentId=([\w-]+)$/.exec(url)?.[1]
}

async function summary(scope: Locator) {
  const status = await scope.locator('[aria-label="Status"]:visible').innerText({ timeout })
  const duration = await scope.locator(':is([aria-label="Duration"],[aria-label="Durasi"]):visible').innerText({ timeout })
  const minutes = /^(\d+)\s*(?:min|minutes?|menit)$/i.exec(duration.trim())
  return { status: status.trim(), minutes: minutes ? Number(minutes[1]) : NaN }
}

async function moduleOrder(main: Locator) {
  const list = main.getByRole("list", { name: /^(Modules|Modul)$/ })
  const rows = list.locator(":scope > li:visible")
  await rows.first().waitFor({ timeout })
  const keys = []
  for (const row of await rows.all()) {
    const link = row.getByRole("link")
    const url = new URL(await link.evaluate(node => (node as HTMLAnchorElement).href, undefined, { timeout }))
    const source = url.searchParams.getAll("group").join()
    const id = url.searchParams.getAll("show").join()
    if (url.origin !== new URL(listUrl).origin || url.pathname !== "/modules" ||
      (source !== "algobash" && source !== "company") || !/^[\w-]+$/.test(id)) throw Error("Unknown module")
    keys.push(moduleKey({ source, id }))
  }
  return keys
}

export async function availableTitle(page: Page, title: string, verify: () => Promise<void>) {
  const main = page.getByRole("main")
  const rows = main.getByRole("article")
  const empty = main.getByText(/^(No assessments|Belum ada asesmen|Tidak ada asesmen)[.!]?$/i)
  const seen = new Set<string>()
  let url = listUrl
  for (let number = 1; ; number++) {
    const response = await page.goto(url, { timeout, waitUntil: "domcontentloaded" })
    if (!response?.ok()) throw Error("Assessment list unavailable")
    await rows.or(empty).first().waitFor({ timeout })
    const guard = async () => {
      await verify()
      if (page.url() !== url || await page.locator(
        '[aria-busy=true]:visible,[data-demo]:visible,[data-tutorial]:visible,[data-onboarding]:visible').count())
        throw Error("Incomplete assessment list")
    }
    await guard()
    const records = await rows.all()
    if (!records.length && !await empty.isVisible()) throw Error("Unknown assessment list")
    const before = seen.size
    for (const row of records) {
      const link = row.locator('a[href*="assessmentId="]:visible')
      const id = detailId(await link.evaluate(node => (node as HTMLAnchorElement).href, undefined, { timeout }))
      const name = moduleNameKey(await link.innerText({ timeout }))
      if (!id || !name) throw Error("Unknown assessment")
      if (name === moduleNameKey(title)) return false
      seen.add(id)
    }
    await guard()
    if (records.length && seen.size === before) throw Error("Repeated assessment page")
    const name = new RegExp(`^(${number + 1}|Next( page)?|(Halaman )?Berikutnya|Load more|Selanjutnya)$`, "i")
    const next = { name, disabled: false }
    const links = page.getByRole("link", next).or(page.locator('a[rel=next]:visible:not([aria-disabled=true])'))
    const destinations = await links.evaluateAll(nodes => nodes.map(node => (node as HTMLAnchorElement).href))
    if (!destinations.length) {
      if (await page.getByRole("button", next).count()) throw Error("Unknown assessment pagination")
      return true
    }
    // Follow only consecutive, read-only list URLs, never arbitrary dashboard links.
    url = destinations[0]
    if (destinations.some(value => value !== url) ||
        ![listUrl + "?page=" + (number + 1), listUrl + "?pageIndex=" + (number + 1)].includes(url))
      throw Error("Unknown assessment pagination")
  }
}

export async function readPublication(page: Page, target: PublicationTarget, verify: () => Promise<void>) {
  // Only issue fresh GETs to known read routes. Reloading a submitted form could repeat a POST.
  const detailUrl = listUrl + "?assessmentId=" + target.id
  if (detailId(detailUrl) !== target.id) return "unconfirmed"
  async function guard(url: string) {
    await verify()
    if (page.url() !== url || await page.locator("[data-tutorial]:visible,[data-demo]:visible,[data-onboarding]:visible,[aria-busy=true]:visible").count())
      throw Error("Unverified assessment page")
  }
  async function visit(url: string) {
    const response = await page.goto(url, { timeout, waitUntil: "domcontentloaded" })
    if (!response?.ok()) throw Error("Assessment unavailable")
    await guard(url)
  }

  await visit(listUrl)
  const main = page.getByRole("main")
  const rows = main.getByRole("article")
  await rows.first().waitFor({ timeout })
  const list = []
  for (const row of await rows.all()) {
    const link = row.locator('a[href*="assessmentId="]:visible')
    const id = detailId(await link.evaluate(node => (node as HTMLAnchorElement).href, undefined, { timeout }))
    if (!id) throw Error("Unknown assessment")
    const title = (await link.innerText({ timeout })).trim()
    if (id === target.id || title === target.title) list.push({ id, title, ...await summary(row) })
  }
  await guard(listUrl)
  await visit(detailUrl)
  const title = await main.getByRole("heading", { level: 1 }).innerText({ timeout })
  const detail = { id: detailId(page.url())!, title: title.trim(), ...await summary(main), modules: await moduleOrder(main) }
  await guard(detailUrl)
  return reconcilePublication(target, list, detail)
}

// Without a draft ID, only trust a destination requested during the form's
// own click or submit dispatch. A later navigation can be unrelated to Save.
export async function observeDecision(page: Page, formUrl: string, picker: boolean) {
  let decision: { time: number, save: boolean, redirect?: string } | undefined
  await page.exposeBinding("algobatchDecision", ({ frame }, save: boolean, destination?: string) => {
    if (frame !== page.mainFrame() || frame.url() !== formUrl) return
    decision = { time: Date.now(), save, redirect: destination && detailId(destination) }
  })
  await page.evaluate(picker => {
    const title = document.querySelector('input:is([aria-label="Judul Ujian"],[aria-label="Assessment title"],[aria-label="Judul asesmen"])')
    const scope = picker ? title?.parentElement?.parentElement?.parentElement : title?.closest("form")
    const observer = window as unknown as { algobatchDecision: (save: boolean, destination?: string) => void }
    let action: { event: Event, button: Element, save: boolean } | undefined
    scope?.addEventListener("click", event => {
      if (!event.isTrusted || !(event.target instanceof Element)) return
      const button = event.target.closest("button")
      const label = button?.innerText.trim() ?? ""
      if (!button || !/^(Save|Simpan|Cancel(?: assessment)?|Batal)$/i.test(label)) return
      const save = /^(Save|Simpan)$/i.test(label)
      action = { event, button, save }
      observer.algobatchDecision(save)
    }, { capture: true, passive: true })
    scope?.addEventListener("submit", event => {
      if (event.isTrusted && event instanceof SubmitEvent && action?.save && event.submitter === action.button)
        action.event = event
    }, { capture: true, passive: true })
    window.navigation.addEventListener("navigate", event => {
      if (action && action.event.eventPhase !== Event.NONE && event.isTrusted)
        observer.algobatchDecision(action.save, event.destination.url)
      action = undefined
    }, { passive: true })
  }, picker)
  return () => ({ redirect: decision?.redirect, save: decision?.save, waiting: decision && Date.now() - decision.time >= 2000 })
}
