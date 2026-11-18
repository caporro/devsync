import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, expect, it, vi } from "vitest"

import { App } from "./App"
import { ThemeProvider } from "./components/theme-provider"
import { TooltipProvider } from "./components/ui/tooltip"

afterEach(() => vi.unstubAllGlobals())

it.each(["resources/note.md", "resources/scene.excalidraw", "work/report.md", "tasks/task.md"])(
  "offers a retry instead of an editor when reading %s fails",
  async (path) => {
    const location = new URL(`https://example.test/projects/sample/${path}`)
    vi.stubGlobal("window", { location })
    vi.stubGlobal("localStorage", { getItem: () => null })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } })
    const [kind, name] = path.split("/")
    const project = {
      id: "sample", name: "Sample", tags: [], status: "active",
      counts: { resources: 0, work: 0, logs: 0, tasks: 0 },
      activity: { entries: [], files: [] },
      files: { resources: [], work: [], tasks: [], logs: [], [kind]: [{ path, name, kind, tags: [] }] },
      folders: { resources: [], work: [] },
    }
    client.setQueryData(["auth", "me"], { authenticated: true, user: { name: "Tester", email: "tester@example.test" } })
    client.setQueryData(["projects"], { items: [project] })
    client.setQueryData(["project", "sample"], project)
    await expect(client.fetchQuery({
      queryKey: ["project-file", "sample", path],
      queryFn: async () => { throw new Error("Fixture read failed") },
    })).rejects.toThrow("Fixture read failed")

    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <TooltipProvider><App /></TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>
    )
    expect(html).toContain("Fixture read failed")
    expect(html).toContain(">Retry</button>")
    client.clear()
  }
)
