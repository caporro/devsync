import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { createPasswordHash } from "./auth.js"
import { clearRateLimits } from "./rate-limit.js"
import { parseFrontmatter } from "./markdown-definitions.js"

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "devsync-security-"))
const webDist = path.join(tempRoot, "web-dist")
const vaultName = "security-vault"
const password = "correct horse battery staple"
const passwordHash = await createPasswordHash(password)

process.env.NODE_ENV = "test"
process.env.DEVSYNC_DATA_ROOT = tempRoot
process.env.DEVSYNC_VAULT_NAME = vaultName
process.env.DEVSYNC_WEB_DIST = webDist
process.env.AUTH_MODE = "password"
process.env.AUTH_SESSION_SECRET = "test-session-secret-with-at-least-32-chars"
process.env.AUTH_USERS = `security@example.com|Security User|${passwordHash}`
process.env.DEVSYNC_RATE_LIMIT_WINDOW_MS = "60000"
process.env.DEVSYNC_LOGIN_USER_LIMIT = "2"
process.env.DEVSYNC_LOGIN_IP_LIMIT = "20"
process.env.DEVSYNC_MCP_AUTH_LIMIT = "1"
process.env.DEVSYNC_MCP_TOKEN_CREATE_LIMIT = "1"

await fs.mkdir(webDist, { recursive: true })
await fs.writeFile(path.join(webDist, "index.html"), "<!doctype html><html></html>\n", "utf8")

const { app } = await import("./index.js")
const { hashThreadUserKey, readAgentThreadAttachment } = await import("./agent-store.js")
const {
  appendAgentRunEvent,
  canSubscribeToAgentRunStream,
  createAgentRunStream,
  subscribeToAgentRunStream,
} = await import("./agent-run-streams.js")
const { resolveAgentTools } = await import("./agent-tools.js")
const { summarizeToolPayload } = await import("./ai-logging.js")
const { ensureDataDir, listTasks } = await import("./storage.js")
const {
  diffAutomationWriteSnapshots,
  snapshotAutomationWritePaths,
} = await import("./automation-runtime.js")

after(async () => {
  await app.close()
  await fs.rm(tempRoot, { recursive: true, force: true })
})

function jsonHeaders(extra = {}) {
  return {
    "content-type": "application/json",
    ...extra,
  }
}

function sessionCookie(response) {
  const value = response.headers["set-cookie"]
  const cookie = Array.isArray(value) ? value[0] : value

  assert.ok(cookie, "login response should set a session cookie")
  return String(cookie).split(";")[0]
}

async function login() {
  clearRateLimits()
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: jsonHeaders(),
    payload: JSON.stringify({
      email: "security@example.com",
      password,
    }),
  })

  assert.equal(response.statusCode, 200)
  return sessionCookie(response)
}

async function createProject(cookie, slug) {
  const response = await app.inject({
    method: "POST",
    url: "/api/projects",
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({
      name: slug,
      slug,
    }),
  })

  assert.equal(response.statusCode, 201)
  return response.json().id
}

function projectDir(projectId) {
  return path.join(tempRoot, vaultName, "projects", projectId)
}

async function pathExists(target) {
  try {
    await fs.access(target)
    return true
  } catch (error) {
    if (error.code === "ENOENT") return false
    throw error
  }
}

async function writeProjectFile(projectId, relativePath, content) {
  const target = path.join(projectDir(projectId), relativePath)

  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, content)
}

async function patchJson(url, cookie, body = { content: "# changed\n" }) {
  return app.inject({
    method: "PATCH",
    url,
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify(body),
  })
}

test("password auth protects encoded API reads and writes", async () => {
  for (const prefix of ["/api", "/%61pi", "/a%70i", "/ap%69", "/%61%70%69"]) {
    for (const route of ["/users", "/%75sers", "/projects", "/system-log", "/search", "/documents"]) {
      const response = await app.inject({ method: "GET", url: `${prefix}${route}?limit=1` })
      assert.equal(response.statusCode, 401, `${prefix}${route} must require a session`)
      assert.deepEqual(response.json(), { error: "Unauthorized" })
    }

    const response = await app.inject({
      method: "POST",
      url: `${prefix}/projects`,
      payload: { name: "Unauthorized project", slug: "unauthorized-project" },
    })
    assert.equal(response.statusCode, 401, `${prefix}/projects must reject anonymous writes`)
  }

  assert.equal(await pathExists(projectDir("unauthorized-project")), false)
})

