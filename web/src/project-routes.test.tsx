import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, expect, it, vi } from "vitest"

import { App } from "./App"
import { ThemeProvider } from "./components/theme-provider"
import { TooltipProvider } from "./components/ui/tooltip"

afterEach(() => vi.unstubAllGlobals())

function openProjectRoute(path: string) {
  const location = new URL(`https://example.test/projects/sample/${path}`)
  vi.stubGlobal("window", { location })
  vi.stubGlobal("localStorage", { getItem: () => null })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } })
  const [kind, name] = path.split("/")
  const project = {
    id: "sample", name: "Sample", tags: [], status: "active",
    counts: { resources: 0, work: 0, logs: 0, tasks: 0 },
    activity: { entries: [], files: [] },
    files: { resources: [], work: [], tasks: [], logs: [], ...(name && { [kind]: [{ path, name, kind, tags: [] }] }) },
    folders: { resources: [], work: [] },
  }
  client.setQueryData(["auth", "me"], { authenticated: true, user: { name: "Tester", email: "tester@example.test" } })
  client.setQueryData(["projects"], { items: [project] })
  client.setQueryData(["project", "sample"], project)
  return client
}

function renderApp(client: QueryClient) {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <TooltipProvider><App /></TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

it.each(["resources/note.md", "resources/scene.excalidraw", "work/report.md", "tasks/task.md"])(
  "offers a retry instead of an editor when reading %s fails",
  async (path) => {
    const client = openProjectRoute(path)
    await expect(client.fetchQuery({
      queryKey: ["project-file", "sample", path],
      queryFn: async () => { throw new Error("Fixture read failed") },
    })).rejects.toThrow("Fixture read failed")

    const html = renderApp(client)
    expect(html).toContain("Fixture read failed")
    expect(html).toContain(">Retry</button>")
    client.clear()
  }
)

it.each([
  ["agents", "Send message to assistant"],
  ["activity", "Post to activity log"],
])("gives the %s composer submit button an accessible name", (path, label) => {
  const client = openProjectRoute(path)
  const buttons = renderApp(client).match(/<button\b[^>]*>/g) ?? []
  expect(buttons.filter((button) => button.includes('type="submit"') && button.includes(`aria-label="${label}"`))).toHaveLength(1)
  client.clear()
})
