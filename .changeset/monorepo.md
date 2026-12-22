---
"diffscape": minor
"@diffscape/core": minor
"@diffscape/render": patch
---

- **Monorepos.** Imports of packages from the same repository by name (`@scope/pkg`,
  `@scope/pkg/sub`) lead to their source, so dependencies, impact, usages and signals work
  across packages.
- An export that is still passed on in another way (`export { a } from` became
  `export * from`, or back) is no longer reported as removed or added.
- The PR comment tells files of one name apart (`pr/SKILL.md`, `init/SKILL.md`).