test("encoded API routes preserve login, sessions and public health checks", async () => {
  clearRateLimits()
  const health = await app.inject({ method: "GET", url: "/%61pi/health?probe=1" })
  assert.equal(health.statusCode, 200)
  assert.equal(health.json().ok, true)

  const anonymous = await app.inject({ method: "GET", url: "/%61pi/auth/me" })
  assert.equal(anonymous.statusCode, 401)

  const response = await app.inject({
    method: "POST",
    url: "/%61pi/auth/login?source=test",
    payload: { email: "security@example.com", password },
  })
  assert.equal(response.statusCode, 200)
  const cookie = sessionCookie(response)
  const users = await app.inject({ method: "GET", url: "/%61pi/%75sers", headers: { cookie } })
  assert.equal(users.statusCode, 200)
  assert.equal(users.json().users[0].email, "security@example.com")
  assert.equal("hash" in users.json().users[0], false)

  const forged = await app.inject({
    method: "GET",
    url: "/%61pi/users",
    headers: { cookie: `${cookie}tampered` },
  })
  assert.equal(forged.statusCode, 401)
})

test("password sessions cannot authorize cross-origin writes or login", async () => {
  const cookie = await login()
  const headers = jsonHeaders({ cookie, host: "localhost:4000", origin: "https://attacker.example" })
  for (const url of ["/api/projects", "/%61pi/projects", "/api/auth/login"]) {
    const response = await app.inject({ method: "POST", url, headers, payload: { name: "Cross-site project", email: "security@example.com", password } })
    assert.equal(response.statusCode, 403, url)
  }
  const response = await app.inject({ method: "GET", url: "/api/projects", headers: { cookie, host: "localhost:4000", origin: "http://localhost:4000" } })
  assert.equal(response.statusCode, 200)
})

test("login failures are rate limited", async () => {
  clearRateLimits()

  const request = () => app.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: jsonHeaders(),
    payload: JSON.stringify({
      email: "security@example.com",
      password: "wrong",
    }),
  })

  assert.equal((await request()).statusCode, 401)
  assert.equal((await request()).statusCode, 401)

  const blocked = await request()

  assert.equal(blocked.statusCode, 429)
  assert.equal(blocked.json().error, "Too many attempts. Try again later.")
  assert.ok(Number(blocked.headers["retry-after"]) > 0)
})

