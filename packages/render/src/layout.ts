import type { Edge } from "@diffscape/schema";
import type { Tree, TreeFolder, TreeItem } from "./tree.js";

export interface Metrics {
  rowHeight: number;
  boxHeight: number;
  folderWidth: number;
  fileWidth: number;
  columnGap: number;
  margin: number;
  /** Dependency arcs bulge right by min + scale × vertical distance, capped at max. */
  arcMin: number;
  arcScale: number;
  arcMax: number;
}

export const DEFAULT_METRICS: Metrics = {
  rowHeight: 30,
  boxHeight: 22,
  folderWidth: 150,
  fileWidth: 260,
  columnGap: 28,
  margin: 16,
  arcMin: 18,
  arcScale: 0.3,
  arcMax: 260,
};

export interface PlacedNode {
  id: string;
  item: TreeItem;
  /** Top-left corner of the box. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Vertical centre. */
  cy: number;
  /** Drawn in the file column: a file or a collapsed folder. */
  leaf: boolean;
}

/** Tree line from a folder to one of its children. */
export interface Connector {
  from: string;
  to: string;
  d: string;
}

export type ArcChange = "added" | "removed" | "mixed";

/** One dependency arc between two leaves; several edges merge when folders are collapsed. */
export interface Arc {
  from: string;
  to: string;
  edges: Edge[];
  /** `added`/`removed` when every edge was added/removed by the PR; `mixed` when some were. */
  change?: ArcChange;
  /** Only type imports. */
  typeOnly: boolean;
  d: string;
}

export interface Layout {
  nodes: PlacedNode[];
  byId: Map<string, PlacedNode>;
  connectors: Connector[];
  arcs: Arc[];
  width: number;
  height: number;
}

/**
 * Horizontal tree: folders in columns by depth, every leaf in one column on the right, one
 * leaf per row, each folder centred on its children. Dependencies are arcs to the right of
 * the leaf column, so all of their ends sit on one line.
 */
export function layoutTree(tree: Tree, edges: readonly Edge[], metrics: Metrics = DEFAULT_METRICS): Layout {
  const { root, leafOf } = tree;

  let deepestFolder = 0;
  const measure = (folder: TreeFolder): void => {
    deepestFolder = Math.max(deepestFolder, folder.depth);
    for (const child of folder.children) {
      if (child.kind === "folder" && !child.collapsed) measure(child);
    }
  };
  measure(root);

  const column = (depth: number): number => metrics.margin + depth * (metrics.folderWidth + metrics.columnGap);
  const leafX = column(deepestFolder + 1);
  const nodes: PlacedNode[] = [];
  const connectors: Connector[] = [];
  let rows = 0;

  const nextRowCentre = (): number => metrics.margin + rows++ * metrics.rowHeight + metrics.rowHeight / 2;

  const place = (item: TreeItem): PlacedNode => {
    let node: PlacedNode;
    if (item.kind === "file" || item.collapsed) {
      const cy = nextRowCentre();
      node = box(item, leafX, cy, metrics.fileWidth, true);
    } else {
      const children = item.children.map(place);
      const first = children[0];
      const last = children.at(-1);
      const cy = first && last ? (first.cy + last.cy) / 2 : nextRowCentre();
      node = box(item, column(item.depth), cy, metrics.folderWidth, false);
      for (const child of children) {
        const startX = node.x + node.width;
        const elbowX = startX + metrics.columnGap / 2;
        connectors.push({
          from: node.id,
          to: child.id,
          d: `M${r(startX)} ${r(node.cy)}H${r(elbowX)}V${r(child.cy)}H${r(child.x)}`,
        });
      }
    }
    nodes.push(node);
    return node;
  };

  const box = (item: TreeItem, x: number, cy: number, width: number, leaf: boolean): PlacedNode => ({
    id: item.id,
    item,
    x,
    y: cy - metrics.boxHeight / 2,
    width,
    height: metrics.boxHeight,
    cy,
    leaf,
  });

  place(root);
  const byId = new Map(nodes.map((node) => [node.id, node]));

  const grouped = new Map<string, { from: string; to: string; edges: Edge[] }>();
  for (const edge of edges) {
    const from = leafOf.get(edge.from);
    const to = leafOf.get(edge.to);
    if (from === undefined || to === undefined || from === to) continue;
    const key = `${from}\0${to}`;
    const entry = grouped.get(key);
    if (entry) entry.edges.push(edge);
    else grouped.set(key, { from, to, edges: [edge] });
  }

  const arcX = leafX + metrics.fileWidth;
  let widest = 0;
  const arcs: Arc[] = [];
  for (const { from, to, edges: list } of grouped.values()) {
    const source = byId.get(from);
    const target = byId.get(to);
    if (!source || !target) continue;
    const y1 = source.cy - 3;
    const y2 = target.cy + 3;
    const bulge = Math.min(metrics.arcMax, metrics.arcMin + Math.abs(target.cy - source.cy) * metrics.arcScale);
    widest = Math.max(widest, bulge);
    const arc: Arc = {
      from,
      to,
      edges: list,
      typeOnly: list.every((edge) => edge.kind === "type-import"),
      d: `M${r(arcX)} ${r(y1)}C${r(arcX + bulge)} ${r(y1)} ${r(arcX + bulge)} ${r(y2)} ${r(arcX + 4)} ${r(y2)}`,
    };
    const change = arcChange(list);
    if (change) arc.change = change;
    arcs.push(arc);
  }
  // Long arcs first, so short ones are drawn on top.
  arcs.sort((a, b) => Math.abs(byId.get(b.to)!.cy - byId.get(b.from)!.cy) - Math.abs(byId.get(a.to)!.cy - byId.get(a.from)!.cy));

  return {
    nodes,
    byId,
    connectors,
    arcs,
    // A cubic curve reaches 3/4 of its control-point offset.
    width: Math.ceil(arcX + widest * 0.75 + 12 + metrics.margin),
    height: Math.ceil(metrics.margin * 2 + rows * metrics.rowHeight),
  };
}

function arcChange(edges: readonly Edge[]): Arc["change"] {
  const added = edges.some((edge) => edge.change === "added");
  const removed = edges.some((edge) => edge.change === "removed");
  const unchanged = edges.some((edge) => edge.change === undefined);
  if (added && !removed && !unchanged) return "added";
  if (removed && !added && !unchanged) return "removed";
  if (added || removed) return "mixed";
  return undefined;
}

function r(value: number): number {
  return Math.round(value * 10) / 10;
}
