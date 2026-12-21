import { execFileSync } from "node:child_process"
import { randomInt, randomUUID } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import EmbeddedPostgres from "embedded-postgres"
import { expect, test } from "vitest"

async function startDatabase() {
  const databaseDir = mkdtempSync(join(tmpdir(), "algobatch-"))
  const port = randomInt(20000, 45000)
  let startup = ""
  const db = new EmbeddedPostgres({
    databaseDir, port, persistent: false, password: randomUUID(),
    onLog: message => { startup += message },
    postgresFlags: ["-h", "127.0.0.1"],
  })
  await db.initialise()
  if (process.platform === "win32") {
    // Windows runners are administrators. pg_ctl drops those privileges
    // before launching postgres, unlike the wrapper's direct spawn.
    const require = createRequire(import.meta.resolve("embedded-postgres"))
    const { pg_ctl } = require("@embedded-postgres/windows-x64")
    // The long-lived server must not inherit pipes that Node waits to close.
    const control = (...args: string[]) => execFileSync(pg_ctl, ["-D", databaseDir, "-w", "-t", "10", ...args],
      { stdio: "ignore", timeout: 15000 })
    const log = join(databaseDir, "server.log")
    try {
      control("start", "-l", log, "-o", `-h 127.0.0.1 -p ${port}`)
    } catch (cause) {
      throw new Error("PostgreSQL failed to start. " + readFileSync(log, "utf8").trim(), { cause })
    }
    return { db, stop() {
      control("stop", "-m", "fast")
      rmSync(databaseDir, { recursive: true, maxRetries: 3 })
    } }
  }
  startup = ""
  try {
    await db.start()
  } catch (cause) {
    // The embedded server rejects without an error when postgres exits early.
    throw new Error("PostgreSQL failed to start. " + startup.trim(), { cause })
  }
  return { db, stop: () => db.stop() }
}

test("only one of two anonymous clients can redeem a maintainer's code", async () => {
  const { db, stop } = await startDatabase()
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
    // Simulate an upgrade with a previously activated laptop and a pending code.
    const pending = await issue()
    const upgrade = readFileSync("supabase/migrations/0003_coordinated_devices.sql", "utf8")
    await expect(admin.query(upgrade)).rejects.toThrow("Run coordination is not ready")
    await admin.query("rollback")
    expect((await first.query("select public.device_allowed($1,$2) as ok", ["Example Labs", token])).rows[0].ok)
      .toBe(true)
    await admin.query(readFileSync("supabase/migrations/0002_runs.sql", "utf8"))
    await admin.query(upgrade)
    const ready = async () => (await first.query("select public.coordination_ready() as ready")).rows[0].ready
    expect(await ready()).toBe(true)
    await expect(first.query("select public.device_allowed($1,$2)", ["Example Labs", token]))
      .rejects.toMatchObject({ code: "42883" })
    await expect(second.query("select public.redeem_device($1,$2)", ["Example Labs", pending.code]))
      .rejects.toMatchObject({ code: "42883" })
    expect((await second.query("select public.redeem_coordinated_device($1,$2) as token",
      ["Example Labs", pending.code])).rows[0].token).toBeTruthy()
    const allowed = async (org: string) =>
      (await second.query("select public.coordinated_device_allowed($1,$2) as ok", [org, token])).rows[0].ok
    expect(await allowed("Example Labs")).toBe(true)
    expect(await allowed("Other")).toBe(false)
    await expect(first.query("select * from activation.devices")).rejects.toMatchObject({ code: "42501" })
    await expect(first.query("select activation.issue('Example Labs')")).rejects.toMatchObject({ code: "42501" })
    await expect(second.query("select activation.revoke_device($1)", [device_id])).rejects.toMatchObject({ code: "42501" })
    const buildsReady = async () => (await first.query("select public.build_coordination_ready() as ready")).rows[0].ready
    await expect(buildsReady()).rejects.toMatchObject({ code: "42883" })
    await admin.query(readFileSync("supabase/migrations/0004_builds.sql", "utf8"))
    expect(await buildsReady()).toBe(true)
    await admin.query("revoke execute on function public.coordinated_device_allowed(text,text,text) from anon")
    expect(await buildsReady()).toBe(false)
    await admin.query("grant execute on function public.coordinated_device_allowed(text,text,text) to anon")
    await admin.query("insert into activation.blocked_builds values ('0.1.0'), ('0.2.0')")
    const access = async (build: string) => (await second.query(
      "select public.coordinated_device_allowed($1,$2,$3) as status", ["Example Labs", token, build])).rows[0].status
    expect(await allowed("Example Labs")).toBeNull()
    expect(await access("0.2.0")).toBe("incompatible")
    expect(await access("0.2.1")).toBe(true)
    await admin.query("revoke execute on function public.coordinate(text,text,uuid,text,text,text[]) from anon")
    expect(await ready()).toBe(false)
    await admin.query("select activation.revoke_device($1)", [device_id])
    expect(await allowed("Example Labs")).toBe(false)
    expect((await first.query("select public.redeem_coordinated_device($1,$2) as token",
      ["Example Labs", code])).rows[0].token).toBeNull()
  } finally {
    await Promise.all(clients.map(client => client.end()))
    await stop()
  }
}, 30000)

