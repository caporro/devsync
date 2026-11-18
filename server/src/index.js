import "./env.js"
import path from "node:path"
import fs from "node:fs/promises"
import { fileURLToPath } from "node:url"
import fastifyMultipart from "@fastify/multipart"
import fastifyStatic from "@fastify/static"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import Fastify from "fastify"
import { registerAgentRoutes } from "./agent-routes.js"
import { createAuth } from "./auth.js"
import { writeAttribution } from "./attribution.js"
import { createRequestGuard } from "./request-security.js"
import { ensureVaultGit, gitPull, gitPush } from "./git.js"
import { createDevsyncMcpServer } from "./mcp-server.js"
import {
  createMcpTokenForUser,
  deleteMcpTokenForUser,
  listMcpTokensForUser,
  verifyMcpToken,
} from "./mcp-tokens.js"
import { checkRateLimit, recordRateLimitHit, resetRateLimit } from "./rate-limit.js"
import { emitAutomationEvent, startAutomationScheduler } from "./automation-triggers.js"
import { listMentionInbox, markInboxRead } from "./mentions.js"
import { listSystemLogEvents } from "./system-log.js"
import {
  addLinkArtifact,
  addExcalidrawArtifact,
  addLog,
  addTextArtifact,
  createTask,
  appendTaskComment,
  createDocument,
  createProject,
  createProjectFolder,
  createDocFileStream,
  createProjectFileStream,
  dataDir,
  documentIndex,
  deleteArtifact,
  deleteTask,
  ensureDataDir,
  getActivityLog,
  getDocFolder,
  getProject,
  listNewsEntries,
  listDocs,
  listTasks,
  listAllTasks,
  readTask,
  reorderTasks,
  listProjects,
  moveProjectEntry,
  readDocFile,
  readDocument,
  readProjectFile,
  saveUpload,
  searchFiles,
  updateDocument,
  updateExcalidrawArtifact,
  updateGeneratedMarkdown,
  updateTaskIndex,
  updateMarkdownArtifact,
  updateTask,
  updateProject,
  toggleTask,
  vaultDir,
  vaultName,
} from "./storage.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const app = Fastify({ logger: process.env.NODE_ENV === "test" ? false : true })
const port = Number(process.env.PORT ?? 4000)
const host = process.env.HOST ?? "127.0.0.1"
const webDist = path.resolve(
  process.env.DEVSYNC_WEB_DIST ?? path.join(__dirname, "..", "..", "web", "dist")
)
const apiToken = process.env.DEVSYNC_API_TOKEN
const auth = createAuth()
const requestGuard = createRequestGuard({ authMode: auth.mode, publicUrl: process.env.DEVSYNC_PUBLIC_URL, allowedOrigins: process.env.DEVSYNC_ALLOWED_ORIGINS, bindHost: host })
const INLINE_DOWNLOAD_EXTENSIONS = new Set([".avif", ".gif", ".jpeg", ".jpg", ".pdf", ".png", ".webp"])
const RATE_LIMIT_WINDOW_MS = Number(process.env.DEVSYNC_RATE_LIMIT_WINDOW_MS ?? 10 * 60 * 1000)
const LOGIN_USER_LIMIT = Number(process.env.DEVSYNC_LOGIN_USER_LIMIT ?? 8)
const LOGIN_IP_LIMIT = Number(process.env.DEVSYNC_LOGIN_IP_LIMIT ?? 30)
const MCP_AUTH_LIMIT = Number(process.env.DEVSYNC_MCP_AUTH_LIMIT ?? 60)
const MCP_TOKEN_CREATE_LIMIT = Number(process.env.DEVSYNC_MCP_TOKEN_CREATE_LIMIT ?? 10)
const SECURITY_HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "base-uri 'self'",
    "connect-src 'self'",
    "font-src 'self' data:",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data: blob: https:",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self' blob:",
  ].join("; "),
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
}

await ensureDataDir()

function apiTokenUser() {
  return { username: "api-token", email: "api-token", name: "API token", authMode: "api-token" }
}

function hasValidApiToken(request) {
  const authorization = request.headers.authorization ?? ""
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : request.headers["x-devsync-token"]

  return Boolean(apiToken && token === apiToken)
}

function currentApiUser(request) {
  if (hasValidApiToken(request)) {
    return apiTokenUser()
  }

  if (apiToken && !auth.isEnabled) {
    return null
  }

  return auth.currentUser(request)
}