test("API responses include global security headers", async () => {
  const cookie = await login()
  const response = await app.inject({
    method: "GET",
    url: "/api/projects",
    headers: { cookie },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(response.headers["x-content-type-options"], "nosniff")
  assert.equal(response.headers["x-frame-options"], "DENY")
  assert.equal(response.headers["referrer-policy"], "no-referrer")
  assert.match(String(response.headers["content-security-policy"]), /frame-ancestors 'none'/)
})

test("project folders without metadata are listed and repaired on write", async () => {
  const cookie = await login()
  const projectId = "20-Manual-Import"
  const root = projectDir(projectId)

  await fs.mkdir(root, { recursive: true })
  await fs.writeFile(path.join(root, "README.md"), "# Manual Import\n", "utf8")

  const response = await app.inject({
    method: "GET",
    url: "/api/projects",
    headers: { cookie },
  })

  assert.equal(response.statusCode, 200)
  const project = response.json().items.find((item) => item.id === projectId)
  assert.ok(project)
  assert.equal(project.name, "20 Manual Import")
  assert.equal(await pathExists(path.join(root, "project.json")), false)

  const update = await app.inject({
    method: "PATCH",
    url: `/api/projects/${projectId}`,
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({ owner: "team" }),
  })

  assert.equal(update.statusCode, 200)

  const metadata = JSON.parse(await fs.readFile(path.join(root, "project.json"), "utf8"))
  assert.equal(metadata.owner, "team")
  assert.equal(metadata.status, "active")
  assert.deepEqual(metadata.tags, [])
})

test("legacy plan folders migrate to tasks folders", async () => {
  for (const [suffix, readme] of [["upper", "README.md"], ["lower", "readme.md"]]) {
    const root = projectDir(`legacy-plan-migration-${suffix}`)

    await fs.mkdir(path.join(root, "plan"), { recursive: true })
    await fs.writeFile(path.join(root, "project.json"), "{}\n", "utf8")
    await fs.writeFile(path.join(root, "plan", readme), "# Plan\n\n- [ ] [Do thing](plan/do-thing.md)\n", "utf8")
    await fs.writeFile(path.join(root, "plan", "do-thing.md"), "# Do thing\n", "utf8")

    await ensureDataDir()

    assert.equal(await pathExists(path.join(root, "plan")), false)
    assert.equal(await pathExists(path.join(root, "tasks", "do-thing.md")), true)
    const [task] = await listTasks(`legacy-plan-migration-${suffix}`)
    assert.equal(task.status, "todo")
    const index = parseFrontmatter(await fs.readFile(path.join(root, "tasks", "README.md"), "utf8")).body
    assert.match(index, /^# Tasks/)
    assert.match(index, /\[Do thing\]\(do-thing\.md\)/)
    assert.equal(await fs.readFile(path.join(root, "tasks", ".migration-v2", "README.md"), "utf8"), "# Plan\n\n- [ ] [Do thing](plan/do-thing.md)\n")
  }
})

test("new projects create resources and work folders", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-new-folders")
  const root = projectDir(projectId)

  assert.equal(await pathExists(path.join(root, "resources")), true)
  assert.equal(await pathExists(path.join(root, "work")), true)
  assert.equal(await pathExists(path.join(root, "resources", "readme.md")), false)
  assert.equal(await pathExists(path.join(root, "artifacts")), false)
  assert.equal(await pathExists(path.join(root, "generated")), false)
})

test("resources and work support nested folders", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-nested-folders")

  const resourceFolder = await app.inject({
    method: "POST",
    url: `/api/projects/${projectId}/resources/folders`,
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({ folder: "clients/acme" }),
  })
  const workFolder = await app.inject({
    method: "POST",
    url: `/api/projects/${projectId}/work/folders`,
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({ folder: "reports" }),
  })
  const resourceFile = await app.inject({
    method: "POST",
    url: `/api/projects/${projectId}/resources/text`,
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({
      title: "Spec",
      content: "hello",
      folder: "clients/acme",
    }),
  })

  assert.equal(resourceFolder.statusCode, 201)
  assert.equal(resourceFolder.json().path, "resources/clients/acme")
  assert.equal(workFolder.statusCode, 201)
  assert.equal(workFolder.json().path, "work/reports")
  assert.equal(resourceFile.statusCode, 201)
  assert.match(resourceFile.json().path, /^resources\/clients\/acme\/.*spec\.md$/)

  const response = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}`,
    headers: { cookie },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(
    response.json().folders.resources.map((folder) => folder.path),
    ["resources/clients", "resources/clients/acme"]
  )
  assert.deepEqual(response.json().folders.work.map((folder) => folder.path), ["work/reports"])
  assert.deepEqual(response.json().files.resources.map((file) => file.folder), ["clients/acme"])
})

test("legacy artifacts and generated folders migrate to resources and work", async () => {
  const cookie = await login()
  const projectId = "legacy-resource-migration"
  const root = projectDir(projectId)

  await fs.mkdir(path.join(root, "artifacts"), { recursive: true })
  await fs.mkdir(path.join(root, "generated"), { recursive: true })
  await fs.writeFile(path.join(root, "project.json"), "{}\n", "utf8")
  await fs.writeFile(path.join(root, "artifacts", "source.md"), "# Source\n", "utf8")
  await fs.writeFile(path.join(root, "generated", "report.md"), "# Report\n", "utf8")

  const response = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}`,
    headers: { cookie },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(await pathExists(path.join(root, "artifacts")), false)
  assert.equal(await pathExists(path.join(root, "generated")), false)
  assert.equal(await pathExists(path.join(root, "resources", "source.md")), true)
  assert.equal(await pathExists(path.join(root, "work", "report.md")), true)
  assert.deepEqual(response.json().files.resources.map((file) => file.path), ["resources/source.md"])
  assert.deepEqual(response.json().files.work.map((file) => file.path), ["work/report.md"])
})

