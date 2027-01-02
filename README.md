# specbeacon

A Figma-like canvas where designs are React code driven by design tokens. Agents create and edit the designs; people
view them, inspect them and click through the prototypes. Developers' agents read the deployed design (specs,
screenshots, flows, tokens) to build the app in React, Next.js, React Native, Flutter or SwiftUI.

![A design in the studio: its files and pages on the left, a screen on the canvas, and the screen's size, colours and spec on the right.](.github/canvas.webp)

**See it work:** [Two AI agents redesign a website, people approve it](https://youtu.be/bnwyD3H57Jw), a film.

**New here? Read https://studio.tnodes.com/docs**: install it, design with your agent, write specs, share the design with
your team, and build the app from it. What that leaves out is in [docs/USAGE.md](docs/USAGE.md), for targets and a site of
your own, and in [docs/mcp-setup.md](docs/mcp-setup.md), for connecting an agent to that site.

**What is open source.** This tool, `sb`, is: all of it is in this repository, under the [MIT license](LICENSE), and it runs
on your computer without an account. The hosted [tnodes studio](https://studio.tnodes.com), where a team comments on a
design and approves it, is not. You need it only to share a design there, with `sb publish`.

## Install

```
npm install -g @tnodestudio/specbeacon               # gives the specbeacon command, and sb for short
sb update                                            # later: install the latest version, show what changed
sb update-rules                                      # then, in each workspace: refresh the design rules in AGENTS.md
```

`sb` is short for `specbeacon`, and the docs use it.

From a clone of this repo instead: `npm install && npm link`. Releases: [RELEASE.md](RELEASE.md).

## Designers: a design project in each PRD workspace

```
cd <PRD workspace>
sb init "Acme"        # creates design/ (asks for a name when none is given, and whether it is for the web or phones)
sb dev                # the studio on http://localhost:5173
```

`init` builds `design/` from `templates/project/` (starter tokens, an example screen, flow and prototype), adds the
design rules to the workspace's `AGENTS.md` (and a line to its `CLAUDE.md` where Claude Code would not read them), and registers the studio's MCP server for Claude Code (`.mcp.json`), Kiro
(`.kiro/settings/mcp.json`) and opencode (`opencode.json`). Nothing of the studio is copied into the workspace. Options: `--title`,
`--prefix` (token names), `--targets` (see below).

In a folder that already has an app, `init` asks whether to start from its design. Yes (`--from-code`) takes the platforms and
library versions from the code, puts the colours, radius and fonts of its CSS variables into `design/tokens.json`, and writes `design/FROM-CODE.md`, with which your agent brings in the tokens, components and
screens; no (`--starter`) gives the starter.

| Command | What it does |
|---|---|
| `sb dev` | The studio (canvas, inspector, prototypes) on http://localhost:5173 |
| `sb tokens` | Regenerates `design/generated/` from `design/tokens.json` |
| `sb typecheck` | Typechecks the project |
| `sb check` | Clicks through the design and lists what is broken: flow hotspots, every branch and button of the prototypes, frame heights (`--fix` corrects them), looks of a screen that nothing tells apart, studio links in the PRDs and specs, and the typecheck. `--only`, `--match` for a part ([USAGE § 9](docs/USAGE.md#9-checks)) |
| `sb build` | Static site in `.design-studio/dist` |
| `sb deploy` | Publishes to Cloudflare Pages behind a password, with your Cloudflare login; creates the project and sets the password when needed (only when you run it; see [USAGE § 6](docs/USAGE.md#6-share-the-studio)) |
| `sb mcp` | The MCP server for the BA's and designer's agent, on this workspace: reads the design and writes specs (`get_spec_target`, `update_spec`, `set_spec_source`, `check_specs`), and runs `check` |
| `sb setup-mcp` | Registers that server in the workspace (Claude Code, Kiro, opencode); `init` already does it. Run it in workspaces made before 0.8.0, and with `--force` in ones made before 0.27.0, whose configs start the command by its old name, `design-studio` |
| `sb drift` | Specs whose PRD sections changed since they were written (`--prd <path>` for one PRD, `--json` for agents). Specs record their PRD and its sections with the MCP tool `set_spec_source`; `--upgrade` adds section hashes to records from before 0.31 |
| `sb stack` | The developer stack: framework and library per job, per target, with versions (`--refresh` looks up newer releases; `--yes` applies them) |
| `sb update-rules` | Refreshes the design rules in the workspace's `AGENTS.md` to the installed studio version (only the design-studio section; `--dry-run` previews), and has a `CLAUDE.md` import them. Run it after `sb update` |

Publishing to your team (`publish`, `browse`, `status`, `login`) and keeping up to date: https://studio.tnodes.com/docs/commands.

In the studio: pan by scrolling or dragging, zoom with pinch or ⌘/Ctrl-scroll. Click any element to inspect it; hold
Alt and hover another element for distances. Right-click a frame, a section, or a file, page or group in the sidebar to copy its link (it opens the studio
on it, and agents read its spec from it). The inspector copies the element as code for the open file's targets
(React, CSS and Tailwind for `react` / `nextjs` / `hono`; React Native; Flutter; SwiftUI; Email), using token names where a value matches a token.

## Developers: build the app from the deployed design

A design at the hosted studio needs no password: https://studio.tnodes.com/docs/build. This section is about a site that
`sb deploy` made.

The deployed studio also publishes an index for agents (screens, specs, flows, components, token files), behind the
same password. Install the package and add the MCP server to your agent, with the password in your user-level config:

```json
"acme-design": {
  "command": "specbeacon",
  "args": ["mcp", "--url", "https://acme-design.pages.dev"],
  "env": { "STUDIO_PASSWORD": "<the site's password>" }
}
```

Then ask, for example (a frame link or a section link from the studio's right-click menu works too):

> Help me build the dashboard from the PRD `docs/prd/dashboard.md` and the design https://acme-design.pages.dev

The agent reads the overview, finds the screens, reads each screen's spec (states, fields and validation, API,
acceptance criteria, components, tokens), takes screenshots to compare, and adds the token file for your platform.
Setup for Claude Code, Kiro, Cursor, VS Code, Codex and opencode: [docs/mcp-setup.md](docs/mcp-setup.md). More prompts:
[docs/USAGE.md § 7](docs/USAGE.md#7-developers-build-from-the-design).

## Targets and token files

Targets are the platforms developers build a design in: `react`, `nextjs`, `react-native`, `flutter`, `swift`, `email`, `hono`. They decide, per
studio file, which inspector tabs show, which token columns each spec lists, which implementation notes `check_specs`
asks for, and which token files are generated. Nothing is produced for a platform no file uses, so agents and
developers do not spend time or tokens on languages the product does not ship.

- **Project default:** `targets` in `design/studio.json` (set with `sb init --targets react-native,flutter`).
  A `studio.json` without them counts as `react-native, flutter`.
- **Main files:** a main file inherits the project's targets unless it sets its own. Main files that group sub-files
  (Mobile App over Walker and Contractor) set theirs in `parents` in `design/project.ts`.
- **Sub-files:** a sub-file inherits its main file's targets unless it sets its own.

  ```ts
  parents: { 'Mobile App': { targets: ['react-native'] } },   // Walker and Contractor inherit react-native
  files: [
    { id: 'walker', name: 'Walker', parent: 'Mobile App', kind: 'platform', platform: 'mobile', frames: walkerFrames },
    { id: 'contractor', name: 'Contractor', parent: 'Mobile App', kind: 'platform', platform: 'mobile', frames: contractorFrames },
    { id: 'admin', name: 'Admin', kind: 'platform', platform: 'web', targets: ['nextjs'], frames: adminFrames },
    { id: 'emails', name: 'Emails', kind: 'platform', platform: 'web', frames: emailFrames },   // inherits studio.json's
  ]
  ```

`sb tokens` (also run by `dev` and `build`; a running `dev` runs it again on every save of `tokens.json`) writes `tokens.css` and `tokens.index.json` always (the studio
uses them), plus the files of the targets in use, and removes the files of targets no file uses:

| Target | Token files (`design/generated/`, and `/spec/tokens/` on the deployed site) |
|---|---|
| React, Next.js, Hono | `tokens.css` (CSS variables), `tailwind.css` (Tailwind v4 theme), `tokens.ts` (typed values for code) |
| React Native | `tokens.native.ts` (StyleSheet units; spread `typography.*` and `shadows.*` into styles) |
| Flutter | `tokens.dart` |
| Swift (SwiftUI) | `tokens.swift` (iOS 16+; `Text(...).textStyle(...)`, `.shadow(...)` and `withAnimation(...)` helpers) |
| Email | `tokens.email.json` (resolved values: most email clients ignore CSS variables) |

### Developer stack

`init` also pins a developer stack in `design/studio.json`: for each target, the framework and the library for each job,
at the releases current that day (npm, pub.dev, Flutter's stable channel, swift.org; React Native libraries at the versions the
current Expo SDK supports). Agents writing specs name only these libraries, so they don't research alternatives, and
developers' agents read the same stack.

```json
"stack": {
  "react-native": { "framework": "expo@58.1.3", "navigation": "@react-navigation/native@7.5.3", "animation": "react-native-reanimated@4.7.1" },
  "flutter": { "framework": "flutter@3.50.3", "navigation": "go_router@18.2.1" }
}
```

Versions stay pinned so every spec matches the app being built. `sb stack --refresh` lists newer releases and
updates the ones you accept. To add a library, add its job and name (`"audio": "expo-audio"`) and refresh: it gets the
current version.

`react`, `nextjs` and `hono` include the CSS and Tailwind formats; there is no separate CSS-only target. `email` is for email
templates: its inspector tab copies an inline `style="…"` with the values resolved, and notes what email clients do
not support (box-shadow, gap, animation).

## Sample prompts for designers

From setting up the brand to the hand-off: [docs/USAGE.md](docs/USAGE.md#prompts-for-a-new-project).

## Working on the studio itself

```
npm install
PROJECT=<name> npm run dev    # runs projects/<name> (git-ignored local test projects; none ships)
npm run typecheck
```

Or run the local `bin/design-studio.mjs` in a test workspace. [AGENTS.md](AGENTS.md) describes the repo layout, and
[CONTRIBUTING.md](CONTRIBUTING.md) says how to send a change.

## Releasing

Every merge (push) to `main` releases: `.github/workflows/release.yml` runs the tests, typechecks a fresh starter, bumps
the version, adds an entry to `RELEASE.md`, publishes `@tnodestudio/specbeacon` to npm, then pushes the release
commit and the `v<version>` tag. The bump comes from the commit messages since the last tag (conventional commits):

| Commit | Bump |
|---|---|
| `fix: …`, `docs: …`, `chore: …`, anything else | patch |
| `feat: …` | minor |
| `feat!: …` or `BREAKING CHANGE` in the body | major (minor while the version is 0.x) |

A `Needs action: …` line in a commit body becomes a **Needs action** line in `RELEASE.md` (what to change in existing
workspaces); `sb update` shows it. `[skip release]` in a commit message leaves it out.
Preview the next release locally: `node scripts/release.mjs --dry-run`.
