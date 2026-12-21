import { createPrivateKey } from "node:crypto"
import { readFileSync } from "node:fs"
import { signUpdate } from "../src/update.ts"
import pkg from "../package.json" with { type: "json" }

const [installer, privateKey] = process.argv.slice(2)
const extension = { win32: ".exe", darwin: ".dmg", linux: ".AppImage" }[process.platform]
if (!extension || !installer?.endsWith(extension) || !privateKey) throw Error("Expected native installer and Ed25519 key path")
const key = createPrivateKey(readFileSync(privateKey))
console.log(await signUpdate(installer, { version: pkg.version, platform: process.platform, arch: process.arch }, key))
