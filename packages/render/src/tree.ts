import type { FileNode, FileStatus } from "@diffscape/schema";

export interface TreeFolder {
  kind: "folder";
  /** Full path of the folder ("" for the root). Compacted chains use the deepest folder. */
  id: string;
  /** Shown name; compacted chains read "lib/audio/". */
  label: string;
  /** Column of the folder (root = 0). */
  depth: number;
  children: TreeItem[];
  /** A collapsed folder is drawn as a single leaf in the file column. */
  collapsed: boolean;
  /** All visible files under this folder. */
  files: FileNode[];
}

export interface TreeFile {
  kind: "file";
  /** The file path. */
  id: string;
  label: string;
  depth: number;
  file: FileNode;
}

export type TreeItem = TreeFolder | TreeFile;

export interface TreeOptions {
  /** Statuses not drawn at all. */
  hidden?: ReadonlySet<FileStatus>;
  /** Folder ids drawn collapsed. */
  collapsed?: ReadonlySet<string>;
  /** Label of the root when it is not compacted into its only folder. */
  rootLabel?: string;
}

export interface Tree {
  root: TreeFolder;
  /** File path → id of the leaf that shows it (the file, or a collapsed folder above it). */
  leafOf: Map<string, string>;
}

interface RawFolder {
  folders: Map<string, RawFolder>;
  files: FileNode[];
}

/**
 * Builds the visible file tree: folders first, then files, alphabetically; chains of
 * single-child folders are compacted into one node, like compact folders in VS Code.
 */
export function buildTree(files: readonly FileNode[], options: TreeOptions = {}): Tree {
  const hidden = options.hidden ?? new Set<FileStatus>();
  const collapsed = options.collapsed ?? new Set<string>();
  const raw: RawFolder = { folders: new Map(), files: [] };

  for (const file of files) {
    if (hidden.has(file.status)) continue;
    const parts = file.path.split("/");
    let folder = raw;
    for (const part of parts.slice(0, -1)) {
      let next = folder.folders.get(part);
      if (!next) {
        next = { folders: new Map(), files: [] };
        folder.folders.set(part, next);
      }
      folder = next;
    }
    folder.files.push(file);
  }

  const leafOf = new Map<string, string>();

  const convert = (folder: RawFolder, id: string, label: string, depth: number): TreeFolder => {
    // Compact chains: a folder whose only content is one folder merges with it.
    let current = folder;
    let currentId = id;
    let currentLabel = label;
    for (let only = soleFolder(current); only; only = soleFolder(current)) {
      currentId = currentId === "" ? only.name : `${currentId}/${only.name}`;
      currentLabel = `${currentLabel}${only.name}/`;
      current = only.folder;
    }

    const isRoot = depth === 0;
    const node: TreeFolder = {
      kind: "folder",
      id: currentId,
      label: currentLabel !== "" ? currentLabel : (options.rootLabel ?? "/"),
      depth,
      children: [],
      // The root is never collapsed: it would hide the whole map.
      collapsed: !isRoot && collapsed.has(currentId),
      files: [],
    };

    for (const name of [...current.folders.keys()].sort(byName)) {
      const childId = currentId === "" ? name : `${currentId}/${name}`;
      const child = convert(current.folders.get(name)!, childId, `${name}/`, depth + 1);
      node.children.push(child);
      node.files.push(...child.files);
    }
    for (const file of [...current.files].sort((a, b) => byName(basename(a.path), basename(b.path)))) {
      node.children.push({ kind: "file", id: file.path, label: basename(file.path), depth: depth + 1, file });
      node.files.push(file);
    }
    return node;
  };

  const root = convert(raw, "", "", 0);

  const assignLeaves = (folder: TreeFolder, collapsedAncestor: string | undefined): void => {
    const owner = collapsedAncestor ?? (folder.collapsed ? folder.id : undefined);
    for (const child of folder.children) {
      if (child.kind === "file") leafOf.set(child.id, owner ?? child.id);
      else assignLeaves(child, owner);
    }
  };
  assignLeaves(root, undefined);

  return { root, leafOf };
}

/** Folder ids that contain no changed file — candidates for collapsing in big maps. */
export function unchangedFolders(root: TreeFolder): string[] {
  const result: string[] = [];
  const visit = (folder: TreeFolder): void => {
    for (const child of folder.children) {
      if (child.kind !== "folder") continue;
      if (child.files.every((file) => file.status === "impacted" || file.status === "context")) result.push(child.id);
      else visit(child);
    }
  };
  visit(root);
  return result;
}

/** Ids of the folders that contain a path (outermost first). */
export function folderChain(root: TreeFolder, path: string): string[] {
  const chain: string[] = [];
  let folder: TreeFolder | undefined = root;
  while (folder) {
    const next: TreeFolder | undefined = folder.children.find(
      (child): child is TreeFolder => child.kind === "folder" && path.startsWith(`${child.id}/`),
    );
    if (next) chain.push(next.id);
    folder = next;
  }
  return chain;
}

function soleFolder(folder: RawFolder): { name: string; folder: RawFolder } | undefined {
  if (folder.files.length > 0 || folder.folders.size !== 1) return undefined;
  const [name, child] = [...folder.folders.entries()][0]!;
  return { name, folder: child };
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
}