test("legacy folders are still read when canonical folders already exist", async () => {
  const cookie = await login()
  const projectId = "legacy-resource-coexist"
  const root = projectDir(projectId)

  await fs.mkdir(path.join(root, "resources"), { recursive: true })
  await fs.mkdir(path.join(root, "artifacts"), { recursive: true })
  await fs.mkdir(path.join(root, "work"), { recursive: true })
  await fs.mkdir(path.join(root, "generated"), { recursive: true })
  await fs.writeFile(path.join(root, "project.json"), "{}\n", "utf8")
  await fs.writeFile(path.join(root, "resources", "current.md"), "# Current\n", "utf8")
  await fs.writeFile(path.join(root, "artifacts", "legacy.md"), "# Legacy\n", "utf8")
  await fs.writeFile(path.join(root, "work", "current.md"), "# Current\n", "utf8")
  await fs.writeFile(path.join(root, "generated", "legacy.md"), "# Legacy\n", "utf8")

  const response = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}`,
    headers: { cookie },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(await pathExists(path.join(root, "artifacts", "legacy.md")), true)
  assert.equal(await pathExists(path.join(root, "generated", "legacy.md")), true)
  assert.deepEqual(
    response.json().files.resources.map((file) => file.path).sort(),
    ["resources/current.md", "resources/legacy.md"]
  )
  assert.deepEqual(
    response.json().files.work.map((file) => file.path).sort(),
    ["work/current.md", "work/legacy.md"]
  )

  const update = await patchJson(
    `/api/projects/${projectId}/resources/content?path=${encodeURIComponent("resources/legacy.md")}`,
    cookie,
    { content: "# Updated legacy\n" }
  )

  assert.equal(update.statusCode, 200)
  assert.match(await fs.readFile(path.join(root, "artifacts", "legacy.md"), "utf8"), /# Updated legacy/)
})

test("project files and folders can move inside resources and work", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-move-files")

  for (const folder of ["a", "b"]) {
    const response = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/resources/folders`,
      headers: jsonHeaders({ cookie }),
      payload: JSON.stringify({ folder }),
    })

    assert.equal(response.statusCode, 201)
  }

  const created = await app.inject({
    method: "POST",
    url: `/api/projects/${projectId}/resources/text`,
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({ title: "Move me", content: "hello", folder: "a" }),
  })

  assert.equal(created.statusCode, 201)
  const sourcePath = created.json().path
  const targetPath = sourcePath.replace("resources/a/", "resources/b/")
  const movedFile = await app.inject({
    method: "PATCH",
    url: `/api/projects/${projectId}/files/move`,
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({ from: sourcePath, to: targetPath }),
  })

  assert.equal(movedFile.statusCode, 200)
  assert.deepEqual(movedFile.json(), { from: sourcePath, to: targetPath, moved: true, kind: "file" })
  assert.equal(await pathExists(path.join(projectDir(projectId), sourcePath)), false)
  assert.equal(await pathExists(path.join(projectDir(projectId), targetPath)), true)

  await writeProjectFile(projectId, "work/source/report.md", "# Report\n")
  const movedFolder = await app.inject({
    method: "PATCH",
    url: `/api/projects/${projectId}/files/move`,
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({ from: "work/source", to: "work/archive" }),
  })

  assert.equal(movedFolder.statusCode, 200)
  assert.deepEqual(movedFolder.json(), { from: "work/source", to: "work/archive", moved: true, kind: "folder" })
  assert.equal(await pathExists(path.join(projectDir(projectId), "work/source/report.md")), false)
  assert.equal(await pathExists(path.join(projectDir(projectId), "work/archive/report.md")), true)

  const project = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}`,
    headers: { cookie },
  })

  assert.equal(project.statusCode, 200)
  assert.ok(project.json().files.resources.some((file) => file.path === targetPath))
  assert.ok(project.json().folders.work.some((folder) => folder.path === "work/archive"))
})

test("project move route rejects unsafe moves", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-move-rejections")

  await writeProjectFile(projectId, "resources/source.md", "# Source\n")
  await writeProjectFile(projectId, "resources/existing.md", "# Existing\n")
  await writeProjectFile(projectId, "resources/folder/child/file.md", "# Child\n")

  const attempts = [
    {
      body: { from: "resources/source.md", to: "work/source.md" },
      statusCode: 400,
    },
    {
      body: { from: "resources/source.md", to: "resources/existing.md" },
      statusCode: 409,
    },
    {
      body: { from: "resources/folder", to: "resources/folder/child/moved" },
      statusCode: 400,
    },
    {
      body: { from: "../project.json", to: "resources/project.json" },
      statusCode: 400,
    },
    {
      body: { from: "resources/source.md", to: "resources/../escape.md" },
      statusCode: 400,
    },
  ]

  for (const attempt of attempts) {
    const response = await app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/files/move`,
      headers: jsonHeaders({ cookie }),
      payload: JSON.stringify(attempt.body),
    })

    assert.equal(response.statusCode, attempt.statusCode)
  }

  assert.equal(await pathExists(path.join(projectDir(projectId), "resources/source.md")), true)
  assert.equal(await pathExists(path.join(projectDir(projectId), "resources/folder/child/file.md")), true)
})

