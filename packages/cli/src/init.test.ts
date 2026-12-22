import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GitFixture } from "../../core/src/test-utils/git-fixture.js";
import { run, type Io } from "./run.js";
import { MODULES_README, WORKFLOW_TEMPLATE } from "./templates.js";

function capture(): Io & { stdout: string; stderr: string } {
  const io = {
    stdout: "",
    stderr: "",
    out(text: string) {
      io.stdout += text;
    },
    err(text: string) {
      io.stderr += text;
    },
  };
  return io;
}

let fixture: GitFixture | undefined;
afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

describe("diffscape init and modules", () => {
  it("embeds the workflow template that templates/github holds", () => {
    const file = readFileSync(new URL("../../../templates/github/diffscape.yml", import.meta.url), "utf8");
    expect(WORKFLOW_TEMPLATE).toBe(file.replace(/\r\n/g, "\n"));
  });

  it("creates the README, the modules folder and the workflow, and keeps them on a second run", async () => {
    fixture = new GitFixture();
    fixture.write({ "src/a.ts": "export const a = 1;\n" }).commit();

    const first = capture();
    expect(await run(["init", "--repo", join(fixture.dir, "src")], first)).toBe(0);
    expect(first.stdout).toContain("created  .diffscape/README.md\n");
    expect(first.stdout).toContain("created  .github/workflows/diffscape.yml\n");
    expect(readFileSync(join(fixture.dir, ".diffscape/README.md"), "utf8")).toBe(MODULES_README);
    expect(readFileSync(join(fixture.dir, ".github/workflows/diffscape.yml"), "utf8")).toBe(WORKFLOW_TEMPLATE);
    expect(existsSync(join(fixture.dir, ".diffscape/modules"))).toBe(true);

    writeFileSync(join(fixture.dir, ".github/workflows/diffscape.yml"), "# mine\n");
    const second = capture();
    expect(await run(["init", "--repo", fixture.dir], second)).toBe(0);
    expect(second.stdout).toContain("kept     .github/workflows/diffscape.yml (exists; --force overwrites it)\n");
    expect(readFileSync(join(fixture.dir, ".github/workflows/diffscape.yml"), "utf8")).toBe("# mine\n");

    const forced = capture();
    expect(await run(["init", "--repo", fixture.dir, "--force", "--no-workflow"], forced)).toBe(0);
    expect(forced.stdout).toContain("replaced .diffscape/README.md\n");
    expect(forced.stdout).not.toContain("workflows");
  });

  it("checks module descriptions in the working tree against the files of a commit", async () => {
    fixture = new GitFixture();
    fixture.write({ "src/lib/a.ts": "export const a = 1;\n", "src/ui/b.ts": 'import { a } from "../lib/a";\nexport const b = a;\n' }).commit();

    const empty = capture();
    expect(await run(["modules", "--repo", fixture.dir], empty)).toBe(0);
    expect(empty.stdout).toContain("0 modules · 0 of 2 files assigned\n");
    expect(empty.stdout).toContain("src/ui/ -> src/lib/ (1)\n");
    expect(empty.stderr).toContain("no module descriptions yet");

    // Written but not committed: still checked.
    fixture.write({
      ".diffscape/modules/lib.md": "---\ntitle: Library\npaths: [src/lib/**]\n---\n",
      ".diffscape/modules/ui.md": "---\ntitle: UI\npaths:\n  - src/ui/**\n---\n",
    });
    const written = capture();
    expect(await run(["modules", "--repo", fixture.dir, "--files"], written)).toBe(0);
    expect(written.stdout).toContain("module descriptions from the working tree\n2 modules · 2 of 2 files assigned\n");
    expect(written.stdout).toContain("ui: UI (1 file) src/ui/**\n    src/ui/b.ts\n");
    expect(written.stdout).toContain("ui -> lib (1)\n");

    const json = capture();
    expect(await run(["modules", "--repo", fixture.dir, "--json", "--compact"], json)).toBe(1);
    expect(json.stderr).toContain("--compact");

    const asJson = capture();
    expect(await run(["modules", "--repo", fixture.dir, "--json"], asJson)).toBe(0);
    expect(JSON.parse(asJson.stdout).modules).toHaveLength(2);

    const committed = capture();
    expect(await run(["modules", "--repo", fixture.dir, "--committed"], committed)).toBe(0);
    expect(committed.stdout).toContain("0 modules");

    fixture.write({ ".diffscape/modules/bad.md": "no front matter\n" });
    const broken = capture();
    expect(await run(["modules", "--repo", fixture.dir], broken)).toBe(1);
    expect(broken.stdout).toContain("! .diffscape/modules/bad.md: must start with a front matter line");
  });
});