function requestAttribution(request) {
  return writeAttribution(currentApiUser(request), request.body?.agentName ?? request.query.agentName, "api")
}

function bearerToken(request) {
  const authorization = request.headers.authorization ?? ""
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : ""
}

function requestIp(request) {
  return String(request.ip ?? request.socket?.remoteAddress ?? request.raw?.socket?.remoteAddress ?? "unknown")
}

function rateLimitError(message, retryAfter) {
  return Object.assign(new Error(message), {
    statusCode: 429,
    retryAfterSeconds: retryAfter,
  })
}

function firstBlockedRateLimit(checks) {
  return checks.find((check) => !check.allowed) ?? null
}

function applyRateLimitReply(reply, blocked) {
  reply
    .code(429)
    .header("Retry-After", String(blocked.retryAfterSeconds))
    .send({ error: "Too many attempts. Try again later." })
}

async function currentMcpUser(request) {
  if (hasValidApiToken(request)) {
    return apiTokenUser()
  }

  if (!auth.isEnabled && !apiToken) {
    return auth.currentUser(request)
  }

  const mcpRateKey = `mcp-auth:${requestIp(request)}`
  const mcpRate = checkRateLimit(mcpRateKey, {
    limit: MCP_AUTH_LIMIT,
    windowMs: RATE_LIMIT_WINDOW_MS,
  })

  if (!mcpRate.allowed) {
    throw rateLimitError("Too many MCP auth attempts", mcpRate.retryAfterSeconds)
  }

  const tokenUser = await verifyMcpToken(bearerToken(request), (email) =>
    !auth.isEnabled || auth.hasUser(email)
  )
  if (tokenUser) {
    resetRateLimit(mcpRateKey)
    return tokenUser
  }

  recordRateLimitHit(mcpRateKey, {
    limit: MCP_AUTH_LIMIT,
    windowMs: RATE_LIMIT_WINDOW_MS,
  })
  return null
}

function isPublicApiRoute(route) {
  return ["/api/health", "/api/auth/me", "/api/auth/login", "/api/auth/logout"].includes(route)
}

function requireAuth(request, reply, done) {
  if (isPublicApiRoute(request.routeOptions.url)) {
    done()
    return
  }

  if (hasValidApiToken(request)) {
    done()
    return
  }

  if (!auth.isEnabled && !apiToken) {
    done()
    return
  }

  if (currentApiUser(request)) {
    done()
    return
  }

  reply.code(401).send({ error: "Unauthorized" })
}

function sendError(reply, error) {
  const isMissingFile = ["ENOENT", "ENOTDIR"].includes(error.code)
  const statusCode = error.statusCode ?? (isMissingFile ? 404 : 500)

  if (statusCode === 429 && error.retryAfterSeconds) {
    reply.header("Retry-After", String(error.retryAfterSeconds))
  }

  reply.code(statusCode).send({
    error: statusCode === 500 ? "Internal server error" : isMissingFile ? "File not found" : error.message,
  })
}

function contentTypeForPath(filePath) {
  const ext = path.extname(filePath).toLowerCase()

  const types = {
    ".avif": "image/avif",
    ".gif": "image/gif",
    ".excalidraw": "application/vnd.excalidraw+json; charset=utf-8",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".json": "application/json; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".txt": "text/plain; charset=utf-8",
    ".webp": "image/webp",
  }

  return types[ext] ?? "application/octet-stream"
}

function isSafeInlinePath(filePath) {
  return INLINE_DOWNLOAD_EXTENSIONS.has(path.extname(filePath).toLowerCase())
}