test("invalid MCP bearer attempts are rate limited", async () => {
  clearRateLimits()

  const request = () => app.inject({
    method: "POST",
    url: "/mcp",
    headers: {
      authorization: "Bearer devsync_mcp_invalid.invalid",
    },
  })

  assert.equal((await request()).statusCode, 401)

  const blocked = await request()

  assert.equal(blocked.statusCode, 429)
  assert.ok(Number(blocked.headers["retry-after"]) > 0)
})

test("MCP token creation is rate limited per user", async () => {
  const cookie = await login()

  const createToken = (name) => app.inject({
    method: "POST",
    url: "/api/mcp-tokens",
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({ name }),
  })

  const first = await createToken("first")

  assert.equal(first.statusCode, 200)
  assert.match(first.json().token, /^devsync_mcp_/)

  const blocked = await createToken("second")

  assert.equal(blocked.statusCode, 429)
  assert.ok(Number(blocked.headers["retry-after"]) > 0)
})

test("project write routes reject path traversal", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-paths")
  const metadataPath = path.join(projectDir(projectId), "project.json")
  const originalMetadata = await fs.readFile(metadataPath, "utf8")
  const traversal = encodeURIComponent("../project.json")

  const attempts = [
    `/api/projects/${projectId}/resources/content?path=${traversal}`,
    `/api/projects/${projectId}/work/content?path=${traversal}`,
    `/api/projects/${projectId}/tasks/content?path=${traversal}`,
  ]

  for (const url of attempts) {
    const response = await patchJson(url, cookie)
    assert.equal(response.statusCode, 400, url)
  }

  assert.equal(await fs.readFile(metadataPath, "utf8"), originalMetadata)
})

test("project folder routes reject path traversal", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-folder-paths")
  const metadataPath = path.join(projectDir(projectId), "project.json")
  const originalMetadata = await fs.readFile(metadataPath, "utf8")

  for (const url of [
    `/api/projects/${projectId}/resources/folders`,
    `/api/projects/${projectId}/work/folders`,
  ]) {
    const response = await app.inject({
      method: "POST",
      url,
      headers: jsonHeaders({ cookie }),
      payload: JSON.stringify({ folder: "../escape" }),
    })

    assert.equal(response.statusCode, 400)
  }

  assert.equal(await fs.readFile(metadataPath, "utf8"), originalMetadata)
})

