import { isDeepStrictEqual } from "node:util"
import { moduleKey } from "./module-key.js"
import type { Page } from "playwright-core"

export type ExistingModule = {
  source: "company" | "algobash"
  id: string
  name: string
  metadata: string
  creationStage?: "verified" | "unverified"
  type?: string
  content?: { type: string, questions: Record<string, string>[] }
}

function moduleId(href: string, origin: string) {
  const url = new URL(href)
  const ids = [...url.searchParams.getAll("show"), ...url.searchParams.getAll("moduleId")]
  if (url.origin !== origin || !/^\/modules(?:\/(?:view|edit)(?:\/[\w-]+)?)?\/?$/.test(url.pathname)
    || ids.length !== 1 || !/^[\w-]+$/.test(ids[0])) throw Error("Unknown module link")
  return ids[0]
}

const groups = {
  company: /^(Company|Perusahaan)$/i,
  algobash: /^Algobash$/i,
}
const timeout = 8000

export async function readPage(page: Page, verify: () => Promise<void>, target: URL, source: ExistingModule["source"]) {
  // Use the dashboard's own shareable filter URLs. A fresh document prevents
  // the preceding query's cards or empty message surviving a debounced search.
  await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 15000 })
  const titles = page.locator('a[href*="show="]:visible p[title]:visible')
  const empty = page.getByText(/^(Maaf, kami tidak dapat menemukan modul Anda|Tidak ada modul|No modules found|Sorry, we could not find your module)[.!]?$/i)
  // The dashboard can render its empty message while results are still loading.
  const ready = page.locator(':visible:not([aria-busy="true"], [aria-busy="true"] *)')
  await titles.or(empty).and(ready).first().waitFor({ timeout })
  await verify()
  const current = new URL(page.url())
  const query = target.searchParams.get("search")!
  const buttons = page.locator("button:visible")
  if (current.origin !== target.origin || current.pathname !== "/modules" ||
    current.searchParams.get("group") !== source || (current.searchParams.get("search") ?? "") !== query ||
    current.searchParams.get("pageIndex") !== target.searchParams.get("pageIndex") ||
    await page.locator("[data-onboarding]:visible,[data-tutorial]:visible").count() ||
    !await buttons.filter({ hasText: groups[source] }).isVisible() ||
    !await buttons.filter({ hasText: /^(Semua Level|All Levels)$/i }).isVisible() ||
    await page.getByPlaceholder(/^(Cari|Search)$/i).inputValue({ timeout }) !== query) throw Error("Unexpected library filters")

  for (const label of [/^(Semua Jenis|All Types?)$/i, /^(Filter Kategori|All Category|Filter Category)$/i,
    /^(Filter Pekerjaan|All Job|Filter Job)$/i]) {
    if (await page.getByPlaceholder(label).inputValue({ timeout })) throw Error("Unexpected filter")
  }
  const cards = await titles.evaluateAll(nodes => nodes.flatMap(title => {
    if (title.closest('[data-demo],[aria-hidden=true]')) return []
    const link = title.closest("a")!
    const header = link.parentElement!
    const card = header.parentElement!
    const name = (title as HTMLElement).innerText.trim()
    const type = header.querySelector("div[title]")?.getAttribute("title")?.trim()
    const urls = Array.from(card.querySelectorAll<HTMLAnchorElement>('a[href*="show="],a[href*="moduleId="]'))
      .filter(node => node.checkVisibility({ visibilityProperty: true, opacityProperty: true })).map(node => node.href)
    // A partial or redacted preview cannot establish content equality.
    const tables = card.querySelectorAll<HTMLTableElement>('table[aria-label="Questions"],table[aria-label="Soal"]')
    const table = tables[0]
    const summary = card.innerText.replace(table?.innerText ?? "", "")
    const count = summary.match(/\b(\d+) (?:questions?|soal)\b/i)
    let content: ExistingModule["content"]
    if (type && tables.length === 1 && table.tHead?.rows.length === 1 && table.tBodies.length === 1 &&
      Number(count?.[1]) === table.tBodies[0].rows.length && Array.from(table.querySelectorAll("th,td")).every(cell =>
        cell.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        !cell.closest('[aria-hidden=true],[data-demo],[aria-busy=true]') && !cell.childElementCount)) {
      const keys = Array.from(table.tHead.rows[0].cells, cell => cell.textContent.trim())
      const rows = Array.from(table.tBodies[0].rows)
      if (new Set(keys).size === keys.length && rows.every(row => row.cells.length === keys.length)) {
        content = { type, questions: rows.map(row =>
          Object.fromEntries(Array.from(row.cells, (cell, i) => [keys[i], cell.textContent]))) }
      }
    }
    const lines = summary.split("\n").map(text => text.trim())
      .filter(text => text && text !== name && !/^(Detail|Preview|Edit|Ubah)$/i.test(text))
    return [{ name, urls, type, content, metadata: [type, ...lines].filter(Boolean).join(" · ") }]
  }))
  const isEmpty = await empty.isVisible()
  if (isEmpty === Boolean(await titles.count())) throw Error("Ambiguous results")
  return cards.map(({ name, urls, type, content, metadata }) => {
    const ids = new Set(urls.map(url => moduleId(url, target.origin)))
    if (!name || ids.size !== 1) throw Error("Ambiguous module")
    const [id] = ids
    return { source, id, name, type, metadata, content }
  })
}

