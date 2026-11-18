import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"

const root = await fs.mkdtemp(path.join(os.tmpdir(), "devsync-automation-triggers-"))
Object.assign(process.env, {
  NODE_ENV: "test", AUTH_MODE: "none", DEVSYNC_API_TOKEN: "",
  DEVSYNC_DATA_ROOT: root, DEVSYNC_DATA_DIR: "", DEVSYNC_VAULT_NAME: "vault",
  DEVSYNC_WEB_DIST: path.join(root, "web")
})
await fs.mkdir(process.env.DEVSYNC_WEB_DIST)
const { app } = await import("./index.js")
const { createProject, vaultDir } = await import("./storage.js")
after(async () => {
  await app.close()
  await fs.rm(root, { recursive: true, force: true })
})

test("REST keeps committed writes and reports failures discovering event automations", { timeout: 10000 }, async (t) => {
  const project = await createProject({ name: "event-discovery" })
  const cause = new Error("fixture discovery failure")
  const readdir = fs.readdir
  t.mock.method(fs, "readdir", async (dir, options) => {
    if (dir === path.join(vaultDir, "automations")) throw cause
    return readdir(dir, options)
  })
  const reports = []
  t.mock.method(app.log, "error", (data) => reports.shift()?.(data))
  for (const [url, payload, type] of [
    ["logs", { content: "An activity" }, "project_log.added"],
    ["resources/text", { title: "Note", content: "A note" }, "artifact.added"]
  ]) {
    const reported = new Promise((resolve) => reports.push(resolve))
    const response = await app.inject({ method: "POST", url: `/api/projects/${project.id}/${url}`, payload })
    assert.equal(response.statusCode, 201, response.body)
    assert.deepEqual(await reported, { err: cause, projectId: project.id, eventType: type })
  }

  const read = await app.inject({ method: "GET", url: `/api/projects/${project.id}` })
  assert.equal(read.statusCode, 200)
  assert.equal(read.json().files.resources.length, 1)
  assert.ok(read.json().activity.entries.some((entry) => entry.content === "An activity"))
})