test("raw project reads reject path traversal", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-reads")
  const traversal = encodeURIComponent("../project.json")
  const response = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}/files/raw?path=${traversal}`,
    headers: { cookie },
  })

  assert.equal(response.statusCode, 400)
})

test("project file routes reject symlink escapes", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-symlinks")
  const outside = path.join(tempRoot, "outside-secret.md")
  const linkPath = path.join(projectDir(projectId), "resources", "escape.md")

  await fs.writeFile(outside, "do not expose\n", "utf8")
  await fs.symlink(outside, linkPath)

  const raw = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}/files/raw?path=${encodeURIComponent("resources/escape.md")}`,
    headers: { cookie },
  })
  const download = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}/files/download?path=${encodeURIComponent("resources/escape.md")}`,
    headers: { cookie },
  })
  const write = await patchJson(
    `/api/projects/${projectId}/resources/content?path=${encodeURIComponent("resources/escape.md")}`,
    cookie,
    { content: "# overwritten\n" }
  )

  assert.equal(raw.statusCode, 400)
  assert.equal(download.statusCode, 400)
  assert.equal(write.statusCode, 400)
  assert.equal(await fs.readFile(outside, "utf8"), "do not expose\n")
})

test("download responses force safe content headers", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-downloads")

  await writeProjectFile(projectId, "resources/preview.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  await writeProjectFile(projectId, "resources/vector.svg", "<svg><script>alert(1)</script></svg>\n")

  const png = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}/files/download?path=${encodeURIComponent("resources/preview.png")}`,
    headers: { cookie },
  })

  assert.equal(png.statusCode, 200)
  assert.match(String(png.headers["content-disposition"]), /^inline; filename="preview\.png"/)
  assert.match(String(png.headers["content-type"]), /^image\/png/)
  assert.equal(png.headers["x-content-type-options"], "nosniff")
  assert.equal(png.headers["x-frame-options"], "DENY")
  assert.equal(png.headers["cross-origin-resource-policy"], "same-origin")

  const svg = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}/files/download?path=${encodeURIComponent("resources/vector.svg")}`,
    headers: { cookie },
  })

  assert.equal(svg.statusCode, 200)
  assert.match(String(svg.headers["content-disposition"]), /^attachment; filename="vector\.svg"/)
  assert.match(String(svg.headers["content-type"]), /^application\/octet-stream/)
  assert.equal(svg.headers["x-content-type-options"], "nosniff")
})

test("uploaded SVG is stored but still downloaded as attachment", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-upload-svg")
  const boundary = "----devsync-security-test"
  const payload = Buffer.from([
    `--${boundary}`,
    'Content-Disposition: form-data; name="file"; filename="uploaded.svg"',
    "Content-Type: image/svg+xml",
    "",
    "<svg><script>alert(1)</script></svg>",
    `--${boundary}--`,
    "",
  ].join("\r\n"))

  const upload = await app.inject({
    method: "POST",
    url: `/api/projects/${projectId}/resources/upload`,
    headers: {
      cookie,
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "content-length": String(payload.length),
    },
    payload,
  })

  assert.equal(upload.statusCode, 201)
  assert.equal(upload.json().path, "resources/uploaded.svg")

  const download = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}/files/download?path=${encodeURIComponent(upload.json().path)}`,
    headers: { cookie },
  })

  assert.equal(download.statusCode, 200)
  assert.match(String(download.headers["content-disposition"]), /^attachment; filename="uploaded\.svg"/)
  assert.match(String(download.headers["content-type"]), /^application\/octet-stream/)
  assert.equal(download.headers["x-content-type-options"], "nosniff")
})

test("resource uploads can skip automatic project log entries", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-upload-silent-log")
  const boundary = "----devsync-security-silent-upload"
  const payload = Buffer.from([
    `--${boundary}`,
    'Content-Disposition: form-data; name="logActivity"',
    "",
    "false",
    `--${boundary}`,
    'Content-Disposition: form-data; name="file"; filename="notes.txt"',
    "Content-Type: text/plain",
    "",
    "hello",
    `--${boundary}--`,
    "",
  ].join("\r\n"))

  const upload = await app.inject({
    method: "POST",
    url: `/api/projects/${projectId}/resources/upload`,
    headers: {
      cookie,
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "content-length": String(payload.length),
    },
    payload,
  })

  assert.equal(upload.statusCode, 201)
  assert.equal(upload.json().path, "resources/notes.txt")
  assert.equal(await pathExists(path.join(projectDir(projectId), "resources/notes.txt")), true)

  const projectBeforeLog = await app.inject({
    method: "GET",
    url: `/api/projects/${projectId}`,
    headers: { cookie },
  })

  assert.equal(projectBeforeLog.statusCode, 200)
  assert.equal(projectBeforeLog.json().activity.entries.length, 0)

  const log = await app.inject({
    method: "POST",
    url: `/api/projects/${projectId}/logs`,
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({
      content: `Attached notes\n\n[notes.txt](../${upload.json().path})`,
    }),
  })

  assert.equal(log.statusCode, 201)
  assert.match(log.json().content, /\[notes\.txt\]\(\.\.\/resources\/notes\.txt\)/)
})

