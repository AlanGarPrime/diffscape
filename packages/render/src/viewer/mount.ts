import {
  changedExports,
  computeLinks,
  isChanged,
  mapTitle,
  moduleOf,
  plural,
  reviewOrder,
  reviewSignals,
  touchedModules,
  type DiffHunk,
  type Edge,
  type FileNode,
  type FileStatus,
  type ModuleTouch,
  type PrMap,
  type ReviewGroup,
  type SignalText,
} from "@diffscape/schema";
import { layoutTree, type Layout, type PlacedNode } from "../layout.js";
import type { Theme, ViewData } from "../model.js";
import { buildTree, folderChain, unchangedFolders, type Tree, type TreeFolder } from "../tree.js";
import { STYLES } from "./styles.js";

export { checkPrMap, computeLinks, type FileLinks } from "@diffscape/schema";
export { LoadMapError, loadPrMap, type GitHubSource, type MapSource, type UrlSource } from "../load.js";
export type { Theme, ViewData } from "../model.js";

const SVG_NS = "http://www.w3.org/2000/svg";
/** Above this many files the viewer starts with unchanged folders collapsed. */
const AUTO_COLLAPSE_AT = 40;
const STATUS_ORDER: FileStatus[] = ["added", "modified", "renamed", "deleted", "impacted", "context"];
const STATUS_LABEL: Record<FileStatus, string> = {
  added: "added",
  modified: "modified",
  renamed: "renamed",
  deleted: "deleted",
  impacted: "impacted",
  context: "context",
};
const CHAR_WIDTH = 7.1;
/** Colours for modules (styles.ts: --m1 …); the ones with fewest changes share the grey. */
const MODULE_COLORS = 7;

export interface ChangeMapHandle {
  /** Switches the colours without losing the selection. */
  setTheme(theme: Theme): void;
  destroy(): void;
}

/**
 * Renders an interactive change map into `host` (inside a shadow root, so styles stay
 * isolated). Works in a standalone page, a browser extension or an embedding app.
 */
export function mountChangeMap(host: HTMLElement, data: ViewData): ChangeMapHandle {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const view = new ChangeMapView(shadow, { ...data, links: data.links ?? computeLinks(data.map) });
  view.render();
  return { setTheme: (theme) => view.setTheme(theme), destroy: () => shadow.replaceChildren() };
}

class ChangeMapView {
  private readonly map: PrMap;
  private readonly hidden = new Set<FileStatus>();
  private collapsed = new Set<string>();
  private selected: string | undefined;
  private hovered: string | undefined;
  private activeGroup: string | undefined;
  private activeModule: string | undefined;
  private readonly modules: ModuleTouch[];
  private readonly signals: SignalText[];
  private readonly groupOf = new Map<string, ReviewGroup>();

  private readonly root: HTMLDivElement;
  private readonly canvas: HTMLDivElement;
  private readonly panel: HTMLElement;
  private readonly chips: HTMLDivElement;
  private svg: SVGSVGElement | undefined;
  private tree!: Tree;
  private layout!: Layout;

  constructor(
    shadow: ShadowRoot,
    private readonly data: ViewData,
  ) {
    this.map = data.map;
    this.modules = touchedModules(this.map);
    this.signals = reviewSignals(this.map);
    for (const group of reviewOrder(this.map)) {
      for (const path of group.files) if (!this.groupOf.has(path)) this.groupOf.set(path, group);
    }
    if (this.map.files.length > AUTO_COLLAPSE_AT) {
      this.collapsed = new Set(unchangedFolders(buildTree(this.map.files).root));
    }

    const style = document.createElement("style");
    style.textContent = STYLES;
    const root = el("div", "pa");
    this.root = root;
    this.setTheme(data.theme ?? "auto");
    const header = el("header", "pa-header");
    this.chips = el("div", "pa-chips");
    this.canvas = el("div", "pa-canvas");
    this.panel = el("aside", "pa-panel");
    const handle = el("div", "pa-resize");
    handle.title = "Drag to resize";
    root.append(header, el("div", "pa-body"));
    root.lastElementChild!.append(this.canvas, handle, this.panel);
    shadow.replaceChildren(style, root);
    this.renderHeader(header);
    enableResize(handle, this.panel);

    this.canvas.addEventListener("click", (event) => {
      if (!(event.target as Element).closest("[data-id]")) {
        this.selected = undefined;
        this.activeGroup = undefined;
        this.activeModule = undefined;
        this.refreshSelection();
      }
    });
  }

