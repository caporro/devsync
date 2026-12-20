import "./env.js"
import fs from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"

const dataRootDir = path.resolve(process.env.DEVSYNC_DATA_ROOT ?? path.join(process.cwd(), "data"))
const systemLogDir = path.join(dataRootDir, "system")
const systemLogFile = path.join(systemLogDir, "events.ndjson")
const DEFAULT_SYSTEM_LOG_LIMIT = 200
const MAX_SYSTEM_LOG_LIMIT = 1000
let lastFormatWarning = ""

function nowIso() {
  return new Date().toISOString()
}

function compact(value) {
  return String(value ?? "").trim() || null
}

function cleanEvent(input = {}) {
  return {
    id: randomUUID(),
    createdAt: nowIso(),
    action: compact(input.action) ?? "write",
    source: compact(input.source) ?? "server",
    actor: compact(input.actor),
    authenticatedBy: compact(input.authenticatedBy),
    projectId: compact(input.projectId),
    target: compact(input.target),
    summary: compact(input.summary),
    metadata: input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata)
      ? input.metadata
      : undefined,
  }
}

export async function appendSystemLogEvent(input = {}) {
  const event = cleanEvent(input)
  await fs.mkdir(systemLogDir, { recursive: true })
  await fs.appendFile(systemLogFile, `${JSON.stringify(event)}\n`, "utf8")
  return event
}

export async function* iterateSystemLogEvents(options = {}) {
  const actionFilter = typeof options.action === "string" ? options.action.trim() : ""
  for (const name of ["actor", "authenticatedBy"]) {
    if (options[name] !== undefined && typeof options[name] !== "string") {
      throw Object.assign(new Error(`${name} must be a string`), { statusCode: 400 })
    }
  }
  const actorFilter = options.actor?.trim() || ""
  const authenticatedByFilter = options.authenticatedBy?.trim() || ""
  const metadataFilter = options.metadata && typeof options.metadata === "object" && !Array.isArray(options.metadata)
    ? options.metadata
    : null

  const isMetadataMatch = (metadata = {}) => {
    if (!metadataFilter) {
      return true
    }

    for (const [key, rawExpected] of Object.entries(metadataFilter)) {
      if (rawExpected == null) continue
      const expected = String(rawExpected).trim()
      if (!expected) continue

      if (metadata == null || String(metadata[key] ?? "") !== expected) {
        return false
      }
    }

    return true
  }

  const matchesAction = (event) => (
    !actionFilter || String(event.action ?? "") === actionFilter
  )

  let file
  try {
    file = await fs.open(systemLogFile, "r")
  } catch (error) {
    if (error.code === "ENOENT") return
    throw error
  }

  let lineNumber = 0
  let firstInvalidLine = 0
  let invalidLines = 0
  try {
    for await (const line of file.readLines({ crlfDelay: Infinity })) {
      lineNumber++
      if (!line) continue
      let event
      try {
        event = JSON.parse(line)
      } catch {
        invalidLines++
        if (firstInvalidLine === 0) firstInvalidLine = lineNumber
        continue
      }
      if (
        event &&
        matchesAction(event) &&
        (!actorFilter || event.actor === actorFilter) &&
        (!authenticatedByFilter || event.authenticatedBy === authenticatedByFilter) &&
        isMetadataMatch(event.metadata)
      ) {
        yield event
      }
    }
    const warning = invalidLines ? `system/events.ndjson: ${invalidLines} invalid JSON line(s), first at line ${firstInvalidLine}` : ""
    if (warning && warning !== lastFormatWarning) {
      process.emitWarning(warning, { code: "DEVSYNC_SYSTEM_LOG_FORMAT" })
    }
    lastFormatWarning = warning
  } finally {
    await file.close()
  }
}

export async function listSystemLogEvents(options = {}) {
  const limit = Math.ceil(Math.max(
    1,
    Math.min(Number(options.limit ?? DEFAULT_SYSTEM_LOG_LIMIT) || DEFAULT_SYSTEM_LOG_LIMIT, MAX_SYSTEM_LOG_LIMIT)
  ))
  const events = []
  for await (const event of iterateSystemLogEvents(options)) {
    events.push(event)
    if (options.unbounded !== true && events.length > limit) events.shift()
  }
  return {
    path: path.relative(dataRootDir, systemLogFile).split(path.sep).join("/"),
    items: events.reverse(),
  }
}