test("assistant threads are stored in runtime outside the vault", async () => {
  const cookie = await login()
  const userKey = hashThreadUserKey("security@example.com")

  const created = await app.inject({
    method: "POST",
    url: "/api/agent-threads",
    headers: jsonHeaders({ cookie }),
    payload: JSON.stringify({ title: "Runtime chat" }),
  })

  assert.equal(created.statusCode, 201)
  const threadId = created.json().id
  const runtimeThreadPath = path.join(tempRoot, "runtime", vaultName, "chats", userKey, `${threadId}.json`)
  const vaultThreadPath = path.join(tempRoot, vaultName, ".assistant", "threads", userKey, `${threadId}.json`)

  assert.equal(await pathExists(runtimeThreadPath), true)
  assert.equal(await pathExists(vaultThreadPath), false)

  const boundary = "----devsync-agent-attachment"
  const payload = Buffer.from([
    `--${boundary}`,
    'Content-Disposition: form-data; name="file"; filename="chat.txt"',
    "Content-Type: text/plain",
    "",
    "hello",
    `--${boundary}--`,
    "",
  ].join("\r\n"))
  const upload = await app.inject({
    method: "POST",
    url: `/api/agent-threads/${threadId}/attachments`,
    headers: {
      cookie,
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "content-length": String(payload.length),
    },
    payload,
  })

  assert.equal(upload.statusCode, 201)
  assert.equal(upload.json().path, `runtime/${vaultName}/chats/${userKey}/${threadId}/attachments/chat.txt`)
  assert.equal(
    await pathExists(path.join(tempRoot, upload.json().path)),
    true
  )

  const download = await app.inject({
    method: "GET",
    url: `/api/agent-threads/${threadId}/attachments/${upload.json().id}`,
    headers: { cookie },
  })

  assert.equal(download.statusCode, 200)
  assert.equal(download.body, "hello")

  // Model input uses buffer() only. Missing bytes must produce one handled
  // rejection, without opening a second file stream with no error listener.
  await fs.unlink(path.join(tempRoot, upload.json().path))
  const missing = await readAgentThreadAttachment(threadId, upload.json().id, userKey)
  await assert.rejects(missing.buffer(), { code: "ENOENT" })
})

test("assistant run streams are scoped to the thread user", () => {
  const runId = "11111111-1111-4111-8111-111111111111"
  const ownerKey = "aaaaaaaaaaaa"
  const otherKey = "bbbbbbbbbbbb"
  let leaked = false

  createAgentRunStream(runId, {
    threadId: "22222222-2222-4222-8222-222222222222",
    userKey: ownerKey,
  })
  appendAgentRunEvent(runId, "token", { token: "secret-token" })

  assert.equal(canSubscribeToAgentRunStream(runId, { userKey: ownerKey }), "ok")
  assert.equal(canSubscribeToAgentRunStream(runId, { userKey: otherKey }), "forbidden")

  const rejected = subscribeToAgentRunStream(runId, { userKey: otherKey }, () => {
    leaked = true
  })

  assert.equal(rejected.unauthorized, true)
  assert.equal(leaked, false)

  const received = []
  const accepted = subscribeToAgentRunStream(runId, { userKey: ownerKey }, (event) => {
    received.push(event)
  })

  accepted.unsubscribe()
  assert.deepEqual(received, [{ event: "token", data: { token: "secret-token" } }])
})