  setTheme(theme: Theme): void {
    this.root.dataset["theme"] = theme;
  }

  render(): void {
    this.tree = buildTree(this.map.files, {
      hidden: this.hidden,
      collapsed: this.collapsed,
      rootLabel: this.map.repo.name ?? "/",
    });
    this.layout = layoutTree(this.tree, this.map.edges);
    this.drawMap();
    this.renderChips();
    this.refreshSelection();
  }

  // ---------------------------------------------------------------------------------------
  // Header

  private renderHeader(header: HTMLElement): void {
    header.append(el("h1", "pa-title", this.data.title ?? mapTitle(this.map)));

    const meta = el("div", "pa-meta");
    meta.append(
      text(`${this.map.head.ref ?? "head"} `),
      el("code", undefined, this.map.head.sha.slice(0, 7)),
      text(` compared with ${this.map.base.ref ?? "base"} `),
      el("code", undefined, this.map.base.sha.slice(0, 7)),
      text(` · ${this.map.files.length} files on the map · generated by diffscape ${this.map.tool.version}`),
    );
    header.append(meta);

    const bar = el("div", "pa-bar");
    const actions = el("div", "pa-actions");
    const collapseButton = el("button", "pa-button", "Collapse unchanged");
    collapseButton.addEventListener("click", () => {
      this.collapsed = new Set(unchangedFolders(buildTree(this.map.files, { hidden: this.hidden }).root));
      this.render();
    });
    const expandButton = el("button", "pa-button", "Expand all");
    expandButton.addEventListener("click", () => {
      this.collapsed.clear();
      this.render();
    });
    actions.append(collapseButton, expandButton);
    bar.append(this.chips, actions);
    header.append(bar, legend());
    if (this.modules.length > 0) header.append(this.moduleBar());
  }

  /** One button per module: lights up its files and describes it in the panel. */
  private moduleBar(): HTMLElement {
    const bar = el("div", "pa-chips pa-modules");
    bar.append(el("span", "pa-meta", "Modules"));
    for (const { module, changed, other } of this.modules) {
      const chip = el("button", "pa-chip");
      chip.dataset["module"] = module.id;
      chip.append(this.moduleDot(module.id), text(changed > 0 ? `${module.title} ${changed}` : module.title));
      chip.title = `${plural(changed, "changed file")}, ${other} unchanged on the map`;
      chip.addEventListener("click", () => {
        this.activeModule = this.activeModule === module.id ? undefined : module.id;
        this.activeGroup = undefined;
        this.selected = undefined;
        this.refreshSelection();
      });
      bar.append(chip);
    }
    return bar;
  }

  private moduleDot(id: string): HTMLElement {
    return el("span", `pa-mdot ${this.moduleColor(id)}`);
  }

  private moduleColor(id: string): string {
    const index = this.modules.findIndex((touch) => touch.module.id === id);
    return index >= 0 && index < MODULE_COLORS ? `m${index + 1}` : "m0";
  }

  private renderChips(): void {
    const counts = new Map<FileStatus, number>();
    for (const file of this.map.files) counts.set(file.status, (counts.get(file.status) ?? 0) + 1);
    this.chips.replaceChildren();
    for (const status of STATUS_ORDER) {
      const count = counts.get(status);
      if (!count) continue;
      const toggleable = status === "impacted" || status === "context";
      const chip = el(toggleable ? "button" : "span", "pa-chip");
      chip.append(el("span", `pa-dot ${status}`), text(`${count} ${STATUS_LABEL[status]}`));
      if (toggleable) {
        chip.setAttribute("aria-pressed", String(!this.hidden.has(status)));
        chip.title = `Show or hide ${STATUS_LABEL[status]} files`;
        chip.addEventListener("click", () => {
          if (this.hidden.has(status)) this.hidden.delete(status);
          else this.hidden.add(status);
          this.render();
        });
      }
      this.chips.append(chip);
    }
  }

  // ---------------------------------------------------------------------------------------
  // Map

