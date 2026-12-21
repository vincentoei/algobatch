import { generateKeyPairSync } from "node:crypto"
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { stageUpdate, signUpdate } from "../src/update"

const { publicKey, privateKey } = generateKeyPairSync("ed25519")
const release = { version: "1.10.0", platform: process.platform, arch: process.arch }

test("a signed newer native installer survives delivery byte for byte", async () => {
  const folder = await mkdtemp(join(tmpdir(), "release-"))
  const installer = join(folder, "setup")
  await writeFile(installer, "synthetic installer")
  const file = await signUpdate(installer, release, privateKey)
  const path = await stageUpdate(file, folder, "1.9.0", publicKey)
  expect(await readFile(path, "utf8")).toBe("synthetic installer")
})

test.each(["modified", "foreign key", "platform", "arch", "older", "same", "malformed"])(
  "rejects %s updates without leaving an installer", async problem => {
    const folder = await mkdtemp(join(tmpdir(), "release-"))
    const installer = join(folder, "setup")
    await writeFile(installer, "synthetic installer")
    const metadata = { ...release }
    if (problem === "platform" || problem === "arch") Object.assign(metadata, { [problem]: "other" })
    if (problem === "older") metadata.version = "1.8.99"
    if (problem === "same") metadata.version = "1.9.0"
    if (problem === "malformed") metadata.version = "2.0.0/../other"
    const file = await signUpdate(installer, metadata, privateKey)
    if (problem === "modified") await writeFile(file, "extra", { flag: "a" })
    const key = problem === "foreign key" ? generateKeyPairSync("ed25519").publicKey : publicKey
    await expect(stageUpdate(file, folder, "1.9.0", key)).rejects.toThrow()
    expect(await readdir(folder)).toEqual(["setup", "setup.algobatch"])
  })
