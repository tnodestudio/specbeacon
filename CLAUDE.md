# CLAUDE.md

This file provides guidance to Claude Code when working with code in this repository.

## Project Overview

specbeacon (`@tnodestudio/specbeacon`) is a Figma-like canvas where designs are React code driven by design tokens: agents write the designs, people inspect them and click through prototypes, and developers' agents read the deployed design (specs, screenshots, flows, tokens) over MCP.

[AGENTS.md](AGENTS.md) is the authoritative guide to the studio's architecture, project layout and design-generation rules. Read it before changing anything; this file only adds what a session in this repo needs on top of it. User-facing docs: https://studio.tnodes.com/docs (kept with the hosted studio, whose repository is private), [docs/USAGE.md](docs/USAGE.md), [docs/mcp-setup.md](docs/mcp-setup.md).

**Key Concepts:**
- **Studio vs project**: this repo is the generic studio. Project design lives in a PRD workspace's `design/` folder (created by `specbeacon init` from `templates/project/`), never in this repo.
- **Tokens**: `tokens.json` is the source of truth; `specbeacon tokens` writes `generated/` per target (`scripts/build-tokens.mjs`).
- **Targets**: `react`, `nextjs`, `react-native`, `flutter`, `swift`, `email`, `hono` (`TARGETS` in `scripts/project.mjs`); they decide copy formats, token files and spec sections.
- **Frame specs**: every frame has a link `/f/<fileId>/<frameId>` and a markdown spec at `<link>.md` (`scripts/frame-spec.mjs`, `scripts/spec-index.mjs`).
- **Studio MCP server**: `scripts/studio-mcp.mjs`, local mode on a workspace or remote mode (`--url`) on a deployed studio.

## Build and Testing Commands