  private drawMap(): void {
    const { width, height } = this.layout;
    const svg = svgEl("svg", { class: "pa-map", width, height, viewBox: `0 0 ${width} ${height}`, role: "img" });
    svg.setAttribute("aria-label", "Change map: file tree with dependency arcs");
    svg.append(markers());

    const connectors = svgEl("g", {});
    for (const connector of this.layout.connectors) {
      connectors.append(svgEl("path", { class: "connector", d: connector.d }));
    }
    const arcs = svgEl("g", {});
    for (const arc of this.layout.arcs) {
      const classes = ["arc", arc.change ?? "", arc.typeOnly ? "type-only" : ""].filter(Boolean).join(" ");
      const path = svgEl("path", {
        class: classes,
        d: arc.d,
        "marker-end": `url(#pa-mk-${arc.change ?? "default"})`,
        "data-from": arc.from,
        "data-to": arc.to,
      });
      path.append(svgTitle(arcTitle(arc.edges)));
      arcs.append(path);
    }
    const nodes = svgEl("g", {});
    for (const node of this.layout.nodes) nodes.append(this.drawNode(node));
    svg.append(connectors, arcs, nodes);

    svg.addEventListener("mouseover", (event) => {
      const id = (event.target as Element).closest("[data-id]")?.getAttribute("data-id") ?? undefined;
      if (id !== this.hovered) {
        this.hovered = id;
        this.applyFocus();
      }
    });
    svg.addEventListener("mouseleave", () => {
      this.hovered = undefined;
      this.applyFocus();
    });
    svg.addEventListener("click", (event) => {
      const target = (event.target as Element).closest("[data-id]");
      if (!target) return;
      const node = this.layout.byId.get(target.getAttribute("data-id") ?? "");
      if (!node) return;
      if (node.item.kind === "folder") {
        if (node.item.collapsed) {
          this.collapsed.delete(node.id);
          this.selected = undefined;
        } else if (node.item.depth > 0) {
          this.collapsed.add(node.id);
          this.selected = node.id;
        }
        this.render();
      } else {
        this.selected = node.id;
        this.activeGroup = undefined;
        this.activeModule = undefined;
        this.refreshSelection();
      }
    });

    this.svg = svg;
    this.canvas.replaceChildren(svg);
  }

