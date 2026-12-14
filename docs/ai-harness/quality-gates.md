# Quality Gates

Verification rules for engineering quality in this repository.

## Engineering Quality Gates

### TypeScript / Syntax

- Use the workspace toolchain with package project context; prefer package-level build, typecheck, or test commands.
- Do not use `tsc --noEmit <single-file>`; it ignores package context and can report misleading errors.
- Strict gate: root `tsconfig.json` checks all package TS source with `strict: true`; `allowJs` plus `checkJs: false` keeps unmigrated JS outside type checking. `tsconfig.test.json` adds TS tests. Both use root globs so new files are gated automatically, and pre-commit runs the combined `yarn typecheck` gate whenever TS is staged. Published TS packages use thin package configs to define declaration source boundaries explicitly; build tooling must not infer whole-package language from entry extensions.
- Prefer `async` / `await`; use `return` or explicit promise chains only when clearer.

### Naming / Comments

- Prefer names that describe behavior or lifecycle boundaries over storage, retry, or helper mechanics.
- Use comments for non-obvious constraints, invariants, and tradeoffs; avoid repeating implementation details.
- When one comment covers multiple constraints, list the key points instead of narrating a step-by-step pipeline.

### Architecture / Maintainability

- Preserve the plugin-first design; keep feature logic out of core.
- Prefer shared modules, factories, and thin adapters over duplicated variant logic.
- All designs, fixes, refactors, and optimizations must prioritize human readability and long-term maintainability. Use clear domain names, explicit contracts, and cohesive responsibilities.
- Fix root causes at the correct owner. Choose the smallest coherent solution, including necessary local refactoring; avoid unrelated rewrites, whole-file formatting, and abstractions for hypothetical requirements.
- Give state and resources clear owners; derive state instead of maintaining overlapping flags where practical. Keep completion, failure, and cancellation distinct, and prevent stale asynchronous work from affecting current state.
- Do not mask defects with arbitrary delays/retries, swallowed unexpected errors, or unexplained resets. Necessary platform workarounds require evidence, a narrow scope, documented constraints, and appropriate verification.
- Before handoff, review the affected flow for simpler alternatives and meaningful verification; passing checks alone is insufficient. For non-trivial changes, briefly explain the design choice, material tradeoffs, and verification limits. Performance claims must be supported by evidence.

### Lint / Format

- Run Biome for touched JS/TS files.
- Prefer explicit touched file paths, or stage the intended files and run `yarn format:staged`.
- Keep lint and format scope narrow; avoid broad legacy cleanup in unrelated changes.
- Keep generated or vendored output separate and marked; exclude it from lint/format when needed.

### Compatibility / Public API

- Preserve entry points, options, events, config semantics, and exported types unless the change is explicitly breaking.
- Update affected downstream packages when shared APIs change.
- Update demos or docs when public behavior changes.

### Build / Generated Output

- For scripts that create published files, document the source, destination, and verification path.
- Do not mix generated output with source changes unless the generated files are explicitly requested.

### Tests

- Write all new package tests in TypeScript (`.spec.ts` / `.test.ts` / `.spec.tsx` / `.test.tsx`); `jest.config.js` and `tsconfig.test.json` enforce TS-only test discovery and strict checking.
- Prefer focused tests for the touched behavior before broad fixture or manual checks.
- Verify changes to `scripts/` with temporary regression checks outside the repository and remove them afterward.
- New executable files need meaningful tests unless type-only, generated, or explicitly unreachable in unit tests.
- When behavior spans runtime, protocol, source selection, fallback, or lifecycle boundaries, cover both local unit behavior and the integration path when feasible.
- Keep test scope honest: do not weaken assertions, skip affected cases, or move code out of coverage scope.
- For routine pass/fail checks, prefer targeted tests or quiet full runs with `--verbose=false --silent`; rerun verbose only when failures need full diagnostics.

### Coverage

- For coverage-sensitive changes, run `yarn test:coverage` or compare `coverage/coverage-summary.json` against the target branch, CI, or a pre-change local run.
- Statements, branches, functions, and lines should not drop for executable, test, or config changes unless explicitly accepted.
- Do not lower thresholds, shrink `collectCoverageFrom`, weaken `testMatch`, add broad ignores, or move code out of scope to hide a drop.
