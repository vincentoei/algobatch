import pkg from "../package.json" with { type: "json" }
import { generateKeyPairSync } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

// Build a lower-version fixture with a throwaway trust root. Never publish this build.
const folder = resolve("release/previous")
mkdirSync(folder, { recursive: true })
const { publicKey, privateKey } = generateKeyPairSync("ed25519")
const pem = join(folder, "fixture.pem")
writeFileSync(pem, publicKey.export({ type: "spki", format: "pem" }))
const artifact = readdirSync("release").filter(name => /\.(AppImage|exe|dmg)$/.test(name) && name.includes(pkg.version))
if (artifact.length !== 1) throw Error("Expected one native installer in release/")
const { signUpdate } = await import("../src/update.ts")
await signUpdate(join("release", artifact[0]), { version: pkg.version, platform: process.platform, arch: process.arch }, privateKey)
execFileSync(process.execPath, ["node_modules/electron-builder/cli.js", "--dir", "--publish", "never",
  "-c.directories.output=release/previous", "-c.extraMetadata.version=0.1.0"], {
  env: { ...process.env, ALGOBATCH_UPDATE_PUBLIC_KEY: pem }, stdio: "inherit",
})