  private drawNode(node: PlacedNode): SVGGElement {
    const item = node.item;
    const classes = ["node", item.kind];
    if (item.kind === "file") classes.push(`status-${item.file.status}`);
    if (item.kind === "folder" && item.collapsed) classes.push("collapsed");
    const group = svgEl("g", { class: classes.join(" "), "data-id": node.id });
    group.append(svgEl("rect", { class: "box", x: node.x, y: node.y, width: node.width, height: node.height, rx: 5 }));

    let labelX = node.x + 9;
    let rightEdge = node.x + node.width - 8;

    if (item.kind === "file") {
      const file = item.file;
      if (file.module !== undefined) {
        const stripe = { x: node.x + 2, y: node.y + 4, width: 3, height: node.height - 8, rx: 1.5 };
        group.append(svgEl("rect", { class: `stripe ${this.moduleColor(file.module)}`, ...stripe }));
      }
      const reviewGroup = this.groupOf.get(file.path);
      if (reviewGroup) {
        const badge = svgEl("g", { class: "group-badge" });
        badge.append(svgEl("circle", { cx: node.x + 15, cy: node.cy, r: 8 }));
        badge.append(svgText(String(reviewGroup.order), { x: node.x + 15, y: node.cy }));
        group.append(badge);
        labelX = node.x + 28;
      }
      if (file.additions !== undefined || file.deletions !== undefined) {
        const counts = svgEl("text", { x: rightEdge, y: node.cy, "text-anchor": "end" });
        const add = svgEl("tspan", { class: "add" });
        add.textContent = `+${file.additions ?? 0}`;
        const del = svgEl("tspan", { class: "del", dx: 4 });
        del.textContent = `−${file.deletions ?? 0}`;
        counts.append(add, del);
        group.append(counts);
        rightEdge -= (`+${file.additions ?? 0}`.length + `−${file.deletions ?? 0}`.length) * 6.6 + 10;
      }
      if (changedExports(file).length > 0) {
        const api = svgEl("g", { class: "api" });
        api.append(svgEl("rect", { x: rightEdge - 26, y: node.cy - 7, width: 26, height: 14, rx: 4 }));
        api.append(svgText("API", { x: rightEdge - 13, y: node.cy, "text-anchor": "middle" }));
        api.append(svgTitle("The exported API changed: dependants may need review"));
        group.append(api);
        rightEdge -= 32;
      }
      const risk = this.signals.find((signal) => signal.path === file.path && signal.level === "risk");
      if (risk || file.note) {
        const mark = svgEl("g", { class: risk ? "mark risk" : "mark" });
        mark.append(svgEl("circle", { cx: rightEdge - 7, cy: node.cy, r: 7 }), svgText(risk ? "!" : "i", { x: rightEdge - 7, y: node.cy }));
        mark.append(svgTitle(risk ? risk.text : (file.note ?? "")));
        group.append(mark);
        rightEdge -= 20;
      }
      group.append(svgText(fit(item.label, rightEdge - labelX), { class: "label", x: labelX, y: node.cy }));
      group.append(svgTitle(`${fileTitle(file, reviewGroup)}${this.moduleTitle(file)}`));
    } else {
      const total = item.files.length;
      const changed = item.files.filter((file) => isChanged(file.status)).length;
      if (item.collapsed) {
        const hint = `${plural(total, "file")}${changed ? `, ${changed} changed` : ""}`;
        group.append(svgText(hint, { class: "hint", x: rightEdge, y: node.cy, "text-anchor": "end" }));
        rightEdge -= hint.length * 6.4 + 10;
      }
      group.append(svgText(fit(`${item.collapsed ? "▸ " : ""}${item.label}`, rightEdge - labelX), {
        class: "label",
        x: labelX,
        y: node.cy,
      }));
      const action = item.collapsed ? "click to expand" : item.depth > 0 ? "click to collapse" : "";
      group.append(svgTitle(`${item.id || item.label} — ${plural(total, "file")}, ${changed} changed${action ? ` · ${action}` : ""}`));
    }
    return group;
  }

  // ---------------------------------------------------------------------------------------
  // Selection, focus and the side panel

  private moduleTitle(file: FileNode): string {
    const module = moduleOf(this.map, file);
    return module ? `\nModule: ${module.title}` : "";
  }

  private refreshSelection(): void {
    if (!this.svg) return;
    for (const chip of this.root.querySelectorAll<HTMLElement>("[data-module]")) {
      chip.setAttribute("aria-pressed", String(chip.dataset["module"] === this.activeModule));
    }
    for (const node of this.svg.querySelectorAll(".node")) {
      node.classList.toggle("selected", node.getAttribute("data-id") === this.selected);
    }
    this.applyFocus();
    this.renderPanel();
  }

  private applyFocus(): void {
    const svg = this.svg;
    if (!svg) return;
    const focus = new Set<string>();
    const focusId = this.hovered ?? this.selected;
    if (focusId !== undefined) {
      focus.add(focusId);
    } else if (this.activeGroup !== undefined) {
      const group = this.map.groups.find((candidate) => candidate.id === this.activeGroup);
      for (const path of group?.files ?? []) {
        const leaf = this.tree.leafOf.get(path);
        if (leaf !== undefined) focus.add(leaf);
      }
    } else if (this.activeModule !== undefined) {
      for (const file of this.map.files) {
        const leaf = file.module === this.activeModule ? this.tree.leafOf.get(file.path) : undefined;
        if (leaf !== undefined) focus.add(leaf);
      }
    }

    const highlighted = new Set(focus);
    for (const arc of svg.querySelectorAll<SVGPathElement>(".arc")) {
      const from = arc.getAttribute("data-from") ?? "";
      const to = arc.getAttribute("data-to") ?? "";
      const on = focus.has(from) || focus.has(to);
      arc.classList.toggle("hl", on);
      if (on) {
        highlighted.add(from);
        highlighted.add(to);
      }
    }
    for (const node of svg.querySelectorAll(".node")) {
      node.classList.toggle("hl", highlighted.has(node.getAttribute("data-id") ?? ""));
    }
    svg.classList.toggle("focused", focus.size > 0);
  }

