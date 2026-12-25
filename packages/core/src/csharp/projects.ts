import { posix } from "node:path";
import type { Snapshot } from "../snapshot.js";
import type { Using } from "./declarations.js";

/** What the .csproj files of one folder say about its code. */
export interface DotnetProject {
  folder: string;
  /** Repository paths whose code it can use: project files, and folders it compiles files from. */
  references: string[];
  /** `<Using Include="Shop.Domain" />`: a `global using` written in the project file. */
  usings: Using[];
  /** Some reference could not be worked out, so nothing may be ruled out. */
  open: boolean;
}

const PROJECT_FILE = /\.csproj$/i;
/** Files projects share their settings through; `Directory.Build.*` applies without an import. */
const SHARED_FILE = /\.(props|targets|projitems)$/i;
/** Namespaces the .NET SDK opens in every file when a project has `ImplicitUsings` on. */
const BASE_USINGS = ["System", "System.Collections.Generic", "System.IO", "System.Linq", "System.Net.Http", "System.Threading", "System.Threading.Tasks"];
const HOST_USINGS = ["Configuration", "DependencyInjection", "Hosting", "Logging"].map((name) => `Microsoft.Extensions.${name}`);
const WEB_USINGS = ["System.Net.Http.Json", ...["Builder", "Hosting", "Http", "Routing"].map((name) => `Microsoft.AspNetCore.${name}`)];
const ITEM = /<(ProjectReference|PackageReference|Reference|Using|Compile|Import)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

export function isProjectFile(path: string): boolean {
  return PROJECT_FILE.test(path) || SHARED_FILE.test(path);
}

/**
 * Reads .NET project files without MSBuild: the items as written, conditions ignored. The
 * project files Unity generates next to `Assets` describe no folder and are left out.
 */
export function readProjects(snapshot: Snapshot): DotnetProject[] {
  const files = new ProjectFiles(snapshot);
  const byFolder = new Map<string, DotnetProject>();
  for (const path of files.projects) {
    const folder = posix.dirname(path);
    if (snapshot.files.has(posix.join(folder, "ProjectSettings/ProjectVersion.txt"))) continue;
    let project = byFolder.get(folder);
    if (!project) byFolder.set(folder, (project = { folder, references: [], usings: [], open: false }));
    files.read(path, project);
  }
  return [...byFolder.values()];
}

/** What the files of one project say together. */
interface Settings {
  sdks: string[];
  implicitUsings: boolean;
  /** `<Using Remove="System.IO" />`. */
  removed: Set<string>;
}

class ProjectFiles {
  readonly projects: string[] = [];
  /** Paths in project files come from Windows, where case does not count. */
  private readonly paths = new Map<string, string>();
  /** Projects by file name, assembly name and package id. */
  private readonly named = new Map<string, Set<string>>();

  constructor(private readonly snapshot: Snapshot) {
    for (const [path, text] of snapshot.contents) {
      if (!isProjectFile(path)) continue;
      this.paths.set(path.toLowerCase(), path);
      if (!PROJECT_FILE.test(path)) continue;
      this.projects.push(path);
      const names = [posix.basename(path).replace(PROJECT_FILE, "")];
      for (const [, name] of text.matchAll(/<(?:AssemblyName|PackageId)>\s*([^<$\s]+)\s*</g)) names.push(name!);
      for (const name of names) {
        const key = name.toLowerCase();
        this.named.set(key, (this.named.get(key) ?? new Set()).add(path));
      }
    }
  }

  read(path: string, project: DotnetProject): void {
    const seen = new Set<string>();
    const settings: Settings = { sdks: [], implicitUsings: false, removed: new Set() };
    for (const file of [this.nearest("Directory.Build.props", project.folder), path, this.nearest("Directory.Build.targets", project.folder)]) {
      if (file) this.items(file, project, seen, settings);
    }
    if (settings.implicitUsings) for (const namespace of implicitUsings(settings.sdks)) project.usings.push(globalUsing(namespace));
    if (settings.removed.size > 0) project.usings = project.usings.filter(({ target }) => !settings.removed.has(target.path.join(".")));
  }

  /** The file of this name in the folder or the closest one above. */
  private nearest(name: string, folder: string): string | undefined {
    for (let at = folder; ; at = posix.dirname(at)) {
      const found = this.paths.get(posix.join(at, name).toLowerCase());
      if (found) return found;
      if (at === "." || at.startsWith("..")) return undefined;
    }
  }

