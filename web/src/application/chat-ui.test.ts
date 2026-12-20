import { expect, it } from "vitest"

import { resolveSelectedThreadId } from "./chat-ui"

const threads = [{ id: "first" }, { id: "linked" }]

it("keeps a deep-linked thread while waiting for the list and after it loads", () => {
  const currentId = resolveSelectedThreadId("linked", undefined)
  expect(currentId).toBe("linked")
  expect(resolveSelectedThreadId(currentId, threads)).toBe("linked")
})

it("selects the first available thread when the loaded list lacks the selection", () => {
  expect(resolveSelectedThreadId(null, threads)).toBe("first")
  expect(resolveSelectedThreadId("missing", threads)).toBe("first")
  expect(resolveSelectedThreadId("missing", [])).toBeNull()
})
