import type { Page } from "playwright-core"

// Only GET a previously captured editor. Never retry an allocation or a click.
export async function reopen(page: Page, url: string) {
  for (let retries = 0; ; retries++) {
    const response = await page.goto(url, { waitUntil: "domcontentloaded" })
    if (!response || response.url() !== url || page.url() !== url) throw Error()
    if (response.ok()) return
    if (retries >= 2 || ![502, 503, 504].includes(response.status()) || response.headers()["retry-after"]) throw Error()
    await new Promise(resolve => setTimeout(resolve, 500 * (retries + 1)))
    if (page.url() !== url || await page.locator("form:visible,input:visible,[role=alert]:visible").count()) throw Error()
  }
}