  /** Selects a file from the panel, expanding and un-hiding whatever hides it. */
  private reveal(path: string): void {
    const file = this.map.files.find((candidate) => candidate.path === path);
    if (!file) return;
    this.hidden.delete(file.status);
    for (const folder of folderChain(buildTree(this.map.files).root, path)) this.collapsed.delete(folder);
    this.selected = path;
    this.activeGroup = undefined;
    this.activeModule = undefined;
    this.render();
    this.svg?.querySelector(`[data-id="${CSS.escape(path)}"]`)?.scrollIntoView({ block: "center", inline: "nearest" });
  }

  private renderPanel(): void {
    const panel = this.panel;
    panel.replaceChildren();

    const overview = this.selected === undefined && this.activeModule === undefined && this.activeGroup === undefined;
    if (overview && this.signals.length > 0) panel.append(el("h3", undefined, "Where to look"), this.signalList(this.signals, true));
    if (this.map.groups.length > 0) panel.append(...this.groupsSection());

    const node = this.selected === undefined ? undefined : this.layout.byId.get(this.selected);
    if (node?.item.kind === "file") {
      panel.append(...this.fileDetails(node.item.file));
    } else if (node?.item.kind === "folder") {
      panel.append(...this.folderDetails(node.item));
    } else if (this.activeModule !== undefined) {
      panel.append(...this.moduleDetails(this.activeModule));
    } else {
      if (this.map.summary) panel.prepend(el("h3", undefined, "About this pull request"), el("p", undefined, this.map.summary));
      panel.append(
        el("h3", undefined, "How to read the map"),
        el("p", "pa-hint", "Every changed file sits in the right-hand column under its folders. Arcs are imports: they run from the file that imports to the file it imports."),
        el("p", "pa-hint", "Hover a file to light up its dependencies, click it for details. Click a folder to collapse or expand it."),
        el("p", "pa-hint", "Dashed files did not change but depend on a change. An API badge marks files whose exported functions, components or types changed; “!” marks a likely mistake, “i” a note."),
      );
    }
  }

  private groupsSection(): HTMLElement[] {
    const list = el("ol");
    for (const group of reviewOrder(this.map)) {
      const item = el("li", `pa-group${group.id === this.activeGroup ? " active" : ""}`);
      item.append(text(group.title));
      if (group.risk && group.risk !== "low") item.append(el("span", `pa-tag risk-${group.risk}`, `${group.risk} risk`));
      item.append(el("small", undefined, plural(group.files.length, "file")));
      if (group.id === this.activeGroup) item.append(...this.groupDetails(group));
      item.addEventListener("click", (event) => {
        if (event.target !== item && (event.target as Element).closest("p, ul, .pa-link")) return;
        this.activeGroup = this.activeGroup === group.id ? undefined : group.id;
        this.activeModule = undefined;
        this.selected = undefined;
        this.refreshSelection();
      });
      list.append(item);
    }
    return [el("h3", undefined, "Review order"), list];
  }

  private groupDetails(group: ReviewGroup): HTMLElement[] {
    const parts: HTMLElement[] = [];
    if (group.rationale) parts.push(el("p", undefined, group.rationale));
    if (group.checks?.length) parts.push(el("div", "pa-kind", "Check"), textList(group.checks));
    const files = el("ul");
    for (const path of group.files) {
      const item = el("li");
      item.append(this.fileLink(path));
      const note = this.map.files.find((file) => file.path === path)?.note;
      if (note) item.append(el("small", undefined, note));
      files.append(item);
    }
    parts.push(el("div", "pa-kind", "Files"), files);
    return parts;
  }

  private signalList(signals: readonly SignalText[], withPath: boolean): HTMLElement {
    const list = el("ul", "pa-signals");
    for (const signal of signals) {
      const item = el("li", signal.level);
      if (withPath) item.append(this.fileLink(signal.path));
      item.append(el("div", undefined, signal.text));
      list.append(item);
    }
    return list;
  }

