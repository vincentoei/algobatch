import { createHash, sign, verify, type KeyObject } from "node:crypto"
import { createReadStream, createWriteStream } from "node:fs"
import { chmod, mkdtemp, open, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pipeline } from "node:stream/promises"

type Release = { version: string, platform: string, arch: string }
const headerSize = 256
const signatureSize = 64

// Ed25519 signs a domain-separated digest of the fixed header and native installer.
function digest() {
  return createHash("sha256").update("Algobatch update v1\0")
}

export async function signUpdate(installer: string, release: Release, key: KeyObject) {
  const file = installer + ".algobatch"
  const header = Buffer.alloc(headerSize, " ")
  const metadata = JSON.stringify(release)
  if (key.asymmetricKeyType !== "ed25519" || Buffer.byteLength(metadata) > headerSize) throw Error()
  header.write(metadata)
  const hash = digest().update(header)
  await writeFile(file, Buffer.concat([Buffer.alloc(signatureSize), header]), { flag: "wx" })
  const input = createReadStream(installer)
  input.on("data", chunk => hash.update(chunk))
  await pipeline(input, createWriteStream(file, { flags: "a" }))
  const output = await open(file, "r+")
  try { await output.write(sign(null, hash.digest(), key)) }
  finally { await output.close() }
  return file
}

function versionParts(version: string) {
  if (typeof version !== "string" || !/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(version)) throw Error()
  return version.split(".").map(Number)
}

export function installerExtension() {
  switch (process.platform) {
    case "win32": return ".exe"
    case "darwin": return ".dmg"
    case "linux": return ".AppImage"
    default: throw Error("Unsupported platform")
  }
}

export async function stageUpdate(file: string, destination: string, current: string, key: KeyObject) {
  const prefix = Buffer.alloc(signatureSize + headerSize)
  const input = await open(file)
  try {
    if ((await input.read(prefix)).bytesRead !== prefix.length) throw Error()
  } finally { await input.close() }
  const header = prefix.subarray(signatureSize)
  const release: Release = JSON.parse(header.toString())
  const installed = versionParts(current)
  const next = versionParts(release.version)
  const difference = next.findIndex((part, i) => part !== installed[i])
  if (difference < 0 || next[difference] < installed[difference] || key.asymmetricKeyType !== "ed25519" ||
      release.platform !== process.platform || release.arch !== process.arch) throw Error()
  const folder = await mkdtemp(join(destination, "Algobatch-"))
  const partial = join(folder, "download.partial")
  try {
    const hash = digest().update(header)
    const stream = createReadStream(file, { start: prefix.length })
    stream.on("data", chunk => hash.update(chunk))
    await pipeline(stream, createWriteStream(partial, { flags: "wx", mode: 0o600 }))
    if (!stream.bytesRead || !verify(null, hash.digest(), key, prefix.subarray(0, signatureSize))) throw Error()
    const installer = join(folder, `Algobatch-${release.version}${installerExtension()}`)
    await chmod(partial, 0o700)
    await rename(partial, installer)
    return installer
  } catch (error) {
    await rm(folder, { recursive: true, force: true })
    throw error
  }
}
