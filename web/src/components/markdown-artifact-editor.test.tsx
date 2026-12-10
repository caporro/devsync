import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"

import { MarkdownArtifactEditor } from "./markdown-artifact-editor"

vi.mock("./crepe-markdown-editor", () => ({
  CrepeMarkdownEditor: ({ initialValue }: { initialValue: string }) => <article>{initialValue}</article>,
}))

const timestamp = "2025-06-10T12:00:00Z"
const formattedDate = new Intl.DateTimeFormat("it-IT", { dateStyle: "medium", timeStyle: "short" }).format(new Date(timestamp))

it.each([
  ["creator: Marina", "Marina"],
  ["created: ", ""],
  ["created: sconosciuta", "sconosciuta"],
  [`created: ${timestamp}`, formattedDate],
])("renders the document body and metadata for %s", (metadata, expected) => {
  const html = renderToStaticMarkup(
    <MarkdownArtifactEditor content={`---\n${metadata}\n---\n\nOriginal body`} isSaving={false}
      path="work/note.md" title="Note" onSave={async (body) => body} />
  )
  expect(html).toContain("<article>Original body</article>")
  if (expected) expect(html).toContain(`<span>${expected}</span>`)
})