  private moduleDetails(id: string): HTMLElement[] {
    const module = this.map.modules?.find((candidate) => candidate.id === id);
    if (!module) return [];
    const title = el("h2", undefined, module.title);
    title.prepend(this.moduleDot(id), text(" "));
    const parts: HTMLElement[] = [title];
    if (module.description) parts.push(el("p", undefined, module.description));
    if (module.checks?.length) parts.push(el("h3", undefined, "What to check here"), textList(module.checks));
    const files = this.map.files.filter((file) => file.module === id);
    for (const [heading, changed] of [["Changed files", true], ["Unchanged, on the map", false]] as const) {
      const list = el("ul");
      for (const file of files.filter((candidate) => isChanged(candidate.status) === changed)) {
        const item = el("li");
        item.append(this.fileLink(file.path));
        if (changed) item.append(el("span", `pa-tag ${file.status}`, STATUS_LABEL[file.status]));
        list.append(item);
      }
      if (list.childElementCount > 0) parts.push(el("h3", undefined, heading), list);
    }
    return parts;
  }

  private fileDetails(file: FileNode): HTMLElement[] {
    const parts: HTMLElement[] = [];
    const title = el("h2", undefined, basename(file.path));
    title.append(el("span", `pa-tag ${file.status}`, STATUS_LABEL[file.status]));
    parts.push(title, el("div", "pa-path", file.path));
    if (file.previousPath) parts.push(el("p", "pa-hint", `renamed from ${file.previousPath}`));
    if (file.note) parts.push(el("p", "pa-note", file.note));
    const signals = this.signals.filter((signal) => signal.path === file.path);
    if (signals.length > 0) parts.push(this.signalList(signals, false));
    const module = moduleOf(this.map, file);
    if (module) {
      const line = el("p", "pa-module");
      line.append(this.moduleDot(module.id), text(" Module: "));
      line.append(el("strong", undefined, module.title));
      parts.push(line);
      if (module.description) parts.push(el("p", "pa-hint", module.description));
      if (module.checks?.length && isChanged(file.status)) {
        const details = el("details", "pa-checks");
        details.append(el("summary", undefined, `What to check in this module (${module.checks.length})`), textList(module.checks));
        parts.push(details);
      }
    }
    if (file.additions !== undefined || file.deletions !== undefined) {
      parts.push(el("p", undefined, `+${file.additions ?? 0} −${file.deletions ?? 0} lines`));
    }
    if (file.status === "impacted") {
      const hops = file.impactDepth ?? 1;
      parts.push(el("p", "pa-hint", `Unchanged, but depends on a changed file (${hops} ${hops === 1 ? "hop" : "hops"} away).`));
    }
    if (file.status === "context") parts.push(el("p", "pa-hint", "Unchanged; shown because a changed file depends on it."));

    const links = this.data.links?.[file.path];
    if (links?.diff || links?.file) {
      const row = el("div", "pa-links");
      if (links.diff) row.append(anchor(links.diff, "Open diff"));
      if (links.file) row.append(anchor(links.file, "Open file"));
      parts.push(row);
    }

    if (file.usages?.length) {
      parts.push(el("h3", undefined, "Uses changed code"));
      for (const usage of file.usages) {
        const symbol = this.map.files
          .find((candidate) => candidate.path === usage.from)
          ?.symbols?.find((candidate) => candidate.name === usage.symbol);
        const heading = el("div", "pa-usage-head");
        heading.append(el("code", undefined, usage.symbol));
        if (symbol) heading.append(el("span", `pa-tag ${symbol.status}`, symbol.status));
        heading.append(text(" from "), this.fileLink(usage.from));
        parts.push(heading, usageTable(usage.lines, usage.more));
      }
    }

    if (file.symbols?.length) {
      const list = el("ul", "pa-symbols");
      for (const symbol of file.symbols) {
        const item = el("li");
        const label = el("span");
        label.append(el("code", undefined, symbol.name), text(" "), el("span", "pa-kind", symbol.kind));
        label.append(el("span", `pa-tag ${symbol.status}`, symbol.status));
        if (symbol.diff?.hunks.length) {
          // Expandable: how the definition changed (with the private helpers it uses).
          const details = el("details");
          const summary = el("summary");
          summary.append(label);
          details.append(summary, diffTable(symbol.diff.hunks, false));
          if (symbol.diff.truncated) details.append(el("p", "pa-hint", "Shortened; see the file diff."));
          item.append(details);
        } else {
          item.append(label);
        }
        list.append(item);
      }
      parts.push(el("h3", undefined, "Exported symbols"), list);
    }

    if (file.diff) {
      parts.push(el("h3", undefined, "Changes"));
      if (file.diff.binary) {
        parts.push(el("p", "pa-hint", "Binary file."));
      } else if (file.diff.hunks.length === 0 && !file.diff.truncated) {
        parts.push(el("p", "pa-hint", file.previousPath ? "Renamed; the content did not change." : "No text changes."));
      } else {
        if (file.diff.hunks.length) parts.push(diffTable(file.diff.hunks, true));
        if (file.diff.truncated) {
          const note = el("p", "pa-hint", "The diff is shortened to keep the map small. ");
          const full = links?.diff ?? links?.file;
          if (full) note.append(anchor(full, "See it all on the code host"));
          parts.push(note);
        }
      }
    }

    const outgoing = this.map.edges.filter((edge) => edge.from === file.path);
    const incoming = this.map.edges.filter((edge) => edge.to === file.path);
    if (outgoing.length) parts.push(el("h3", undefined, "Depends on"), this.edgeList(outgoing, "to"));
    if (incoming.length) parts.push(el("h3", undefined, "Used by"), this.edgeList(incoming, "from"));
    return parts;
  }