function sanitizeDownloadFilename(filePath) {
  const fileName = path.basename(filePath).replace(/[\r\n"\\]/g, "").trim()
  return fileName || "file"
}

function withDownloadSecurityHeaders(reply, relativePath, isInline) {
  return reply
    .header("Content-Disposition", `${isInline ? "inline" : "attachment"}; filename="${sanitizeDownloadFilename(relativePath)}"`)
    .header("X-Content-Type-Options", "nosniff")
    .header("X-Frame-Options", "DENY")
    .header("Cross-Origin-Resource-Policy", "same-origin")
    .header("Referrer-Policy", "no-referrer")
}

function assigneeIdentities(user) {
  return new Set(
    [user?.name, user?.email, user?.username]
      .map((value) => String(value ?? "").trim().toLowerCase())
      .filter(Boolean)
  )
}

function matchesAssignee(owner, identities) {
  const value = String(owner ?? "").trim().toLowerCase()
  return Boolean(value && identities.has(value))
}

async function listMyTaskGroupsForUser(user) {
  const identities = assigneeIdentities(user)
  const projects = await listProjects()
  const groups = await Promise.all(
    projects.map(async (project) => {
      const items = (await listTasks(project.id))
        .filter((item) => matchesAssignee(item.owner, identities))
        .sort((left, right) => {
          const leftClosed = ["done", "rejected"].includes(left.status)
          const rightClosed = ["done", "rejected"].includes(right.status)
          if (leftClosed !== rightClosed) return leftClosed ? 1 : -1
          if ((left.deadline || "") !== (right.deadline || "")) {
            return (left.deadline || "9999-12-31").localeCompare(right.deadline || "9999-12-31")
          }
          return right.updatedAt.localeCompare(left.updatedAt)
        })
        .map((item) => ({
          ...item,
          projectId: project.id,
          projectName: project.name,
        }))

      return items.length ? { project, items } : null
    })
  )

  return { items: groups.filter(Boolean) }
}

async function createProjectTaskLegacy(request, reply) {
  const task = await createTask(request.params.projectId, request.body ?? {})
  reply.code(201).send(task)
}

async function updateProjectTaskReadmeLegacy(request, reply) {
  reply.send(await updateTaskIndex(request.params.projectId, request.body ?? {}))
}

async function updateProjectTaskLegacyContent(request, reply) {
  reply.send(
    await updateTask(
      request.params.projectId,
      String(request.query.path ?? ""),
      request.body ?? {}
    )
  )
}

async function updateProjectTaskLegacyToggle(request, reply) {
  reply.send(
    await toggleTask(
      request.params.projectId,
      String(request.query.path ?? ""),
      request.body?.done,
      { ...request.body, ...requestAttribution(request) }
    )
  )
}

async function deleteProjectTaskLegacy(request, reply) {
  reply.send(await deleteTask(request.params.projectId, String(request.query.path ?? ""), { ...request.body, ...requestAttribution(request) }))
}

await ensureDataDir()

app.addHook("onRequest", (request, reply, done) => {
  for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
    reply.header(header, value)
  }

  const rejection = requestGuard(request)
  if (rejection) {
    reply.code(403).send({ error: rejection })
    return
  }

  done()
})

if (process.env.NODE_ENV !== "test") {
  const gitBootstrap = await ensureVaultGit()
  if (!gitBootstrap.ok) {
    app.log.warn({ gitBootstrap }, "vault git bootstrap failed")
  }

  await documentIndex.reconcile()
  startAutomationScheduler(app.log)
}

const documentRefresh = process.env.NODE_ENV === "test" ? null : setInterval(() => {
  void documentIndex.reconcile().catch((error) => app.log.error({ error }, "document index reconciliation failed"))
}, 30000)
documentRefresh?.unref()
app.addHook("onClose", async () => {
  if (documentRefresh) clearInterval(documentRefresh)
  await documentIndex.close()
})

app.register(fastifyMultipart, {
  limits: {
    fileSize: Number(process.env.DEVSYNC_MAX_UPLOAD_BYTES ?? 50 * 1024 * 1024),
  },
})

app.addHook("preHandler", (request, reply, done) => {
  // Match the router's resolved route, including percent-encoded URL variants.
  if (request.routeOptions.url?.startsWith("/api/")) {
    requireAuth(request, reply, (error) => {
      const route = request.routeOptions.url
      if (!error && ["POST", "PUT", "PATCH", "DELETE"].includes(request.method) &&
        ["/api/projects", "/api/documents"].some((prefix) => route.startsWith(prefix))) {
        try {
          const attribution = requestAttribution(request)
          if (!request.isMultipart()) {
            if (request.body == null) request.body = {}
            if (typeof request.body !== "object" || Array.isArray(request.body)) {
              throw Object.assign(new Error("Request body must be an object"), { statusCode: 400 })
            }
            Object.assign(request.body, attribution)
          }
        } catch (cause) {
          sendError(reply, cause)
          return
        }
      }
      done(error)
    })
    return
  }

  done()
})

app.get("/api/health", async () => ({
  ok: true,
  authMode: auth.mode,
}))

app.route({
  method: ["GET", "POST", "DELETE"],
  url: "/mcp",
  handler: async (request, reply) => {
    let mcpUser

    try {
      mcpUser = await currentMcpUser(request)
    } catch (error) {
      sendError(reply, error)
      return
    }

    if (!mcpUser) {
      reply.code(401).send({ error: "Unauthorized" })
      return
    }

    const server = createDevsyncMcpServer({ user: mcpUser, baseUrl: process.env.DEVSYNC_PUBLIC_URL || `${request.protocol}://${request.host}` })
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    })

    try {
      await server.connect(transport)
      reply.hijack()
      await transport.handleRequest(request.raw, reply.raw, request.body)
    } catch (error) {
      request.log.error({ error }, "mcp request failed")
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { "content-type": "application/json" })
        reply.raw.end(JSON.stringify({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: "Internal server error",
          },
          id: null,
        }))
      }
    } finally {
      await transport.close()
      await server.close()
    }
  },
})

