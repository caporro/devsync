import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import test from "node:test"
import { createAuth, createPasswordHash } from "../server/src/auth.js"

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex")

test("restore the complete data root and reconcile credentials before reopening it", async (t) => {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), "devsync-restore-"))
  t.after(() => fs.rm(staging, { recursive: true, force: true }))
  const mount = path.join(staging, "data")
  const email = "fixture@example.invalid"
  const password = randomBytes(16).toString("hex")
  const configFile = path.join(staging, "deployment-secrets.json")
  await fs.writeFile(configFile, JSON.stringify({
    AUTH_MODE: "password", AUTH_USERS: `${email}|Fixture|${await createPasswordHash(password)}`,
    AUTH_SESSION_SECRET: randomBytes(32).toString("hex"),
  }), { mode: 0o600 })
  Object.assign(process.env, JSON.parse(await fs.readFile(configFile)), {
    DEVSYNC_DATA_ROOT: mount, DEVSYNC_VAULT_NAME: "fixture", DEVSYNC_DATA_DIR: "",
  })
  const storage = await import("../server/src/storage.js")
  const chat = await import("../server/src/agent-store.js")
  const tokens = await import("../server/src/mcp-tokens.js")
  const inbox = await import("../server/src/mentions.js")
  const user = { email, name: "Fixture" }
  const { id: projectId } = await storage.createProject({ name: "sample" })
  const doc = await storage.createDocument({ projectId, title: "Sample", content: "Needle" })
  const task = await storage.createTask(projectId, { title: "Sample task", owner: email })
  const { comment } = await storage.appendTaskComment(projectId, task.path, { author: email, content: "Check the restore" })
  const userKey = chat.hashThreadUserKey(email)
  const thread = await chat.createAgentThread({ projectId }, { userKey, userEmail: email })
  const bytes = Buffer.from([0, 255, 42])
  const file = await chat.saveAgentThreadAttachment(thread.id, { filename: "sample.bin", file: Readable.from([bytes]) }, userKey)
  await chat.appendAgentMessage(thread.id, { role: "user", content: "Inspect this", attachmentIds: [file.id] }, userKey)
  const token = await tokens.createMcpTokenForUser(user)
  const inboxState = await inbox.markInboxRead(user)
  await storage.documentIndex.close()

  const archive = path.join(staging, "data.tar")
  execFileSync("tar", ["-cpf", archive, "-C", mount, "."])
  await tokens.deleteMcpTokenForUser(user, token.item.id)
  const original = path.join(staging, "original")
  await fs.rename(mount, original)
  await fs.mkdir(mount)
  execFileSync("tar", ["-xpf", archive, "-C", mount])
  // Recover the deployment configuration separately from the archived data.
  Object.assign(process.env, JSON.parse(await fs.readFile(configFile)))
  const auth = createAuth()
  assert.equal((await auth.login(email, password)).email, email)
  assert.deepEqual(await inbox.readInboxState(inbox.userInboxId(user)), inboxState)
  assert.equal(sha256(await fs.readFile(path.join(mount, "system/events.ndjson"))),
    sha256(await fs.readFile(path.join(original, "system/events.ndjson"))))

  // Rebuild from Markdown alone. The original cache is kept outside the restored mount.
  await fs.rename(path.join(storage.vaultDir, ".devsync"), path.join(staging, "restored-cache"))
  await storage.documentIndex.rebuild()
  try {
    const restoredDoc = await storage.readDocument({ ref: doc.id })
    assert.equal(restoredDoc.path, doc.path)
    assert.equal(sha256(restoredDoc.content), sha256(doc.content))
    assert.equal((await storage.searchFiles({ query: "Needle" }))[0].id, doc.id)
    const restoredTask = await storage.readTask(projectId, task.path)
    assert.equal(restoredTask.owner, email)
    assert.deepEqual(restoredTask.comments, [comment])
    const { messages } = await chat.getAgentThread(thread.id, userKey)
    assert.equal(messages[0].content, "Inspect this")
    assert.equal(messages[0].attachments[0].id, file.id)
    const recoveredFile = await chat.readAgentThreadAttachment(thread.id, file.id, userKey)
    assert.equal(sha256(await recoveredFile.buffer()), sha256(bytes))
  } finally {
    await storage.documentIndex.close()
  }

  // A revocation after the snapshot disappears until the current registry is restored.
  assert.deepEqual((await tokens.listMcpTokensForUser(user)).map((item) => item.id), [token.item.id])
  const registry = path.join("auth", "fixture", "mcp-tokens.json")
  await fs.copyFile(path.join(original, registry), path.join(mount, registry))
  assert.equal(await tokens.verifyMcpToken(token.token, auth.hasUser), null)
})
