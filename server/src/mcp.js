import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { createDevsyncMcpServer } from "./mcp-server.js"
import { documentIndex, ensureDataDir } from "./storage.js"
import { startDocumentIndexRefresh } from "./document-index.js"
import "./automation-triggers.js"

await ensureDataDir()
await documentIndex.reconcile()
const stopRefresh = startDocumentIndexRefresh(documentIndex, (error) => console.error("Document index reconciliation failed:", error.message))
const server = createDevsyncMcpServer()
await server.connect(new StdioServerTransport())
const onClose = server.server.onclose
server.server.onclose = () => {
  stopRefresh()
  onClose?.()
  void documentIndex.close().catch((error) => console.error("Document index close failed:", error.message))
}
