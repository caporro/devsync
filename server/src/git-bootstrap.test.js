import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"

const exec = promisify(execFile)

async function bootstrap(t, setup) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "devsync-git-bootstrap-"))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const vault = path.join(root, "vault")
  const origin = path.join(root, "origin.git")
  await setup({ vault, origin })
  const { stdout } = await exec(process.execPath, ["--input-type=module", "-e",
    'import { ensureVaultGit } from "./server/src/git.js"; console.log(JSON.stringify(await ensureVaultGit()))',
  ], { env: {
    ...process.env, DEVSYNC_DATA_ROOT: root, DEVSYNC_DATA_DIR: "", DEVSYNC_VAULT_NAME: "vault",
    DEVSYNC_VAULT_REPO_URL: origin, DEVSYNC_GIT_TOKEN: "", GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: os.devNull,
  } })
  return JSON.parse(stdout)
}

test("Git bootstrap reports the actual outcome when cloning into an empty vault", async (t) => {
  const success = await bootstrap(t, ({ origin }) => exec("git", ["init", "--bare", origin]))
  assert.equal(success.ok, true)
  assert.equal(success.steps.at(-1).ok, true)

  const failure = await bootstrap(t, () => {})
  assert.equal(failure.ok, false)
  assert.equal(failure.steps.at(-1).ok, false)
})

test("Git bootstrap stops when the configured origin cannot be selected", async (t) => {
  const result = await bootstrap(t, async ({ vault, origin }) => {
    await exec("git", ["init", vault])
    await exec("git", ["-C", vault, "remote", "add", "origin", `${origin}-previous`])
    await fs.writeFile(path.join(vault, ".git", "config.lock"), "")
  })
  assert.equal(result.ok, false)
  assert.equal(result.steps.length, 1)
  assert.match(result.steps[0].command, /^git remote set-url /)
  assert.equal(result.steps[0].ok, false)
})
