const { chromium } = require("playwright-core")
const { cpSync, existsSync, writeFileSync } = require("node:fs")
const { basename, dirname, join, relative } = require("node:path")
const { execFileSync } = require("node:child_process")

// Copy the matching native browser outside app.asar, including macOS framework symlinks.
module.exports = ({ appOutDir, packager, electronPlatformName }) => {
  if (electronPlatformName !== process.platform) throw new Error("Build on the target operating system")
  const executable = chromium.executablePath()
  if (!existsSync(executable)) {
    execFileSync(process.execPath, [
      join(dirname(require.resolve("playwright-core")), "cli.js"), "install", "--no-shell", "chromium",
    ], { stdio: "inherit" })
  }
  let folder = dirname(executable)
  while (!/^chromium-\d+$/.test(basename(folder))) {
    if (dirname(folder) === folder) throw new Error("Unknown Playwright browser layout")
    folder = dirname(folder)
  }
  const resources = process.platform === "darwin"
    ? join(appOutDir, packager.appInfo.productFilename + ".app", "Contents", "Resources")
    : join(appOutDir, "resources")
  if (process.env.ALGOBATCH_UPDATE_PUBLIC_KEY) {
    const key = require("node:crypto").createPublicKey(require("node:fs").readFileSync(process.env.ALGOBATCH_UPDATE_PUBLIC_KEY))
    if (key.asymmetricKeyType !== "ed25519") throw Error("Expected an Ed25519 update key")
    writeFileSync(join(resources, "update.pem"), key.export({ format: "pem", type: "spki" }))
  }
  cpSync(folder, join(resources, "chromium"), { recursive: true, verbatimSymlinks: true })
  writeFileSync(join(resources, "chromium-path"), relative(folder, executable))
}
