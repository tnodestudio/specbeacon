# AI-first Design Studio

A Figma-like canvas where designs are React code driven by design tokens. Agents create and edit the designs; people
view them, inspect them and click through the prototypes. Developers' agents read the deployed design (specs,
screenshots, flows, tokens) to build the app in React, Next.js, React Native, Flutter or SwiftUI.

**New here? Read [docs/USAGE.md](docs/USAGE.md)**: how to run it, design with an agent, share it, build from it, and
test it. Agents: [AGENTS.md](AGENTS.md). MCP setup: [docs/mcp-setup.md](docs/mcp-setup.md).

## Install

```
npm install -g @tnodestudio/specbeacon               # gives the specbeacon command
specbeacon update                                    # later: install the latest version, show what changed
specbeacon update-rules                              # then, in each workspace: refresh the design rules in AGENTS.md
```

From a clone of this repo instead: `npm install && npm link`. Releases: [RELEASE.md](RELEASE.md).

## Designers: a design project in each PRD workspace

```
cd <PRD workspace>
specbeacon init "Acme"        # creates design/ (asks for a name when none is given)
specbeacon dev                # the studio on http://localhost:5173
```

`init` builds `design/` from `templates/project/` (starter tokens, an example screen, flow and prototype), adds the
design rules to the workspace's `AGENTS.md`, and registers the studio's MCP server for Claude Code (`.mcp.json`), Kiro
(`.kiro/settings/mcp.json`) and opencode (`opencode.json`). Nothing of the studio is copied into the workspace. Options: `--title`,
`--prefix` (token names), `--targets` (see below).

| Command | What it does |
|---|---|
| `specbeacon dev` | The studio (canvas, inspector, prototypes) on http://localhost:5173 |
| `specbeacon tokens` | Regenerates `design/generated/` from `design/tokens.json` |
| `specbeacon typecheck` | Checks the project |
| `specbeacon build` | Static site in `.design-studio/dist` |
| `specbeacon deploy` | Publishes to Cloudflare Pages behind a password, with your Cloudflare login; creates the project and sets the password when needed (only when you run it; see [USAGE § 6](docs/USAGE.md#6-share-the-studio)) |
| `specbeacon publish` | Publishes to your team at the hosted studio, https://studio.tnodes.com; nobody outside the team can open it. The first time it signs you in and lets you pick or create the project (only when you run it; see [USAGE § 6](docs/USAGE.md#6-share-the-studio)) |
| `specbeacon browse`, `browse dev` | Opens the project at the hosted studio, or the studio on this computer, which it runs if it is not running |
| `specbeacon status` | Who is signed in to the hosted studio, and how many screens of this branch's newest version are approved |
| `specbeacon login`, `logout` | Signs in to the hosted studio in the browser, or out of it |
| `specbeacon mcp` | The MCP server for the BA's and designer's agent, on this workspace: reads the design and writes specs (`get_spec_target`, `update_spec`, `set_spec_source`, `check_specs`) |
| `specbeacon setup-mcp` | Registers that server in the workspace (Claude Code, Kiro, opencode); `init` already does it. Run it in workspaces made before 0.8.0, and with `--force` in ones made before 0.27.0, whose configs start the command by its old name, `design-studio` |
| `specbeacon drift` | Specs whose PRD changed since they were written (`--prd <path>` for one PRD, `--json` for agents). Specs record their PRD with the MCP tool `set_spec_source` |
| `specbeacon stack` | The developer stack: framework and library per job, per target, with versions (`--refresh` looks up newer releases; `--yes` applies them) |
| `specbeacon update-rules` | Refreshes the design rules in the workspace's `AGENTS.md` to the installed studio version (only the design-studio section; `--dry-run` previews). Run it after `specbeacon update` |
| `specbeacon help`, `--version`, `update` | |

In the studio: pan by scrolling or dragging, zoom with pinch or ⌘/Ctrl-scroll. Click any element to inspect it; hold
Alt and hover another element for distances. Right-click a frame, a section, or a file, page or group in the sidebar to copy its link (it opens the studio
on it, and agents read its spec from it). The inspector copies the element as code for the open file's targets
(React, CSS and Tailwind for `react` / `nextjs`; React Native; Flutter; SwiftUI; Email), using token names where a value matches a token.

## Developers: build the app from the deployed design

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

- **Project default:** `targets` in `design/studio.json` (set with `specbeacon init --targets react-native,flutter`;
  default `react-native, flutter`).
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

`specbeacon tokens` (also run by `dev` and `build`; a running `dev` runs it again on every save of `tokens.json`) writes `tokens.css` and `tokens.index.json` always (the studio
uses them), plus the files of the targets in use, and removes the files of targets no file uses:

| Target | Token files (`design/generated/`, and `/spec/tokens/` on the deployed site) |
|---|---|
| React, Next.js | `tokens.css` (CSS variables), `tailwind.css` (Tailwind v4 theme), `tokens.ts` (typed values for code) |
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

Versions stay pinned so every spec matches the app being built. `specbeacon stack --refresh` lists newer releases and
updates the ones you accept. To add a library, add its job and name (`"audio": "expo-audio"`) and refresh: it gets the
current version.

`react` and `nextjs` include the CSS and Tailwind formats; there is no separate CSS-only target. `email` is for email
templates: its inspector tab copies an inline `style="…"` with the values resolved, and notes what email clients do
not support (box-shadow, gap, animation).

## Sample prompts for designers

Also printed by `init` and kept in `design/README.md`. Replace the <…> parts. Give a copied frame link (right-click a
frame > Copy link) wherever a screen is meant.

**Set up the brand**
> Put our brand into design/tokens.json: primary <#hex>, secondary <#hex>, font <family>, radius 8 and 16, our neutral greys. Run specbeacon tokens and check the Foundations pages.

**Create a concept** (a real, clickable page to agree layout and style first)
> Create a concept for <feature, e.g. "booking a delivery"> from <path to the PRD or section>. Two pages: the form and a confirmation. Use only the tokens; make the micro-interactions real.

**Change the concept**
> In the <feature> concept: rounder fields, move <control> into <field>, denser cards.

**Confirm a concept and create the design**
> The <feature> concept is confirmed. Create the design screens from it: one frame per state (default, filled, errors, loading, empty), the notes, the fake data and the prototype flow.

**Create a design from the PRD**
> Read <PRD path> and design the <module>: every screen with its states, notes for developers, and one flow through the main journey.

**Create a page**
> Add a page "<Settings>" to the App file: <what is on it>. Draw it as frames (default and empty), with notes and a hotspot from Home.

**Create a subpage**
> Add a subpage "<Change password>" to <Settings> (`<link>`): opened from its "<Change password>" row, with back. Fields: <…>. Validation: <…>. Add it to the flow and give it a spec.

**Add a state**
> `<link>` Add the "<no results>" state: <what shows> and a "<Retry>" button.

**Change a flow or prototype**
> In the <onboarding> flow, after <Verified> go to a new "<Bank details>" screen. Check every hotspot on the flow map.

**Review and hand-off**
> Read the spec of `<link>` and list missing states and edge cases. Then list the API calls the screen needs, with request and response shapes.

## Working on the studio itself

```
npm install
PROJECT=<name> npm run dev    # runs projects/<name> (git-ignored local test projects; none ships)
npm run typecheck
```

Or run the local `bin/design-studio.mjs` in a test workspace. `AGENTS.md` describes the repo layout.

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
workspaces); `specbeacon update` shows it. `[skip release]` in a commit message leaves it out.
Preview the next release locally: `node scripts/release.mjs --dry-run`.
