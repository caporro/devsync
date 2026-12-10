import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { parseFrontmatter } from "./markdown-definitions.js"

const root = await fs.mkdtemp(path.join(os.tmpdir(), "devsync-resources-"))
Object.assign(process.env, {
  NODE_ENV: "test",
  DEVSYNC_DATA_ROOT: root,
  DEVSYNC_DATA_DIR: "",
  DEVSYNC_VAULT_NAME: "vault",
  DEVSYNC_WEB_DIST: path.join(root, "web"),
  DEVSYNC_API_TOKEN: "resource-test-token",
  AUTH_MODE: "none",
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

test("renaming a metadata-only resource keeps the heading separate from the closing delimiter", async () => {
  const project = await storage.createProject({ name: "metadata-only" })
  const file = await storage.addLinkArtifact(project.id, { title: "Metadata", url: "https://example.test/metadata" })
  const original = await storage.readDocument({ projectId: project.id, path: file.path })
  const location = path.join(storage.dataDir, project.id, file.path)
  await fs.writeFile(location, `---\nid: "${original.id}"\nsourceUrl: "https://example.test/metadata"\n---`)
  await storage.renameArtifact(project.id, file.path, { title: "Restored" })
  const { data, body } = parseFrontmatter((await storage.readDocument({ ref: original.id })).content)
  assert.equal(data.sourceUrl, "https://example.test/metadata")
  assert.equal(body, "# Restored")
})

test("renaming an indexed link preserves its identity, frontmatter and Markdown body", async () => {
  const project = await storage.createProject({ name: "resource-rename" })
  const file = await storage.addLinkArtifact(project.id, {
    title: "Original", url: "https://example.test/source", notes: "## Details\n\nKeep this text.", author: "owner",
  })
  const original = await storage.readDocument({ projectId: project.id, path: file.path })
  const location = path.join(storage.dataDir, project.id, file.path)
  const annotated = original.content.replace("---\n", '---\ntitle: >\n  Original\ntags: ["rename"]\ncustom:\n  nested: preserved\n')
  await fs.writeFile(location, annotated)
  let relativePath = file.path
  for (const title of ["Renamed", "Final $&"]) {
    const renamed = await storage.renameArtifact(project.id, relativePath, { title })
    const document = await storage.readDocument({ ref: original.id })
    assert.equal(document.path, renamed.path)
    assert.equal(document.title, title)
    assert.deepEqual(document.tags, ["rename"])
    assert.equal(document.author, original.author)
    assert.deepEqual((await storage.searchFiles({ query: "Details", projectId: project.id, tag: "rename" })).map((match) => match.id), [original.id])
    const { data, body } = parseFrontmatter(document.content)
    assert.equal(data.created, parseFrontmatter(original.content).data.created)
    assert.equal(data.sourceUrl, "https://example.test/source")
    assert.equal(data.type, "link")
    assert.deepEqual(data.custom, { nested: "preserved" })
    assert.equal(body, `# ${title}\n\nSource: https://example.test/source\n\n## Details\n\nKeep this text.`)
    relativePath = renamed.path
  }
})

test("project, activity, task and document reads cannot reserve an absent project slug", async (t) => {
  await fs.mkdir(process.env.DEVSYNC_WEB_DIST)
  const { app } = await import("./index.js")
  t.after(() => app.close())
  const headers = { authorization: "Bearer resource-test-token" }
  const projectId = "absent-project"
  const base = `/api/projects/${projectId}`
  for (const url of [base, `${base}/activity`, `${base}/tasks`, `${base}/tasks/content?path=tasks/missing.md`,
    `${base}/files/raw?path=tasks/README.md`, `/api/documents?projectId=${projectId}&path=tasks/README.md`]) {
    const response = await app.inject({ url, headers })
    assert.equal(response.statusCode, 404, url)
    await assert.rejects(fs.stat(path.join(storage.dataDir, projectId)), { code: "ENOENT" })
  }
  await storage.createProject({ name: projectId })
  const renamed = await storage.updateProject(projectId, { name: "new-project-name" })
  assert.equal(renamed.id, "new-project-name")
  assert.equal((await app.inject({ url: base, headers })).statusCode, 404)
  await assert.rejects(fs.stat(path.join(storage.dataDir, projectId)), { code: "ENOENT" })
  await fs.mkdir(path.join(storage.dataDir, "legacy-folder"))
  const legacy = await app.inject({ url: "/api/projects/legacy-folder", headers })
  assert.equal(legacy.statusCode, 200)
  assert.equal(legacy.json().id, "legacy-folder")
})

test("storage startup rejects invalid activity segment sizes and accepts positive integers", () => {
  const key = "DEVSYNC_ACTIVITY_LOG_ENTRIES_PER_FILE"
  const moduleUrl = new URL("./storage.js", import.meta.url).href
  const args = ["--input-type=module", "--eval", `await import(${JSON.stringify(moduleUrl)})`]
  for (const [size, valid] of [[undefined, true], ["1", true], ["50", true], ["0", false], ["-2", false], ["2.5", false], ["bad", false]]) {
    const env = { ...process.env }
    if (size === undefined) delete env[key]
    else env[key] = size
    const result = spawnSync(process.execPath, args, { cwd: root, env, encoding: "utf8" })
    assert.ifError(result.error)
    assert.equal(result.status, valid ? 0 : 1, `${key}=${size}: ${result.stderr}`)
    if (!valid) assert.ok(result.stderr.includes(key))
  }
})