  private folderDetails(folder: TreeFolder): HTMLElement[] {
    const parts: HTMLElement[] = [el("h2", undefined, folder.label), el("div", "pa-path", folder.id)];
    const counts = new Map<FileStatus, number>();
    for (const file of folder.files) counts.set(file.status, (counts.get(file.status) ?? 0) + 1);
    parts.push(
      el(
        "p",
        undefined,
        STATUS_ORDER.filter((status) => counts.has(status))
          .map((status) => `${counts.get(status)} ${STATUS_LABEL[status]}`)
          .join(", "),
      ),
    );
    const list = el("ul");
    for (const file of folder.files) {
      const item = el("li");
      item.append(this.fileLink(file.path), el("span", `pa-tag ${file.status}`, STATUS_LABEL[file.status]));
      list.append(item);
    }
    parts.push(el("h3", undefined, "Files"), list);
    return parts;
  }

  private edgeList(edges: readonly Edge[], side: "from" | "to"): HTMLElement {
    const list = el("ul");
    for (const edge of edges) {
      const item = el("li");
      item.append(this.fileLink(edge[side]));
      if (edge.kind !== "import") item.append(el("span", "pa-kind", ` ${edge.kind}`));
      if (edge.change) item.append(el("span", `pa-tag ${edge.change}`, edge.change === "added" ? "new" : "removed"));
      if (edge.names?.length) item.append(el("div", "pa-kind", edge.names.join(", ")));
      list.append(item);
    }
    return list;
  }

  private fileLink(path: string): HTMLElement {
    const button = el("button", "pa-link", path);
    button.addEventListener("click", () => this.reveal(path));
    return button;
  }
}

// ---------------------------------------------------------------------------------------
// Helpers

/**
 * A diff as a table: old and new line numbers (file diffs only), then the line. Symbol diffs
 * have no meaningful line numbers — they diff the definition text, not the file.
 */
function diffTable(hunks: readonly DiffHunk[], numbers: boolean): HTMLElement {
  const box = el("div", "pa-diff");
  const table = el("table");
  for (const hunk of hunks) {
    const header = el("tr", "hunk");
    const cell = el("td", "code", `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@ ${hunk.section ?? ""}`);
    if (numbers) header.append(el("td", "num"), el("td", "num"));
    header.append(cell);
    table.append(header);

    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    for (const line of hunk.lines) {
      const marker = line[0];
      const row = el("tr", marker === "+" ? "add" : marker === "-" ? "del" : marker === "\\" ? "note" : "ctx");
      if (numbers) {
        const showOld = marker === " " || marker === "-";
        const showNew = marker === " " || marker === "+";
        row.append(el("td", "num", showOld ? String(oldLine) : ""), el("td", "num", showNew ? String(newLine) : ""));
        if (showOld) oldLine++;
        if (showNew) newLine++;
      }
      row.append(el("td", "code", marker === "\\" ? line.slice(1).trim() : line));
      table.append(row);
    }
  }
  box.append(table);
  return box;
}

