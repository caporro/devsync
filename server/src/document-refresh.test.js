import assert from "node:assert/strict"
import { test } from "node:test"
import { startDocumentIndexRefresh } from "./document-index.js"

test("periodic index refresh skips outstanding scans and resumes after failure", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] })
  let rejectScan
  let attempts = 0
  const errors = []
  const stop = startDocumentIndexRefresh({
    reconcile() {
      attempts += 1
      return new Promise((_resolve, reject) => { rejectScan = reject })
    },
  }, (error) => errors.push(error))
  t.mock.timers.tick(30_000)
  t.mock.timers.tick(30_000)
  t.mock.timers.tick(30_000)
  assert.equal(attempts, 1)
  const failure = new Error("scan interrupted")
  rejectScan(failure)
  await Promise.resolve()
  assert.deepEqual(errors, [failure])
  t.mock.timers.tick(30_000)
  assert.equal(attempts, 2)
  stop()
  rejectScan(failure)
  await Promise.resolve()
  t.mock.timers.tick(30_000)
  assert.equal(attempts, 2)
})
