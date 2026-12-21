const { createPrivateKey, createPublicKey, generateKeyPairSync } = require("node:crypto")
const { readFileSync, writeFileSync } = require("node:fs")
const { Arch } = require("electron-builder")

// Sign only the artifact emitted by this build, with its actual version and architecture.
module.exports = async ({ file, arch, packager }) => {
  const { ALGOBATCH_UPDATE_PRIVATE_KEY: secret, ALGOBATCH_UPDATE_PUBLIC_KEY: pinned,
    ALGOBATCH_FIXTURE_PUBLIC_KEY: fixture } = process.env
  if (!secret && !fixture) return
  const { signUpdate, installerExtension } = await import("../src/update.ts")
  if (!file.endsWith(installerExtension())) return
  if (Arch[arch] !== process.arch) throw Error("Build on the target architecture")
  let key
  if (fixture) {
    if (secret || pinned) throw Error("Fixture signing requires an isolated build")
    const { privateKey, publicKey } = generateKeyPairSync("ed25519")
    writeFileSync(fixture, publicKey.export({ type: "spki", format: "pem" }), { flag: "wx" })
    key = privateKey
  } else {
    key = createPrivateKey(readFileSync(secret))
    if (!pinned || !createPublicKey(key).equals(createPublicKey(readFileSync(pinned)))) {
      throw Error("Signing key does not match the pinned update key")
    }
  }
  await signUpdate(file, { version: packager.appInfo.version, platform: process.platform, arch: Arch[arch] }, key)
}