export async function searchLibrary(page: Page, verify: () => Promise<void>, query: string,
  sources: ExistingModule["source"][] = ["company", "algobash"], selected?: ExistingModule) {
  const target = new URL("/modules", page.url())
  const found = new Map<string, ExistingModule>()
  for (const source of sources) {
    for (let number = 1; ; number++) {
      target.search = new URLSearchParams({ pageIndex: String(number), search: query, group: source }).toString()
      const cards = await readPage(page, verify, target, source)
      // Adjacent pages can share a card. Require consistent evidence and
      // forward progress, so a stuck filter cannot masquerade as completion.
      const before = found.size
      const pageKeys = new Set<string>()
      for (const card of cards) {
        const key = moduleKey(card)
        const previous = found.get(key)
        if (pageKeys.has(key) || (previous && !isDeepStrictEqual(previous, card))) throw Error("Ambiguous module")
        pageKeys.add(key)
        found.set(key, card)
      }
      if (selected && found.has(moduleKey(selected))) {
        const item = found.get(moduleKey(selected))!
        return item.name === selected.name ? [item] : []
      }
      if (cards.length && found.size === before) throw Error("Repeated page")
      const pagination = page.getByRole("navigation", { name: /pagination|halaman/i })
      const controls = await pagination.count() ? pagination : page
      const next = new RegExp(`^(?:${number + 1}|Next(?: page)?|(?:Halaman )?Berikutnya)$`, "i")
      const options = { name: next, disabled: false }
      const advance = controls.getByRole("button", options).or(controls.getByRole("link", options))
      if (!await advance.count()) break
    }
  }
  await verify()
  return selected ? [] : [...found.values()]
}

// Match the entire ID even when two same-name cards share a prefix.
export function moduleAnchor(page: Page, item: ExistingModule) {
  if (!/^[\w-]+$/.test(item.id)) throw Error("Invalid identity")
  return page.locator(`a:is([href$="show=${item.id}"],[href*="show=${item.id}&"]):visible`).filter({
    has: page.locator("p[title]:visible").and(page.getByText(item.name, { exact: true })),
  })
}

// Compact cards omit the question count. The read-only detail dialog loads
// that cell asynchronously, after both the heading and the duration appear.
export async function readSelection(page: Page, item: ExistingModule) {
  const link = moduleAnchor(page, item)
  const href = new URL(await link.evaluate(node => (node as HTMLAnchorElement).href, undefined, { timeout }))
  const current = new URL(page.url())
  if (href.pathname !== "/modules" || moduleId(href.href, current.origin) !== item.id ||
    href.searchParams.getAll("group").join() !== item.source || href.searchParams.has("ca")) throw Error("Wrong detail")
  await link.click({ timeout })
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: item.name, exact: true }) })
  const value = (key: RegExp) => dialog.getByRole("row").filter({ has: page.getByText(key) }).locator("td:visible").last()
  const count = value(/^#\s*(Soal|Questions?)$/i).filter({ hasText: /^\s*[1-9]\d*\s+(Soal|Questions?)\s*$/i })
  const questions = await count.innerText({ timeout })
  const duration = await value(/^(Durasi|Duration)$/i).innerText({ timeout })
  const preview = dialog.locator('a[href*="/modules/view/"][href*="moduleId="]:visible')
  const id = moduleId(await preview.evaluate(node => (node as HTMLAnchorElement).href, undefined, { timeout }), current.origin)
  const detail = new URL(page.url())
  if (id !== item.id || detail.origin !== current.origin || detail.pathname !== "/modules" || detail.searchParams.getAll("show").join() !== id ||
    detail.searchParams.get("group") !== item.source || !item.metadata.split(" · ").includes(duration.trim()) ||
    await page.locator("[data-onboarding]:visible,[data-tutorial]:visible,[data-demo]:visible").count()) throw Error("Unverified detail")
  return { ...item, metadata: item.metadata + " · " + questions.trim() }
}