app.get("/api/auth/me", async (request, reply) => {
  const user = currentApiUser(request)

  if (!user) {
    reply.code(401).send({ authenticated: false, authMode: auth.mode, error: "Unauthorized" })
    return
  }

  reply.send({ authenticated: true, authMode: auth.mode, user })
})

app.get("/api/users", async (_request, reply) => {
  reply.send({ users: auth.users() })
})

app.get("/api/my/tasks", async (request, reply) => {
  try {
    reply.send(await listMyTaskGroupsForUser(auth.currentUser(request) ?? { name: "team", email: "team", username: "team" }))
  } catch (error) {
    sendError(reply, error)
  }
})
app.get("/api/tasks", async (_request, reply) => {
  try {
    reply.send({ items: await listAllTasks() })
  } catch (error) {
    sendError(reply, error)
  }
})
app.get("/api/my/plan-items", async (request, reply) => {
  try {
    reply.send(await listMyTaskGroupsForUser(auth.currentUser(request) ?? { name: "team", email: "team", username: "team" }))
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/my/inbox", async (request, reply) => {
  try {
    const user = auth.currentUser(request) ?? { name: "team", email: "team", username: "team" }
    reply.send(await listMentionInbox(user, { limit: request.query.limit }))
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/my/inbox/read", async (request, reply) => {
  try {
    const user = auth.currentUser(request) ?? { name: "team", email: "team", username: "team" }
    reply.send(await markInboxRead(user, request.body ?? {}))
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/auth/login", async (request, reply) => {
  if (apiToken && !auth.isEnabled) {
    const user = currentApiUser(request)
    if (!user) {
      reply.code(401).send({ error: "API token required" })
      return
    }

    reply.send({ authenticated: true, authMode: user.authMode, user })
    return
  }

  const body = request.body ?? {}
  const username = String(body.email ?? body.username ?? "").trim()
  const password = String(body.password ?? "")
  const ip = requestIp(request)
  const loginIpKey = `login-ip:${ip}`
  const loginUserKey = `login-user:${ip}:${username.toLowerCase()}`
  const blocked = firstBlockedRateLimit([
    checkRateLimit(loginIpKey, { limit: LOGIN_IP_LIMIT, windowMs: RATE_LIMIT_WINDOW_MS }),
    checkRateLimit(loginUserKey, { limit: LOGIN_USER_LIMIT, windowMs: RATE_LIMIT_WINDOW_MS }),
  ])

  if (blocked) {
    applyRateLimitReply(reply, blocked)
    return
  }

  const user = await auth.login(username, password)

  if (!user) {
    recordRateLimitHit(loginIpKey, { limit: LOGIN_IP_LIMIT, windowMs: RATE_LIMIT_WINDOW_MS })
    recordRateLimitHit(loginUserKey, { limit: LOGIN_USER_LIMIT, windowMs: RATE_LIMIT_WINDOW_MS })
    reply.code(401).send({ error: "Invalid credentials" })
    return
  }

  resetRateLimit(loginIpKey)
  resetRateLimit(loginUserKey)
  auth.setSession(reply, user.email ?? user.username)
  reply.send({ authenticated: true, authMode: auth.mode, user })
})

app.post("/api/auth/logout", async (_request, reply) => {
  auth.logout(reply)
  reply.send({ ok: true })
})

app.get("/api/mcp-tokens", async (request, reply) => {
  try {
    const user = auth.currentUser(request)
    if (!user) {
      reply.code(401).send({ error: "Unauthorized" })
      return
    }

    reply.send({ items: await listMcpTokensForUser(user) })
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/mcp-tokens", async (request, reply) => {
  try {
    const user = auth.currentUser(request)
    if (!user) {
      reply.code(401).send({ error: "Unauthorized" })
      return
    }

    const key = `mcp-token-create:${user.email ?? user.username ?? requestIp(request)}`
    const blocked = checkRateLimit(key, {
      limit: MCP_TOKEN_CREATE_LIMIT,
      windowMs: RATE_LIMIT_WINDOW_MS,
    })

    if (!blocked.allowed) {
      applyRateLimitReply(reply, blocked)
      return
    }

    recordRateLimitHit(key, {
      limit: MCP_TOKEN_CREATE_LIMIT,
      windowMs: RATE_LIMIT_WINDOW_MS,
    })
    reply.send(await createMcpTokenForUser(user, request.body ?? {}))
  } catch (error) {
    sendError(reply, error)
  }
})

app.delete("/api/mcp-tokens/:tokenId", async (request, reply) => {
  try {
    const user = auth.currentUser(request)
    if (!user) {
      reply.code(401).send({ error: "Unauthorized" })
      return
    }

    reply.send(await deleteMcpTokenForUser(user, request.params.tokenId))
  } catch (error) {
    sendError(reply, error)
  }
})

await registerAgentRoutes(app, auth)

app.get("/api/projects", async () => ({
  items: await listProjects(),
}))

app.get("/api/search", async (request, reply) => {
  try { reply.send({ items: await searchFiles(request.query) }) }
  catch (error) { sendError(reply, error) }
})

app.get("/api/documents", async (request, reply) => {
  try { reply.send(await readDocument(request.query)) }
  catch (error) { sendError(reply, error) }
})

app.post("/api/documents", async (request, reply) => {
  try { reply.code(201).send(await createDocument(request.body ?? {})) }
  catch (error) { sendError(reply, error) }
})

app.patch("/api/documents", async (request, reply) => {
  try {
    if (typeof request.body?.expectedRevision !== "string") throw Object.assign(new Error("expectedRevision from the last read is required"), { statusCode: 400 })
    reply.send(await updateDocument(request.body))
  } catch (error) { sendError(reply, error) }
})

app.get("/api/docs", async () => ({
  items: await listDocs(),
}))

app.get("/api/docs/:docId", async (request, reply) => {
  try {
    reply.send(await getDocFolder(request.params.docId))
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/readme", async (request, reply) => {
  try {
    const readmePath = path.join(vaultDir, "README.md")
    reply.type("text/markdown; charset=utf-8").send(await fs.readFile(readmePath, "utf8"))
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/system-log", async (request, reply) => {
  try {
    reply.send(await listSystemLogEvents({
      limit: request.query.limit, action: request.query.action,
      actor: request.query.actor, authenticatedBy: request.query.authenticatedBy
    }))
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/news", async (request, reply) => {
  try {
    reply.send({ items: await listNewsEntries() })
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/git/pull", async (request, reply) => {
  try {
    reply.send(await gitPull(requestAttribution(request)))
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/git/push", async (request, reply) => {
  try {
    reply.send(await gitPush(requestAttribution(request)))
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/projects", async (request, reply) => {
  try {
    const project = await createProject(request.body ?? {})
    reply.code(201).send(project)
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/projects/:projectId", async (request, reply) => {
  try {
    reply.send(
      await getProject(request.params.projectId, {
        activityFiles: Number(request.query.activityFiles ?? 2),
      })
    )
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/projects/:projectId/activity", async (request, reply) => {
  try {
    reply.send(
      await getActivityLog(request.params.projectId, {
        files: Number(request.query.files ?? 1),
        before: request.query.before,
      })
    )
  } catch (error) {
    sendError(reply, error)
  }
})

app.patch("/api/projects/:projectId", async (request, reply) => {
  try {
    reply.send(await updateProject(request.params.projectId, request.body ?? {}))
  } catch (error) {
    sendError(reply, error)
  }
})

function dispatchProjectEvent(event, log) {
  void emitAutomationEvent(event, log).catch((err) => {
    log.error({ err, projectId: event.projectId, eventType: event.type }, "automation event dispatch failed")
  })
}

app.post("/api/projects/:projectId/logs", async (request, reply) => {
  try {
    const entry = await addLog(request.params.projectId, request.body ?? {})
    reply.code(201).send(entry)

    dispatchProjectEvent({
      type: "project_log.added",
      projectId: request.params.projectId,
      payload: { entry },
    }, request.log)
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/projects/:projectId/resources/text", async (request, reply) => {
  try {
    const resource = await addTextArtifact(request.params.projectId, request.body ?? {})
    reply.code(201).send(resource)
    dispatchProjectEvent({
      type: "artifact.added",
      projectId: request.params.projectId,
      payload: { resource, resourceKind: "markdown", artifact: resource, artifactKind: "markdown" },
    }, request.log)
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/projects/:projectId/resources/link", async (request, reply) => {
  try {
    const resource = await addLinkArtifact(request.params.projectId, request.body ?? {})
    reply.code(201).send(resource)
    dispatchProjectEvent({
      type: "artifact.added",
      projectId: request.params.projectId,
      payload: { resource, resourceKind: "link", artifact: resource, artifactKind: "link" },
    }, request.log)
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/projects/:projectId/resources/excalidraw", async (request, reply) => {
  try {
    const resource = await addExcalidrawArtifact(request.params.projectId, request.body ?? {})
    reply.code(201).send(resource)
    dispatchProjectEvent({
      type: "artifact.added",
      projectId: request.params.projectId,
      payload: { resource, resourceKind: "excalidraw", artifact: resource, artifactKind: "excalidraw" },
    }, request.log)
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/projects/:projectId/resources/upload", async (request, reply) => {
  try {
    const file = await request.file()
    const resource = await saveUpload(request.params.projectId, file, {
      ...requestAttribution(request),
      folder: file?.fields?.folder?.value,
      logActivity: file?.fields?.logActivity?.value !== "false",
    })
    reply.code(201).send(resource)
    const resourceKind = path.extname(resource.name).toLowerCase() === ".md" ? "markdown" : "file"
    dispatchProjectEvent({
      type: "artifact.added",
      projectId: request.params.projectId,
      payload: {
        resource,
        resourceKind,
        artifact: resource,
        artifactKind: resourceKind,
      },
    }, request.log)
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/projects/:projectId/resources/folders", async (request, reply) => {
  try {
    reply.code(201).send(await createProjectFolder(request.params.projectId, "resources", request.body ?? {}))
  } catch (error) {
    sendError(reply, error)
  }
})

app.post("/api/projects/:projectId/work/folders", async (request, reply) => {
  try {
    reply.code(201).send(await createProjectFolder(request.params.projectId, "work", request.body ?? {}))
  } catch (error) {
    sendError(reply, error)
  }
})

app.patch("/api/projects/:projectId/files/move", async (request, reply) => {
  try {
    reply.send(await moveProjectEntry(request.params.projectId, request.body ?? {}))
  } catch (error) {
    sendError(reply, error)
  }
})

function withTaskErrorBoundary(operation) {
  return async (request, reply) => {
    try {
      await operation(request, reply)
    } catch (error) {
      sendError(reply, error)
    }
  }
}

app.post("/api/projects/:projectId/tasks", withTaskErrorBoundary(createProjectTaskLegacy))
app.post("/api/projects/:projectId/plan", withTaskErrorBoundary(createProjectTaskLegacy))

app.get("/api/projects/:projectId/tasks", withTaskErrorBoundary(async (request, reply) => {
  const result = await listTasks(request.params.projectId, request.query)
  reply.send(Array.isArray(result) ? { items: result } : result)
}))
app.get("/api/projects/:projectId/tasks/content", withTaskErrorBoundary(async (request, reply) => {
  reply.send(await readTask(request.params.projectId, String(request.query.path ?? "")))
}))
app.post("/api/projects/:projectId/tasks/comments", withTaskErrorBoundary(async (request, reply) => {
  reply.code(201).send(await appendTaskComment(
    request.params.projectId, String(request.query.path ?? ""), { ...request.body, ...requestAttribution(request) }
  ))
}))
app.patch("/api/projects/:projectId/tasks/order", withTaskErrorBoundary(async (request, reply) => {
  reply.send({ items: await reorderTasks(request.params.projectId, request.body ?? {}) })
}))

app.patch("/api/projects/:projectId/tasks/readme", withTaskErrorBoundary(updateProjectTaskReadmeLegacy))
app.patch("/api/projects/:projectId/plan/readme", withTaskErrorBoundary(updateProjectTaskReadmeLegacy))

app.patch("/api/projects/:projectId/tasks/content", withTaskErrorBoundary(updateProjectTaskLegacyContent))
app.patch("/api/projects/:projectId/plan/content", withTaskErrorBoundary(updateProjectTaskLegacyContent))

app.patch("/api/projects/:projectId/tasks/toggle", withTaskErrorBoundary(updateProjectTaskLegacyToggle))
app.patch("/api/projects/:projectId/plan/toggle", withTaskErrorBoundary(updateProjectTaskLegacyToggle))

app.delete("/api/projects/:projectId/tasks", withTaskErrorBoundary(deleteProjectTaskLegacy))
app.delete("/api/projects/:projectId/plan", withTaskErrorBoundary(deleteProjectTaskLegacy))

app.patch("/api/projects/:projectId/resources", async (request, reply) => {
  try {
    if (typeof request.body?.content === "string") {
      reply.send(
        await updateMarkdownArtifact(
          request.params.projectId,
          String(request.query.path ?? ""),
          request.body
        )
      )
      return
    }

    reply.code(400).send({ error: "Resource filenames are stable" })
  } catch (error) {
    sendError(reply, error)
  }
})

app.patch("/api/projects/:projectId/resources/content", async (request, reply) => {
  try {
    reply.send(
      await updateMarkdownArtifact(
        request.params.projectId,
        String(request.query.path ?? ""),
        request.body ?? {}
      )
    )
  } catch (error) {
    sendError(reply, error)
  }
})

app.patch("/api/projects/:projectId/resources/excalidraw", async (request, reply) => {
  try {
    reply.send(
      await updateExcalidrawArtifact(
        request.params.projectId,
        String(request.query.path ?? ""),
        request.body ?? {}
      )
    )
  } catch (error) {
    sendError(reply, error)
  }
})

app.patch("/api/projects/:projectId/work/content", async (request, reply) => {
  try {
    reply.send(
      await updateGeneratedMarkdown(
        request.params.projectId,
        String(request.query.path ?? ""),
        request.body ?? {}
      )
    )
  } catch (error) {
    sendError(reply, error)
  }
})

app.delete("/api/projects/:projectId/resources", async (request, reply) => {
  try {
    reply.send(await deleteArtifact(request.params.projectId, String(request.query.path ?? ""), requestAttribution(request)))
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/projects/:projectId/files/raw", async (request, reply) => {
  try {
    const relativePath = String(request.query.path ?? "")
    const file = await readProjectFile(request.params.projectId, relativePath)
    reply.type("text/plain; charset=utf-8").send(file.content)
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/docs/:docId/files/raw", async (request, reply) => {
  try {
    const relativePath = String(request.query.path ?? "")
    const file = await readDocFile(request.params.docId, relativePath)
    reply.type("text/plain; charset=utf-8").send(file.content)
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/projects/:projectId/files/download", async (request, reply) => {
  try {
    const relativePath = String(request.query.path ?? "")
    const stream = await createProjectFileStream(request.params.projectId, relativePath)
    return withDownloadSecurityHeaders(reply, relativePath, isSafeInlinePath(relativePath))
      .type(contentTypeForPath(relativePath))
      .send(stream)
  } catch (error) {
    sendError(reply, error)
  }
})

app.get("/api/docs/:docId/files/download", async (request, reply) => {
  try {
    const relativePath = String(request.query.path ?? "")
    const stream = await createDocFileStream(request.params.docId, relativePath)
    return withDownloadSecurityHeaders(reply, relativePath, isSafeInlinePath(relativePath))
      .type(contentTypeForPath(relativePath))
      .send(stream)
  } catch (error) {
    sendError(reply, error)
  }
})

app.register(fastifyStatic, {
  root: webDist,
  prefix: "/",
})

// Old bookmarks open the app home after removal of the Planning/Gantt UI.
app.get("/planning", async (_request, reply) => reply.redirect("/"))

app.setNotFoundHandler((request, reply) => {
  if (request.url.startsWith("/api/")) {
    reply.code(404).send({ error: "Not found" })
    return
  }

  reply.sendFile("index.html")
})

if (process.env.NODE_ENV !== "test") {
  await app.listen({ port, host })
}
