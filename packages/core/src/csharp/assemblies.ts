import { posix } from "node:path";
import type { Snapshot } from "../snapshot.js";
import type { Using } from "./declarations.js";
import { isProjectFile, readProjects } from "./projects.js";

/** Unity assembly definitions, references to them, and the .meta files that hold their ids. */
const ASSEMBLY_FILE = /\.(asmdef|asmref)$/;

export function isAssemblyFile(path: string): boolean {
  return ASSEMBLY_FILE.test(path) || path.endsWith(".asmdef.meta") || isProjectFile(path);
}

/**
 * Code outside every .asmdef and project. In Unity it is compiled last, into Assembly-CSharp;
 * next to .NET projects it is shared code that some project includes.
 */
const DEFAULT = "";

interface Assembly {
  references: ReadonlySet<string>;
  /** Assembly-CSharp sees every assembly that does not opt out. */
  autoReferenced: boolean;
  /** Can also use code outside every assembly. */
  seesDefault?: boolean;
  /** Its references are not fully known. */
  open?: boolean;
}

/**
 * Which files are compiled together, and which assemblies they can use. Unity projects say it
 * with .asmdef files (their .csproj files are generated and usually not in git), .NET projects
 * with .csproj files. A repository without either is one assembly.
 */
export class Assemblies {
  private readonly byName = new Map<string, Assembly>();
  private readonly byFolder = new Map<string, string>();
  /** Namespaces a project file opens for all its code. */
  readonly usings = new Map<string, readonly Using[]>();

  constructor(snapshot: Snapshot) {
    const definitions = new Map<string, Record<string, unknown>>();
    const nameByGuid = new Map<string, string>();
    for (const [path, text] of snapshot.contents) {
      if (!ASSEMBLY_FILE.test(path)) continue;
      const json = parseJson(text);
      if (json) definitions.set(path, json);
      const guid = /^guid:\s*(\w+)/m.exec(snapshot.contents.get(`${path}.meta`) ?? "")?.[1];
      if (guid && typeof json?.["name"] === "string") nameByGuid.set(guid, json["name"]);
    }
    /** References are names, or `GUID:…` of the .asmdef file. */
    const nameOf = (reference: unknown): string | undefined => {
      if (typeof reference !== "string") return undefined;
      return /^GUID:/i.test(reference) ? nameByGuid.get(reference.slice(5)) : reference;
    };
    for (const [path, json] of definitions) {
      const isDefinition = path.endsWith(".asmdef");
      const name = isDefinition ? nameOf(json["name"]) : nameOf(json["reference"]);
      if (!name) continue;
      this.byFolder.set(posix.dirname(path), name);
      if (!isDefinition) continue;
      const references = Array.isArray(json["references"]) ? json["references"] : [];
      this.byName.set(name, {
        references: new Set(references.map(nameOf).filter((item) => item !== undefined)),
        autoReferenced: json["autoReferenced"] !== false,
      });
    }
    this.addProjects(snapshot);
  }

  private addProjects(snapshot: Snapshot): void {
    const projects = readProjects(snapshot).filter(({ folder }) => !this.byFolder.has(folder));
    const nameOf = (folder: string): string => `project:${folder}`;
    for (const { folder } of projects) this.byFolder.set(folder, nameOf(folder));

    const direct = new Map<string, Set<string>>();
    for (const { folder, references } of projects) {
      const names = new Set<string>();
      for (const path of references) {
        const target = isProjectFile(path) ? posix.dirname(path) : path;
        names.add(this.assemblyIn(target));
        // Files taken from a whole tree may come from several assemblies.
        if (target === path) for (const [inner, name] of this.byFolder) if (inner.startsWith(`${path}/`)) names.add(name);
      }
      direct.set(nameOf(folder), names);
    }
    for (const { folder, usings, open } of projects) {
      // A project also sees what its references refer to.
      const references = new Set<string>();
      const pending = [nameOf(folder)];
      for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
        if (references.has(name)) continue;
        references.add(name);
        pending.push(...(direct.get(name) ?? []));
      }
      this.byName.set(nameOf(folder), { references, autoReferenced: true, seesDefault: true, open });
      if (usings.length > 0) this.usings.set(nameOf(folder), usings);
    }
  }

  /** The assembly a file belongs to: the nearest definition in its folder or above. */
  assemblyOf(path: string): string {
    return this.assemblyIn(posix.dirname(path));
  }

  private assemblyIn(start: string): string {
    for (let folder = start; ; folder = posix.dirname(folder)) {
      const name = this.byFolder.get(folder);
      if (name !== undefined) return name;
      if (folder === "." || folder === "/") return DEFAULT;
    }
  }

  canUse(from: string, to: string): boolean {
    if (from === to) return true;
    if (from === DEFAULT) return this.byName.get(to)?.autoReferenced ?? true;
    const own = this.byName.get(from);
    return !own || own.references.has(to) || own.open === true || (to === DEFAULT && own.seesDefault === true);
  }
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
