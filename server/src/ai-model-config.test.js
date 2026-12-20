import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"

const root = await fs.mkdtemp(path.join(os.tmpdir(), "devsync-ai-model-config-"))
const sentinel = "openai:fixture-private-value"
const assistantModel = "openai:fixture-assistant"
const agentModel = "bedrock:fixture.model:0"

Object.assign(process.env, {
  NODE_ENV: "test", AUTH_MODE: "none", DEVSYNC_API_TOKEN: "",
  DEVSYNC_DATA_ROOT: root, DEVSYNC_DATA_DIR: "", DEVSYNC_VAULT_NAME: "vault",
  DEVSYNC_WEB_DIST: path.join(root, "web"),
  DEVSYNC_ASSISTANT_MODEL: assistantModel, DEVSYNC_AGENT_MODEL: agentModel,
  MODEL_CONFIG_TEST_PRIVATE: sentinel,
})
await fs.mkdir(process.env.DEVSYNC_WEB_DIST)

const { app } = await import("./index.js")
const { dataDir, vaultDir } = await import("./storage.js")
const { resolveChatModel } = await import("./model-resolver.js")

after(async () => {
  await app.close()
  await fs.rm(root, { recursive: true, force: true })
})

const projectId = "model-project"
const projectDir = path.join(dataDir, projectId)
const definitions = [
  { file: path.join(vaultDir, "assistant.md"), url: "/api/assistant" },
  { file: path.join(projectDir, "assistant.md"), url: `/api/assistant?projectId=${projectId}` },
  { file: path.join(vaultDir, "automations", "model.md"), url: "/api/automations" },
  { file: path.join(projectDir, "automations", "model.md"), url: `/api/automations?projectId=${projectId}` },
]

async function writeDefinition(file, fields) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, `---\n${fields}\n---\nFixture instructions.\n`)
}

for (const { file, url } of definitions) {
  test(`AI definition model validation through ${url}`, async (t) => {
    t.after(() => fs.unlink(file))
    await writeDefinition(file, "model_env: MODEL_CONFIG_TEST_PRIVATE")
    const forbidden = await app.inject({ url })
    assert.equal(forbidden.statusCode, 400)
    assert.match(forbidden.json().message, /model_env must reference/)
    assert.equal(forbidden.body.includes(sentinel), false)

    await writeDefinition(file, "model_env: DEVSYNC_AGENT_MODEL\nmodel: openai:fixture-literal")
    const alias = await app.inject({ url })
    assert.equal(alias.statusCode, 200)
    const model = (response) => response.json().items?.[0]?.model ?? response.json().model
    assert.equal(model(alias), agentModel)

    await writeDefinition(file, "model_env: DEVSYNC_ASSISTANT_MODEL")
    const assistantAlias = await app.inject({ url })
    assert.equal(assistantAlias.statusCode, 200)
    assert.equal(model(assistantAlias), assistantModel)

    await writeDefinition(file, "model: openai-compatible:fixture/model")
    const literal = await app.inject({ url })
    assert.equal(literal.statusCode, 200)
    assert.equal(model(literal), "openai-compatible:fixture/model")
  })
}

test("an allowed variable that is blank falls back to the literal model", async (t) => {
  const { file, url } = definitions[2]
  process.env.DEVSYNC_ASSISTANT_MODEL = " "
  t.after(async () => {
    process.env.DEVSYNC_ASSISTANT_MODEL = assistantModel
    await fs.unlink(file)
  })
  await writeDefinition(file, "model_env: DEVSYNC_ASSISTANT_MODEL\nmodel: openai:fixture-fallback")
  const response = await app.inject({ url })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().items[0].model, "openai:fixture-fallback")
})

test("malformed model settings are rejected without echoing their value", async (t) => {
  const value = "fixture-not-a-model"
  process.env.DEVSYNC_ASSISTANT_MODEL = value
  const { file, url } = definitions[2]
  t.after(async () => {
    process.env.DEVSYNC_ASSISTANT_MODEL = assistantModel
    await fs.unlink(file)
  })
  await writeDefinition(file, "model_env: DEVSYNC_ASSISTANT_MODEL")

  for (const target of [definitions[0].url, url]) {
    const response = await app.inject({ url: target })
    assert.equal(response.statusCode, 400)
    assert.match(response.json().message, /Expected provider:model/)
    assert.equal(response.body.includes(value), false)
  }

  await assert.rejects(resolveChatModel(value), (error) => {
    assert.match(error.message, /Expected provider:model/)
    assert.equal(error.stack.includes(value), false)
    return true
  })
})
