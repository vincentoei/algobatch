import { createHash, randomUUID } from "node:crypto"
import type { Device } from "./device.js"
import { moduleNameKey } from "./workbook-validation.js"

export type CoordinationFailure = "conflict" | "stale" | "disconnected"
export type Action = "reserve" | "renew" | "finish" | "complete"

type CreationType = "module" | "assessment"

export class RunLease {
  private readonly run = randomUUID()
  private readonly actor: string | null
  private uncertain = new Set<string>()
  private active = false
  failure?: CoordinationFailure

  constructor(private device: Device, private organization: string, account?: string) {
    this.actor = account?.trim() ? this.digest(account) : null
  }

  private digest(value: string) {
    return createHash("sha256").update(JSON.stringify([this.organization, moduleNameKey(value)])).digest("hex")
  }

  private target(type: CreationType, name: string) {
    return type + ":" + this.digest(name)
  }

  private async send(action: Action, targets: string[]) {
    if (this.failure) throw Error()
    const result = await this.device.coordinate(this.organization, {
      run: this.run, actor: this.actor, action, targets,
    }).catch(() => undefined)
    if (result === "ok") return
    this.failure = result === "busy" ? "conflict" : result === "stale" ? "stale" : "disconnected"
    throw Error()
  }

  async reserve(names: string[], title?: string) {
    const targets = names.map(name => this.target("module", name))
    if (title) targets.push(this.target("assessment", title))
    await this.send("reserve", targets)
    this.active = true
  }

  renew = () => this.send("renew", [])

  // Only the read-only publication check may recover from a lost connection.
  // A failed write guard remains latched for the rest of automation.
  async maintainReview() {
    if (this.failure === "disconnected") this.failure = undefined
    await this.renew().catch(() => {})
  }

  intent(type: CreationType, name: string) {
    this.uncertain.add(this.target(type, name))
  }

  notDispatched(name: string) {
    this.uncertain.delete(this.target("module", name))
  }

  async verified(name: string) {
    const key = this.target("module", name)
    await this.send("complete", [key])
    this.uncertain.delete(key)
  }

  async finish(confirmed = false) {
    if (this.active && !this.failure) {
      await this.send("finish", confirmed ? [] : [...this.uncertain]).catch(() => {})
      if (!this.failure) this.active = false
    }
  }
}