### Essential Commands
| Command | Description |
|---------|-------------|
| `npm install && npm link` | Install deps and expose this clone as the global `specbeacon` command |
| `npm run dev` | Build tokens, then the studio on http://localhost:5173 for `projects/$PROJECT` |
| `npm run typecheck` | Typecheck the local project in `projects/` (fails when `projects/` is empty) |
| `npx tsc --noEmit -p tsconfig.json` | Typecheck all of `src/` and `vite.config.ts` against `templates/project/` (the editor's config; no project needed) |
| `npm test` | `node --test`: unit tests in `test/` |
| `npm run build` | Tokens, typecheck, then static site in `dist/` |
| `npm run tokens` | Regenerate the active project's `generated/` |
| `npm run mcp` | Studio MCP server (stdio) in local mode on the active project; remote mode needs `specbeacon mcp --url <site>` |
| `npm run deploy` | Preflight (wrangler login, Pages project, password secret), build, then upload to Cloudflare Pages. Only when the user asks (Common Pitfalls 7) |

### Checks CI runs (run all three before pushing)
| Command | Description |
|---------|-------------|
| `for f in $(git ls-files 'bin/*.mjs' 'scripts/*.mjs' 'scripts/**/*.mjs'); do node --check "$f" \|\| exit 1; done` | Syntax of every script (the typecheck does not load deploy, update or the MCP server) |
| `npm test` | Unit tests |
| `R="$PWD"; (cd "$(mktemp -d)" && node "$R/bin/design-studio.mjs" init Check < /dev/null && node "$R/bin/design-studio.mjs" typecheck)` | From the repo root: typecheck the studio against a fresh starter; catches breakage in `templates/project/` |

### Running Specific Tests
| Command | Description |
|---------|-------------|
| `node --test test/targets.test.mjs` | One test file |
| `node --test --test-name-pattern="hono" test/targets.test.mjs` | The tests of a file whose name matches |
| `STUDIO_PROJECT_DIR=<workspace>/design node scripts/check.mjs` | Click through a whole design: flows, prototypes, frame heights, looks of a screen, studio links (`--only`, `--match`, `--fix`); needs Chrome or Chromium, no dev server |
| `node scripts/shot.mjs <frame-id> out.png` | Screenshot one frame (dev server running; on a Mac only, elsewhere use the MCP tool `screenshot_frame`) |

## Architecture

### Directory Structure
```
specbeacon/
  bin/design-studio.mjs   # the CLI; dispatches to scripts/
  scripts/                # Node ESM parts of the CLI: init, tokens, typecheck, check, deploy, update, MCP server, specs, release
  src/                    # the studio app (Vite + React 19): canvas, inspector, sidebar, prototype player, concept pages
  templates/project/      # starter design/ folder that `specbeacon init` copies
  templates/workspace/    # AGENTS.md rules and prompts added to a workspace
  functions/_middleware.ts # HTTP Basic password gate of deployed copies (Cloudflare Pages Functions)
  test/                   # node:test unit tests
  docs/                   # USAGE.md, mcp-setup.md
  projects/               # git-ignored local test projects
```

### Key Components
1. **Project resolver** (`scripts/project.mjs`): finds the project folder (`STUDIO_PROJECT_DIR`, else `projects/$PROJECT`, else the first folder under `projects/`) and reads `studio.json`. Shared by the dev server, scripts, MCP server and tests.
2. **Dev server and build** (`vite.config.ts`): `@project` / `@studio` aliases, frame and section link routes, spec pages; imports `scripts/frame-spec.mjs`, `scripts/spec-index.mjs`, `scripts/project.mjs`.
3. **Studio UI** (`src/App.tsx`, `src/studio/`, `src/inspect/`): canvas, sidebar, inspector, token lookup and copy-as-code formats.
4. **Prototypes** (`src/proto/`): flow map, click-through player, interactive engine in `src/proto/live/`, `useScreen()` in `src/proto/screen.tsx`; `src/proto/live/explore.ts` is the walker `specbeacon check` runs (`scripts/check.mjs`).
5. **MCP server** (`scripts/studio-mcp.mjs`, `scripts/read-tools.mjs`, `scripts/spec-tools.mjs`, `scripts/spec-source.mjs`): design reads and spec writes for agents. The hosted studio runs `read-tools.mjs` in a Cloudflare Worker, so it and its imports use no `node:` module.
6. **Rules updater** (`scripts/update-rules.mjs`): rewrites the marked section of a workspace's `AGENTS.md` from `templates/workspace/AGENTS.md`.

## Configuration

| Variable | Used by | Purpose |
|----------|---------|---------|
| `STUDIO_PROJECT_DIR` | all scripts, Vite | A workspace's `design/` folder; set by the CLI. Unset in this repo |
| `PROJECT` | `scripts/project.mjs` | Which `projects/<name>` to run inside this repo |
| `STUDIO_URL`, `STUDIO_PASSWORD`, `STUDIO_USER` | MCP server | Studio to read (default the dev server) and its HTTP Basic credentials |
| `STUDIO_PASSWORD`, `STUDIO_USERS` (Pages secrets) | `functions/_middleware.ts` | Shared password and/or JSON map of user to password; malformed `STUDIO_USERS` returns 503 |
| `STUDIO_TOKEN` | `scripts/account.mjs` | Project token for `specbeacon publish` in CI, in place of `specbeacon login` |
| `STUDIO_NO_UPDATE_CHECK`, `NO_UPDATE_NOTIFIER` | `scripts/new-version.mjs` | Set to anything: `dev` and `publish` do not ask npm for a newer version |
| `STUDIO_SITE` | `scripts/account.mjs`, `scripts/publish.mjs` | Another copy of the hosted studio for `login` and `publish` (default https://studio.tnodes.com) |

## Code Style

- Scripts are Node ESM `.mjs` (Node >= 20); the app is TypeScript `strict` with `noUnusedLocals` and `noUnusedParameters`.
- No semicolons, single quotes, 2-space indent, long lines. No linter or formatter is configured: match the surrounding file.
- Most scripts open with a comment block (after the shebang in CLI entry points) saying what they do and where they are used; exported helpers carry a one-line `/** */` doc comment.
- Scripts imported from TypeScript have a `.d.mts` declaration next to them (`scripts/project.d.mts`, `scripts/frame-spec.d.mts`, `scripts/spec-index.d.mts`).
- Node built-ins are imported with the `node:` prefix.

## Testing Conventions

- Framework: built-in `node:test` with `node:assert/strict`; no mocking library.
- Files: `test/<area>.test.mjs`; they import the real functions from `../scripts/*.mjs` and use temp folders or in-memory inputs.
- `test/middleware.test.mjs` imports `functions/_middleware.ts` directly through Node's type stripping and skips on Node older than 22.18 / 23.6.
- `test/check.test.mjs` runs `specbeacon check` on a starter in a real browser and skips where there is none.
- Smoke scripts in `scripts/live-smoke/` drive a running studio with `playwright-core`; they are not part of `npm test`.

## Development Workflow

1. Branch off `main`; every push to `main` runs [.github/workflows/release.yml](.github/workflows/release.yml), which tests, bumps the version, writes `RELEASE.md`, tags and publishes to npm.
2. Use conventional commits: `feat:` bumps minor, `type!:` or `BREAKING CHANGE` bumps major (minor while 0.x), anything else patch. Add `[skip release]` to leave a commit out.
3. When existing workspaces must change something, put a `Needs action: ...` line in the commit body; `scripts/release.mjs` copies it into `RELEASE.md` as **Needs action**.
4. Run the three CI checks above before pushing.

## Agent Orchestration

### Agent Worktree Lifecycle

- Clean up agent-created worktrees only after the agent's task is complete and its changes are committed and pushed.
- Then remove that agent-created worktree immediately, run `git worktree prune`, and verify `git worktree list` has no stale agent-created worktrees.
- Never remove active or user-created worktrees.

### Background Work

- Always tell the user when they must wait for a subagent or background task to finish before sending the next message.
- Name what is still running and what completion signal to expect. When nothing is pending, no notice is needed.

## Common Pitfalls

1. **Project design in the studio repo**: nothing project-specific goes in `src/`, `scripts/` or `templates/`. Local projects live in git-ignored `projects/`.
2. **`npm run typecheck` checks only the local project**: it reaches only the `src/` files the project imports, and not `vite.config.ts`. Run `npx tsc --noEmit -p tsconfig.json` for the whole studio, and the fresh-starter check for template changes. `templates/project/generated/tokens.index.json` is a `[]` placeholder that keeps the root config resolving; `init` overwrites it with the real index.
3. **Hand-editing release files**: `version` in `package.json`, `package-lock.json` and `RELEASE.md` are written by CI. Do not bump them by hand.
4. **Paired code that must stay in sync**: `scripts/sections.mjs` with `src/studio/sections.ts`; target inheritance in `targetsOf` (`scripts/spec-index.mjs`) with the inspector's copy in `src/App.tsx`; the stylesheets `scripts/frame-hash.mjs` hashes (the token file, then what the project imports) with those the canvas loads (`src/main.tsx`), and its `CANVAS` classes with the elements `src/studio/Canvas.tsx` draws around a frame; the name of `src/studio/TogetherPage.tsx` with the file `assets/Together*.js` that the hosted studio looks for in a build; a changed export of a `.mjs` script with its `.d.mts`.
5. **Workspace rules outside the markers**: edits to `templates/workspace/AGENTS.md` must stay between `<!-- design-studio -->` and `<!-- /design-studio -->`. `scripts/update-rules.mjs` replaces only that section in a workspace, so text outside it is left behind and inserted again by every `specbeacon update-rules`.
6. **Local-only tooling**: Figma import scripts, several `scripts/live-smoke/*.mjs` files are git-ignored and excluded from the npm package (`files` in `package.json`). Do not make shipped code depend on them.
7. **Deploy and secrets**: run `specbeacon deploy` only when the user asks. Never put a password in the repo; secrets go to Cloudflare with `npx wrangler pages secret put`.