test("two activated laptops atomically reserve a recruiter and all intended creations", async () => {
  const { db, stop } = await startDatabase()
  const clients = Array.from({ length: 3 }, () => db.getPgClient("postgres", "127.0.0.1"))
  const [admin, first, second] = clients
  try {
    await Promise.all(clients.map(client => client.connect()))
    await admin.query("create role anon; create role authenticated")
    for (const file of ["0001_devices", "0002_runs", "0003_coordinated_devices"]) {
      await admin.query(readFileSync("supabase/migrations/" + file + ".sql", "utf8"))
    }
    async function activate(client: typeof first, org = "Example Labs") {
      const { code, device_id } = (await admin.query("select * from activation.issue($1)", [org])).rows[0]
      await client.query("set role anon")
      const token = (await client.query("select public.redeem_coordinated_device($1,$2) as token", [org, code])).rows[0].token
      return { device_id, call: async (run: string, action: string, actor: string | null, targets: string[]) =>
        (await client.query("select public.coordinate($1,$2,$3,$4,$5,$6) as result",
          [org, token, run, action, actor, targets])).rows[0].result }
    }
    const a = await activate(first)
    const b = await activate(second)
    const ada = "a".repeat(64), bob = "b".repeat(64)
    const module = "module:" + ada, assessment = "assessment:" + ada
    const left = randomUUID(), right = randomUUID()
    const race = await Promise.all([a.call(left, "reserve", ada, [module]), b.call(right, "reserve", ada, [assessment])])
    expect([...race].sort()).toEqual(["busy", "ok"])
    const won = race[0] === "ok"
    expect(await (won ? a : b).call(won ? left : right, "finish", ada, [])).toBe("ok")

    // A title and a Module with the same normalized text are independent.
    expect(await Promise.all([
      a.call(left, "reserve", ada, [assessment]), b.call(right, "reserve", bob, [module]),
    ])).toEqual(["ok", "ok"])
    expect(await b.call(right, "finish", bob, [])).toBe("ok")
    expect(await b.call(right, "reserve", bob, [assessment])).toBe("busy")
    expect(await a.call(left, "finish", ada, [])).toBe("ok")

    const collision = await Promise.all([
      a.call(left, "reserve", ada, [module, assessment]), b.call(right, "reserve", bob, [module]),
    ])
    expect([...collision].sort()).toEqual(["busy", "ok"])
    const [winner, loser, run, other, account, rival] = collision[0] === "ok"
      ? [a, b, left, right, ada, bob] as const : [b, a, right, left, bob, ada] as const
    expect(await loser.call(run, "finish", account, [])).toBe("stale")
    expect(await loser.call(other, "reserve", rival, ["assessment:" + bob])).toBe("ok")
    expect(await winner.call(run, "renew", account, [])).toBe("ok")
    expect(await loser.call(other, "finish", rival, [])).toBe("ok")
    expect(await winner.call(run, "complete", account, [module])).toBe("ok")
    expect(await loser.call(other, "reserve", rival, [module])).toBe("ok")
    expect(await loser.call(other, "finish", rival, [module])).toBe("ok")
    expect(await winner.call(run, "finish", account, [])).toBe("ok")
    expect(await winner.call(randomUUID(), "reserve", account, [module])).toBe("stale")
    const resolve = "select activation.resolve_run('Example Labs', $1) as resolved"
    await expect(first.query(resolve, [other])).rejects.toMatchObject({ code: "42501" })
    expect((await admin.query(resolve, [other])).rows[0].resolved).toBe(true)
    expect(await loser.call(other, "reserve", null, [module])).toBe("ok")
    expect(await loser.call(randomUUID(), "reserve", null, [assessment])).toBe("busy")
    expect(await winner.call(run, "reserve", null, [assessment])).toBe("ok")
    expect((await admin.query(resolve, [run])).rows[0].resolved).toBe(false)
    const rows = (await admin.query("select * from activation.reservations")).rows
    expect(rows).toHaveLength(4)
    expect(Object.keys(rows[0])).toEqual(["organization", "resource", "device_id", "run_id", "expires_at"])
    await expect(first.query("select * from activation.reservations")).rejects.toMatchObject({ code: "42501" })
    await admin.query("update activation.reservations set expires_at = now() where run_id = $1", [other])
    expect(await loser.call(other, "renew", null, [])).toBe("stale")
    expect(await loser.call(other, "finish", null, [])).toBe("stale")
    expect(await winner.call(randomUUID(), "reserve", ada, [module])).toBe("stale")
    const tenant = await activate(first, "Other")
    expect(await tenant.call(randomUUID(), "reserve", ada, [module])).toBe("ok")
    await admin.query("select activation.revoke_device($1)", [winner.device_id])
    expect(await winner.call(randomUUID(), "reserve", bob, ["module:" + bob])).toBe("revoked")
    expect(await winner.call(run, "renew", null, [])).toBe("revoked")
    expect(await winner.call(run, "finish", null, [])).toBe("revoked")
    expect(await loser.call(randomUUID(), "reserve", ada, [assessment])).toBe("busy")
  } finally {
    await Promise.all(clients.map(client => client.end()))
    await stop()
  }
}, 30000)
