import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, expect, it, vi } from "vitest"

import { ThemeProvider, useTheme } from "./theme-provider"

afterEach(() => vi.unstubAllGlobals())

function ThemeValue() {
  return <output>{useTheme().theme}</output>
}

it("renders with the default theme when storage access is denied", () => {
  vi.stubGlobal("localStorage", { getItem: () => { throw new Error("Access denied") } })
  expect(renderToStaticMarkup(<ThemeProvider><ThemeValue /></ThemeProvider>)).toBe("<output>system</output>")
})

it("reads an existing preference and tolerates a rejected write", () => {
  const setItem = vi.fn(() => { throw new Error("Storage quota exceeded") })
  vi.stubGlobal("localStorage", { getItem: () => "light", setItem })

  const Controls = vi.fn(({ theme }: ReturnType<typeof useTheme>) => {
    return <output>{theme}</output>
  })
  function ThemeControls() {
    return <Controls {...useTheme()} />
  }

  expect(renderToStaticMarkup(<ThemeProvider><ThemeControls /></ThemeProvider>)).toBe("<output>light</output>")
  const { setTheme } = Controls.mock.calls[0][0]
  expect(() => setTheme("dark")).not.toThrow()
  expect(setItem).toHaveBeenCalledWith("theme", "dark")
})
