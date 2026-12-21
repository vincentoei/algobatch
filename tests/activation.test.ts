import { randomInt, randomUUID } from "node:crypto"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import EmbeddedPostgres from "embedded-postgres"
import { expect, test } from "vitest"

test("only one of two anonymous clients can redeem a maintainer's code", async () => {
  let startup = ""
  const db = new EmbeddedPostgres({
    databaseDir: mkdtempSync(join(tmpdir(), "algobatch-")), persistent: false,
    port: randomInt(20000, 45000), password: randomUUID(),
    onLog: message => { startup += message },
    postgresFlags: ["-h", "127.0.0.1"],
  })
  await db.initialise()
  startup = ""
  try {
    await db.start()
  } catch (cause) {
    // The embedded server rejects without an error when postgres exits early.
    throw new Error("PostgreSQL failed to start. " + startup.trim(), { cause })
  }
  const clients = Array.from({ length: 3 }, () => db.getPgClient("postgres", "127.0.0.1"))
  const [admin, first, second] = clients
  try {
    await Promise.all(clients.map(client => client.connect()))
    await admin.query("create role anon; create role authenticated")
    await admin.query(readFileSync("supabase/migrations/0001_devices.sql", "utf8"))
    await first.query("set role anon")
    await second.query("set role anon")
    const issue = async () => (await admin.query("select * from activation.issue('Example Labs')")).rows[0]
    const { code, device_id } = await issue()
    const redeem = async (client: typeof first, org = "Example Labs") =>
      (await client.query("select public.redeem_device($1,$2) as token", [org, code])).rows[0].token
    expect(await redeem(first, "Other")).toBeNull()
    const results = await Promise.all([redeem(first), redeem(second)])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await redeem(second)).toBeNull()
    const token = results.find(Boolean)
    const allowed = async (org: string) =>
      (await second.query("select public.device_allowed($1,$2) as ok", [org, token])).rows[0].ok
    expect(await allowed("Example Labs")).toBe(true)
    expect(await allowed("Other")).toBe(false)
    await expect(first.query("select * from activation.devices")).rejects.toMatchObject({ code: "42501" })
    await expect(first.query("select activation.issue('Example Labs')")).rejects.toMatchObject({ code: "42501" })
    await expect(second.query("select activation.revoke_device($1)", [device_id])).rejects.toMatchObject({ code: "42501" })
    await admin.query("select activation.revoke_device($1)", [device_id])
    expect(await allowed("Example Labs")).toBe(false)
    expect(await redeem(first)).toBeNull()
  } finally {
    await Promise.all(clients.map(client => client.end()))
    await db.stop()
  }
}, 30000)
