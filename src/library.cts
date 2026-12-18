import { moduleKey } from "./module-key.js"
import type { Page } from "playwright-core"

export type ExistingModule = {
  source: "company" | "algobash"
  id: string
  name: string
  metadata: string
}

function moduleId(href: string, origin: string) {
  const url = new URL(href)
  const ids = [...url.searchParams.getAll("show"), ...url.searchParams.getAll("moduleId")]
  if (url.origin !== origin || !/^\/modules(?:\/(?:view|edit))?\/?$/.test(url.pathname)
    || ids.length !== 1 || !/^[\w-]+$/.test(ids[0])) throw Error("Unknown module link")
  return ids[0]
}

const all = /^(?:All (?:groups|levels|types|categories|jobs)|Semua (?:Grup|Level|Tipe|Jenis|Kategori|Pekerjaan))$/i

export async function searchLibrary(page: Page, verify: () => Promise<void>, query: string) {
  const origin = new URL(page.url()).origin
  await page.goto(origin + "/modules", { waitUntil: "domcontentloaded", timeout: 15000 })
  const main = page.getByRole("main")
  const search = main.getByPlaceholder(/^(Cari|Search)/i)
  const results = main.locator('[aria-label="Modul"], [aria-label="Modules"]')
  const pagination = main.getByRole("navigation", { name: /pagination|halaman/i })
  const filters = main.getByRole("combobox")
  const timeout = 5000

  async function ready() {
    await results.and(page.locator('[aria-busy="false"]')).waitFor({ timeout })
    await verify()
    if (new URL(page.url()).pathname !== "/modules" ||
      await page.locator("[data-onboarding]:visible,[data-tutorial]:visible").count()) throw Error("Unexpected library")
  }

  // A debounced search can leave the previous page marked ready after input.
  // Observe the next completed load before reading any rows, even an empty state.
  async function refresh(action: () => Promise<unknown>) {
    const state = await results.evaluateHandle(list => {
      const state = { loaded: false, observer: new MutationObserver(() => {
        if (list.getAttribute("aria-busy") === "false") state.loaded = true
      }) }
      state.observer.observe(list, { attributes: true, attributeFilter: ["aria-busy"] })
      return state
    }, undefined, { timeout })
    try {
      await action()
      await page.waitForFunction(state => state.loaded, state, { timeout })
      await ready()
    } finally {
      await state.evaluate(state => state.observer.disconnect())
      await state.dispose()
    }
  }

  await search.waitFor({ timeout })
  await ready()
  const count = await filters.count()
  if (!count) throw Error("Missing filters")
  for (const filter of await filters.all()) {
    const reset = filter.getByRole("option", { name: all, includeHidden: true })
    const label = (await reset.textContent({ timeout }))?.trim()
    if (!label) throw Error("Unknown filter")
    if ((await filter.locator(":checked").innerText({ timeout })).trim() !== label) {
      await refresh(() => filter.selectOption({ label }, { timeout }))
    }
  }
  if (await search.inputValue({ timeout }) !== query) await refresh(() => search.fill(query, { timeout }))
  const found = new Map<string, ExistingModule>()
  for (let number = 1; ; number++) {
    const selected = await filters.locator(":checked").allTextContents()
    if (await search.inputValue({ timeout }) !== query || selected.length !== count ||
      !selected.every(value => all.test(value.trim())) ||
      !selected.some(value => /^(All groups|Semua Grup)$/i.test(value.trim()))) throw Error("Filters changed")
    if (await pagination.isVisible() &&
      await pagination.locator('[aria-current="page"]').innerText({ timeout }) !== String(number)) throw Error("Wrong page")
    const { rows, total } = await results.locator('article:visible,tr:visible,[role="listitem"]:visible').evaluateAll(rows => ({
      total: rows.length,
      rows: rows.filter(row => !row.closest('[data-demo],[data-tutorial],[data-onboarding],[aria-hidden=true]'))
        .map(row => {
          const links = Array.from(row.querySelectorAll<HTMLAnchorElement>('a[href*="show="],a[href*="moduleId="]'))
            .filter(link => link.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
          const sources = Array.from(row.querySelectorAll<HTMLElement>("div,span,td,[data-source]"))
            .filter(node => !node.children.length && !node.closest("a,button,[aria-hidden=true]") &&
              node.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
            .map(node => node.innerText.trim()).filter(text => /^(Company|Perusahaan|Algobash)$/i.test(text))
          return { sources, name: links[0]?.innerText.trim(), urls: links.map(link => link.href),
            lines: (row as HTMLElement).innerText.split("\n").map(text => text.trim()).filter(Boolean) }
        }),
    }))
    if (!total && (number !== 1 || !await results.getByText(/^(No modules found|Tidak ada modul)[.!]?$/i).isVisible())) {
      throw Error("Unrecognized results")
    }
    for (const { name, urls, lines, sources } of rows) {
      const ids = new Set(urls.map(url => moduleId(url, origin)))
      if (!name || ids.size !== 1 || sources.length !== 1) throw Error("Ambiguous module")
      const [id] = ids
      const source = /^Algobash$/i.test(sources[0]) ? "algobash" : "company"
      const metadata = lines.filter(line => line !== name && line !== sources[0] && !/^(Edit|View|Lihat|Ubah)$/i.test(line)).join(" · ")
      const key = moduleKey({ source, id })
      if (found.has(key)) throw Error("Repeated page")
      found.set(key, { source, id, name, metadata })
    }
    await verify()
    const control = (name: string | RegExp) => pagination.getByRole("button", { name, exact: true, disabled: false })
      .or(pagination.getByRole("link", { name, exact: true, disabled: false }))
    const numbered = control(String(number + 1))
    const next = await numbered.isVisible() ? numbered : control(/^(Next|Berikutnya)$/i)
    if (!await next.isVisible()) return [...found.values()]
    const href = await next.getAttribute("href", { timeout })
    if (href) {
      const target = new URL(href, page.url())
      if (target.origin !== origin || target.pathname !== "/modules" ||
        /(?:show|moduleId|create|edit)=/i.test(target.search)) throw Error("Unexpected pagination link")
    }
    await refresh(() => next.click({ timeout }))
  }
}
