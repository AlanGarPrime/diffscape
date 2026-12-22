// @vitest-environment happy-dom
import type { PrMap } from "@diffscape/schema";
import { StrictMode, act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChangeMap, usePrMap, type MapSource } from "./index.js";

const map: PrMap = {
  schema: 1,
  tool: { name: "diffscape", version: "test" },
  repo: { provider: "github", owner: "acme", name: "app" },
  pr: { number: 7 },
  base: { ref: "main", sha: "b".repeat(40) },
  head: { ref: "feature", sha: "a".repeat(40) },
  generatedAt: "2026-12-22T00:00:00.000Z",
  files: [{ path: "src/engine.ts", status: "modified", additions: 1, deletions: 0 }],
  edges: [],
  groups: [],
};

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = async (node: ReactNode): Promise<void> => {
  await act(async () => root.render(createElement(StrictMode, null, node)));
};
const shadow = (): ShadowRoot => container.querySelector("div")!.shadowRoot!;

describe("ChangeMap", () => {
  it("draws the map once in strict mode, with links to the host", async () => {
    await render(createElement(ChangeMap, { map, title: "Review" }));
    expect(shadow().querySelectorAll(".pa")).toHaveLength(1);
    expect(shadow().querySelector(".pa-title")!.textContent).toBe("Review");
    shadow().querySelector('[data-id="src/engine.ts"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const hrefs = [...shadow().querySelectorAll("a")].map((link) => link.getAttribute("href"));
    expect(hrefs.some((href) => href?.startsWith("https://github.com/acme/app/pull/7/files#diff-"))).toBe(true);
  });

  it("lights up a module's files and describes it", async () => {
    const files: PrMap["files"] = [
      { path: "src/engine.ts", status: "modified", module: "engine" },
      { path: "src/ui.ts", status: "impacted", module: "ui" },
    ];
    await render(createElement(ChangeMap, { map: { ...map, files, modules: [{ id: "engine", title: "Audio <engine>", description: "Owns it." }, { id: "ui", title: "UI" }] } }));
    const chip = shadow().querySelector<HTMLElement>('[data-module="engine"]')!;
    expect(chip.textContent).toBe("Audio <engine> 1");
    const lit = (): (string | null)[] => [...shadow().querySelectorAll(".node.file.hl")].map((node) => node.getAttribute("data-id"));
    chip.click();
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(lit()).toEqual(["src/engine.ts"]);
    expect(shadow().querySelector(".pa-panel")!.textContent).toContain("Owns it.");
    chip.click();
    expect(lit()).toEqual([]);
  });

  it("shows signals, risk, checks and notes", async () => {
    const files: PrMap["files"] = [{ path: "src/engine.ts", status: "modified", note: "Mind the order.", module: "engine" }];
    const rich: PrMap = {
      ...map,
      files,
      groups: [{ id: "g", title: "Engine", files: ["src/engine.ts"], order: 1, risk: "high", checks: ["Nodes are reused"] }],
      signals: [{ kind: "removed-export-used", path: "src/engine.ts", symbol: "stop", users: ["src/ui.ts"] }],
      modules: [{ id: "engine", title: "Engine", checks: ["One context"] }],
    };
    await render(createElement(ChangeMap, { map: rich }));
    const panel = shadow().querySelector(".pa-panel")!;
    expect(panel.textContent).toContain("stop was removed, but 1 file still uses it: src/ui.ts");
    expect(panel.querySelector(".risk-high")!.textContent).toBe("high risk");
    expect(shadow().querySelector(".mark.risk")).not.toBeNull();
    panel.querySelector<HTMLElement>(".pa-group")!.click();
    expect(panel.textContent).toContain("Nodes are reused");
    // A click on the text of the open group keeps it open.
    panel.querySelector<HTMLElement>(".pa-group ul li")!.click();
    expect(panel.textContent).toContain("Nodes are reused");
    panel.querySelector<HTMLElement>(".pa-group .pa-link")!.click();
    expect(panel.textContent).toContain("Mind the order.");
    expect(panel.textContent).toContain("One context");
  });

  it("switches the theme without redrawing", async () => {
    await render(createElement(ChangeMap, { map }));
    const drawn = shadow().querySelector<HTMLElement>(".pa")!;
    expect(drawn.dataset["theme"]).toBe("auto");
    await render(createElement(ChangeMap, { map, theme: "dark" }));
    expect(shadow().querySelector(".pa")).toBe(drawn);
    expect(drawn.dataset["theme"]).toBe("dark");
  });
});

describe("usePrMap", () => {
  function Probe({ source }: { source: MapSource }): ReactNode {
    const state = usePrMap(source);
    return createElement("p", { onClick: state.reload }, state.status === "error" ? state.error.message : (state.map?.pr?.number ?? state.status));
  }

  it("loads from the data branch, once per source, and again on reload", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const fake = (async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
      return new Response(JSON.stringify(map));
    }) as typeof fetch;
    // A new source object on every render, as in real components.
    const node = (): ReactNode => createElement(Probe, { source: { owner: "acme", repo: "app", number: 7, token: "t", fetch: fake } });
    await render(node());
    expect(container.textContent).toBe("7");
    expect(calls[0]).toEqual({ url: "https://api.github.com/repos/acme/app/contents/prs/7.json?ref=diffscape-data", auth: "Bearer t" });
    const before = calls.length;
    await render(node());
    expect(calls).toHaveLength(before);
    await act(async () => container.querySelector("p")!.click());
    expect(calls).toHaveLength(before + 1);
  });

  it("reports a missing map and one of another schema", async () => {
    const answer = (response: () => Response): typeof fetch => (async () => response()) as typeof fetch;
    await render(createElement(Probe, { source: { url: "/a", fetch: answer(() => new Response("", { status: 404 })) } }));
    expect(container.textContent).toBe("No change map found for this pull request");
    await render(createElement(Probe, { source: { url: "/b", fetch: answer(() => new Response(JSON.stringify({ ...map, schema: 2 }))) } }));
    expect(container.textContent).toBe("Change map schema 2 is not supported, expected 1");
  });
});
