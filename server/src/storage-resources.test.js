import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"

const root = await fs.mkdtemp(path.join(os.tmpdir(), "devsync-resources-"))
Object.assign(process.env, {
  NODE_ENV: "test",
  DEVSYNC_DATA_ROOT: root,
  DEVSYNC_DATA_DIR: "",
  DEVSYNC_VAULT_NAME: "vault",
})
const storage = await import("./storage.js")
after(async () => {
  await storage.documentIndex.close()
  await fs.rm(root, { recursive: true, force: true })
})

test("simultaneous same-name resources preserve every file and its log link", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-01T12:30:00Z") })
  const project = await storage.createProject({ name: "resource-collisions" })
  for (const kind of ["text", "link", "drawing"]) {
    const files = await Promise.all([0, 1, 2].map((index) => {
      const input = { title: kind, folder: "nested" }
      if (kind === "link") return storage.addLinkArtifact(project.id, { ...input, url: `https://example.test/item-${index}` })
      if (kind === "drawing") return storage.addExcalidrawArtifact(project.id, {
        ...input, content: JSON.stringify({ elements: [{ id: `item-${index}` }] }),
      })
      return storage.addTextArtifact(project.id, { ...input, content: `item-${index}` })
    }))
    assert.equal(new Set(files.map((file) => file.path)).size, files.length)
    const entries = (await storage.getActivityLog(project.id)).entries
    for (const [index, file] of files.entries()) {
      const content = await fs.readFile(path.join(storage.dataDir, project.id, file.path), "utf8")
      assert.ok(content.includes(`item-${index}`))
      assert.equal(entries.filter((entry) => entry.artifactPath === file.path).length, 1)
    }
  }
})
