export function readModelEnv(name) {
  if (name == null || name === "") return undefined

  // Definitions are writable vault data. Only these server settings contain model IDs.
  if (name !== "DEVSYNC_AGENT_MODEL" && name !== "DEVSYNC_ASSISTANT_MODEL") {
    throw Object.assign(new Error("model_env must reference DEVSYNC_AGENT_MODEL or DEVSYNC_ASSISTANT_MODEL."), { statusCode: 400 })
  }

  return process.env[name]?.trim() || undefined
}

export function normalizeModelId(value) {
  const model = typeof value === "string" ? value.trim() : ""
  if (!/^[a-z][a-z0-9_-]*:[^\s\p{Cc}]+$/iu.test(model)) {
    throw Object.assign(new Error("Invalid model ID. Expected provider:model."), { statusCode: 400 })
  }
  return model
}