function usageTable(lines: readonly { line: number; text: string }[], more: number | undefined): HTMLElement {
  const box = el("div", "pa-diff pa-usages");
  const table = el("table");
  for (const { line, text: code } of lines) {
    const row = el("tr", "ctx");
    row.append(el("td", "num", String(line)), el("td", "code", code));
    table.append(row);
  }
  if (more) {
    const row = el("tr", "note");
    row.append(el("td", "num"), el("td", "code", `…and ${plural(more, "more line")}`));
    table.append(row);
  }
  box.append(table);
  return box;
}

/** Lets the user drag the panel's left edge to change its width. */
function enableResize(handle: HTMLElement, panel: HTMLElement): void {
  handle.addEventListener("pointerdown", (start) => {
    start.preventDefault();
    const startX = start.clientX;
    const startWidth = panel.getBoundingClientRect().width;
    handle.setPointerCapture(start.pointerId);
    const move = (event: PointerEvent): void => {
      const width = Math.min(Math.max(startWidth + (startX - event.clientX), 260), 1100);
      panel.style.width = `${width}px`;
    };
    const stop = (): void => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  });
}

function legend(): HTMLElement {
  const box = el("div", "pa-legend");
  const line = (cls: string, label: string): HTMLElement => {
    const item = el("span");
    const icon = svgEl("svg", { width: 22, height: 8 });
    icon.append(svgEl("path", { class: `arc ${cls}`, d: "M1 4H21" }));
    item.append(icon, text(label));
    return item;
  };
  box.append(
    line("", "import"),
    line("type-only", "type-only import"),
    line("added", "new dependency"),
    line("removed", "removed dependency"),
  );
  return box;
}

function markers(): SVGDefsElement {
  const defs = svgEl("defs", {});
  for (const name of ["default", "added", "removed", "mixed"]) {
    const marker = svgEl("marker", {
      id: `pa-mk-${name}`,
      class: `mk-${name}`,
      viewBox: "0 0 10 10",
      refX: 9,
      refY: 5,
      markerWidth: 7,
      markerHeight: 7,
      orient: "auto-start-reverse",
    });
    marker.append(svgEl("path", { d: "M0 0L10 5L0 10z" }));
    defs.append(marker);
  }
  return defs;
}

function fileTitle(file: FileNode, group: ReviewGroup | undefined): string {
  const lines = [`${file.path} (${STATUS_LABEL[file.status]})`];
  if (file.previousPath) lines.push(`renamed from ${file.previousPath}`);
  if (file.symbols?.length) lines.push(file.symbols.map((symbol) => `${symbol.status} ${symbol.name}`).join(", "));
  if (file.usages?.length) {
    lines.push(`uses changed: ${file.usages.map((usage) => `${usage.symbol} (${plural(usage.lines.length + (usage.more ?? 0), "line")})`).join(", ")}`);
  }
  if (group) lines.push(`review group ${group.order}: ${group.title}`);
  return lines.join("\n");
}

function arcTitle(edges: readonly Edge[]): string {
  return edges
    .map((edge) => {
      const change = edge.change ? ` [${edge.change === "added" ? "new" : "removed"}]` : "";
      const names = edge.names?.length ? `: ${edge.names.join(", ")}` : "";
      return `${edge.from} → ${edge.to} (${edge.kind})${change}${names}`;
    })
    .join("\n");
}

function fit(label: string, width: number): string {
  const max = Math.max(4, Math.floor(width / CHAR_WIDTH));
  return label.length <= max ? label : `${label.slice(0, max - 1)}…`;
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, content?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function textList(items: readonly string[]): HTMLElement {
  const list = el("ul");
  for (const item of items) list.append(el("li", undefined, item));
  return list;
}

function text(content: string): Text {
  return document.createTextNode(content);
}

function anchor(href: string, label: string): HTMLAnchorElement {
  const link = el("a", undefined, label);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

function svgText(content: string, attributes: Record<string, string | number>): SVGTextElement {
  const element = svgEl("text", attributes);
  element.textContent = content;
  return element;
}

function svgTitle(content: string): SVGTitleElement {
  const title = svgEl("title", {});
  title.textContent = content;
  return title;
}