  private items(file: string, project: DotnetProject, seen: Set<string>, settings: Settings): void {
    if (seen.has(file)) return;
    seen.add(file);
    const text = this.snapshot.contents.get(file)!.replace(/<!--[\s\S]*?-->/g, "");
    for (const [, names] of text.matchAll(/<(?:(?:Project|Import)\b[^>]*?\sSdk|Sdk\b[^>]*?\sName)\s*=\s*["']([^"']+)/g)) {
      for (const name of names!.split(";")) settings.sdks.push(name.split("/")[0]!.trim());
    }
    // The last word counts, as in MSBuild.
    for (const [, value] of text.matchAll(/<ImplicitUsings\b[^>]*>\s*(\w+)\s*</g)) settings.implicitUsings = /^(enable|true)$/i.test(value!);
    for (const [, item, attributes] of text.matchAll(ITEM)) {
      const removed = item === "Using" ? attribute(attributes!, "Remove") : undefined;
      if (removed) for (const name of removed.split(";")) settings.removed.add(name.trim());
      const value = attribute(attributes!, item === "Import" ? "Project" : "Include");
      if (!value) continue;
      if (item === "Import") {
        const imported = this.importedFile(value, file, project);
        if (imported) this.items(imported, project, seen, settings);
      } else {
        for (const part of value.split(";").map((entry) => entry.trim())) if (part) this.item(item!, part, attributes!, file, project);
      }
    }
  }

  private item(item: string, value: string, attributes: string, file: string, project: DotnetProject): void {
    if (item === "Using") {
      if (!/^[\p{L}\p{N}_.]+$/u.test(value)) return;
      const alias = attribute(attributes, "Alias");
      project.usings.push({
        ...globalUsing(value),
        ...(alias ? { alias } : {}),
        isStatic: /^true$/i.test(attribute(attributes, "Static") ?? ""),
      });
      return;
    }
    if (item === "PackageReference" || item === "Reference") {
      // A project of the same repository, used as a package or a built assembly.
      for (const path of this.named.get(value.split(",")[0]!.trim().toLowerCase()) ?? []) project.references.push(path);
      return;
    }
    // Items are relative to the project, also those written in a shared file.
    const path = resolve(value, project.folder, file, project);
    if (item === "Compile") {
      // Files of another folder compiled into this project, one by one or as `..\Shared\**\*.cs`.
      if (path === undefined) return void (project.open = true);
      const folder = path.includes("*") ? path.slice(0, path.indexOf("*")).replace(/\/?[^/]*$/, "") || "." : posix.dirname(path);
      if (!isInside(folder, project.folder)) project.references.push(folder);
      return;
    }
    const known = path === undefined ? undefined : this.paths.get(path.toLowerCase());
    // `$(SolutionDir)Shop\Shop.csproj`: the name is enough when no other project has it.
    const alike = [...(this.named.get(posix.basename(value.replaceAll("\\", "/")).replace(PROJECT_FILE, "").toLowerCase()) ?? [])];
    if (known) project.references.push(known);
    else if (alike.length === 1) project.references.push(alike[0]!);
    else project.open = true;
  }

  private importedFile(value: string, file: string, project: DotnetProject): string | undefined {
    const above = /OfFileAbove/.test(value) && /[\w.]+\.(props|targets)/i.exec(value);
    if (above) return this.nearest(above[0], posix.dirname(posix.dirname(file)));
    const path = resolve(value, posix.dirname(file), file, project);
    return path === undefined ? undefined : this.paths.get(path.toLowerCase());
  }
}

function globalUsing(namespace: string): Using {
  return { target: { path: namespace.split("."), args: [] }, isStatic: false, isGlobal: true };
}

function implicitUsings(sdks: readonly string[]): string[] {
  const web = sdks.includes("Microsoft.NET.Sdk.Web");
  return [...BASE_USINGS, ...(web || sdks.includes("Microsoft.NET.Sdk.Worker") ? HOST_USINGS : []), ...(web ? WEB_USINGS : [])];
}

/** A path from a project file as a repository path; undefined when it depends on other properties. */
function resolve(value: string, folder: string, file: string, project: DotnetProject): string | undefined {
  let base = folder;
  const path = value
    .replaceAll("\\", "/")
    .replace(/^\$\((MSBuildThisFileDirectory|MSBuildProjectDirectory|ProjectDir)\)\/?/i, (_match, name: string) => {
      base = /ThisFile/i.test(name) ? posix.dirname(file) : project.folder;
      return "";
    });
  return path.includes("$(") ? undefined : posix.join(base, path);
}

function isInside(path: string, folder: string): boolean {
  return folder === "." ? !path.startsWith("..") : path === folder || path.startsWith(`${folder}/`);
}

function attribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
  return (match?.[1] ?? match?.[2])?.trim();
}