test("custom agent write tools require declared write scope", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-agent-tools")
  const tools = resolveAgentTools(["save_generated_markdown", "append_activity_log"], {
    projectId,
    read: ["**/*"],
    write: [],
  })
  const generatedTool = tools.find((item) => item.name === "save_generated_markdown")
  const activityTool = tools.find((item) => item.name === "append_activity_log")

  await assert.rejects(
    () => generatedTool.invoke({ fileName: "note.md", content: "hello" }),
    /requires write permission/
  )
  await assert.rejects(
    () => activityTool.invoke({ content: "hello" }),
    /requires write permission/
  )
})

test("assistant can write project automations by default", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-assistant-automations")
  const response = await app.inject({
    method: "GET",
    url: `/api/assistant?projectId=${encodeURIComponent(projectId)}`,
    headers: { cookie },
  })

  assert.equal(response.statusCode, 200)
  assert.ok(response.json().write.includes("automations/**"))
})

test("automation definitions are loaded from project automations", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-automation-definitions")
  await writeProjectFile(projectId, "automations/check.md", [
    "---",
    "title: Check automation",
    "tools: []",
    "---",
    "",
    "Do the check.",
    "",
  ].join("\n"))

  const response = await app.inject({
    method: "GET",
    url: `/api/automations?projectId=${encodeURIComponent(projectId)}`,
    headers: { cookie },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json().items.map((item) => item.title), ["Check automation"])
})

test("save_generated_markdown does not overwrite existing files", async () => {
  const cookie = await login()
  const projectId = await createProject(cookie, "security-generated-unique")
  const [generatedTool] = resolveAgentTools(["save_generated_markdown"], {
    projectId,
    read: [],
    write: ["generated/**"],
  })

  await generatedTool.invoke({ fileName: "report.md", content: "first" })
  await generatedTool.invoke({ fileName: "report.md", content: "second" })

  const first = parseFrontmatter(await fs.readFile(path.join(projectDir(projectId), "work", "report.md"), "utf8"))
  const second = parseFrontmatter(await fs.readFile(path.join(projectDir(projectId), "work", "report-1.md"), "utf8"))
  assert.equal(first.body, "first")
  assert.equal(second.body, "second")
  assert.match(first.data.id, /^[0-9a-z]{5}$/)
  assert.notEqual(first.data.id, second.data.id)
})

test("ai tool logging summarizes payloads without raw content or secrets", () => {
  const summary = summarizeToolPayload({
    path: "work/report.md",
    content: "vault secret content",
    token: "real-token-value",
    nested: {
      file_path: "tasks/README.md",
      password: "real-password",
    },
  })
  const serialized = JSON.stringify(summary)

  assert.equal(summary.path, "work/report.md")
  assert.equal(summary.token, "[redacted]")
  assert.equal(summary.content.type, "string")
  assert.equal(summary.nested.file_path, "tasks/README.md")
  assert.equal(summary.nested.password, "[redacted]")
  assert.doesNotMatch(serialized, /vault secret content|real-token-value|real-password/)
})

test("automation write snapshots diff only declared write paths", async () => {
  const root = path.join(tempRoot, "automation-audit")
  await fs.mkdir(path.join(root, "work"), { recursive: true })
  await fs.mkdir(path.join(root, "resources"), { recursive: true })
  await fs.writeFile(path.join(root, "work", "existing.md"), "before\n", "utf8")
  await fs.writeFile(path.join(root, "resources", "ignored.md"), "before\n", "utf8")

  const before = await snapshotAutomationWritePaths(root, ["work/**"])

  await fs.writeFile(path.join(root, "work", "existing.md"), "after changed\n", "utf8")
  await fs.writeFile(path.join(root, "work", "new.md"), "new\n", "utf8")
  await fs.writeFile(path.join(root, "resources", "ignored.md"), "after changed\n", "utf8")

  const after = await snapshotAutomationWritePaths(root, ["work/**"])
  const diff = diffAutomationWriteSnapshots(before, after)

  assert.deepEqual(diff.added, ["work/new.md"])
  assert.deepEqual(diff.modified, ["work/existing.md"])
  assert.deepEqual(diff.deleted, [])
  assert.deepEqual(diff.changed, ["work/existing.md", "work/new.md"])
})
