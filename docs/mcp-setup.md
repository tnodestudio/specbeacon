# Connect agents to the design studio (MCP)

The studio's MCP server gives an agent the design: `read_design_link` (start here with any studio link),
`get_overview`, `list_files`, `list_frames`, `list_flows`, `get_section`, `get_frame_spec`, `screenshot_frame`,
`list_assets`, `get_asset`, `export_node`, `list_components`, `list_tokens`, `get_token_file`. In the designer's workspace (local mode) it also writes specs:
`get_spec_target`, `update_spec`, `set_spec_source`, `check_specs`, and runs `check` (the typecheck, flows, prototypes, frame heights and studio links; `only` for some of them, `match` for one feature) and `publish` (section 6 of [USAGE](USAGE.md#6-share-the-studio)). Developers' servers (remote mode) only read the design; `get_asset` and `export_node` can save a file into your own project (`save_to`).

A design at the hosted studio has a server of its own, with sign-in instead of a password:
https://studio.tnodes.com/docs/agents. This page is about the server in the `specbeacon` command.

It runs in two modes:

| Who | Mode | Server command |
|---|---|---|
| **Developers** building the app from a deployed design: read specs | remote | `specbeacon mcp --url https://<project>-design.pages.dev` with `STUDIO_PASSWORD` |
| **BA and designers** (and their agents) working in a PRD workspace: design, add and update specs | local | `specbeacon mcp`, with `specbeacon dev` running |

## Developers: read a deployed design

1. Install the studio once: `npm install -g @tnodestudio/specbeacon` (gives the `specbeacon` command).
   `screenshot_frame`, `export_node` and `list_assets` with a frame use Google Chrome if it is installed (or run `npx playwright install chromium`).
2. Get the site's address and password from the designer. If the site gives each person their own password
   (`STUDIO_USERS`), you also get a user name: add `"STUDIO_USER": "<your user name>"` to `env`.
3. Add the server to your agent (examples below). Put the password in your **user-level** config, never in a file
   you commit. One server per design site; name them after the project if you have several (`acme-design`).

```json
{
  "mcpServers": {
    "acme-design": {
      "command": "specbeacon",
      "args": ["mcp", "--url", "https://acme-design.pages.dev"],
      "env": { "STUDIO_PASSWORD": "<the site's password>" }
    }
  }
}
```

4. Ask for what you need, with the PRD and the design link, for example:

   > Help me build the dashboard from the PRD `docs/prd/dashboard.md` and the design https://acme-design.pages.dev

   The agent opens the link with `read_design_link` (the project, its targets, files, flows and token files),
   finds the dashboard frames with `list_frames`, and for each screen reads `get_frame_spec` (states, fields and
   validation, API, acceptance criteria, components, tokens) and `screenshot_frame` to compare. It adds the token file
   for your platform with `get_token_file`:

   | Platform | Token file |
   |---|---|
   | React, Next.js | `tokens.css` (CSS variables) or `tailwind.css` (Tailwind v4 theme), `tokens.ts` for values in code |
   | React Native | `tokens.native.ts` (StyleSheet units; spread `typography.*` and `shadows.*` into styles) |
   | Flutter | `tokens.dart` |
   | Swift (SwiftUI) | `tokens.swift` |
   | Email templates | `tokens.email.json` (resolved values to inline) |

   Images, logos and icons need no designer: `list_assets` with a frame lists the images, vectors and composed pictures that screen shows (a logo imported from Figma is often several pieces; they are listed as one group), and `export_node` renders any of them as PNG at 1x-4x on a transparent background (2 and 3 for @2x and @3x) or as SVG with the token colours written in. `get_asset` returns a file of `design/assets/` (images, fonts, audio) as the designer added it. Both write into your project with `save_to` (a path inside the folder the agent was started in), for example:

   > Add the logo and the icons of https://acme-design.pages.dev/f/mobile/sign-in to `src/assets/` (PNG @2x and @3x for the logo, SVG for the icons).

   The overview also lists the design's developer stack (framework and library versions per platform): the specs are
   written against it.

   A frame link (right-click a frame > Copy link) goes straight to that screen's spec; a section link (right-click a
   section > Copy section link) lists the frames of that page or group (`get_section`), and a file or page link from the sidebar's right-click menu lists a whole file or page.

Without `--url` the server looks for a `design/` folder (designer mode). The user name and password are only sent to the `--url`
site; links to other sites are refused. If the site was deployed before studio 0.3.0 it has no index, and before 0.19.0 no asset files (`list_assets` without a frame, `get_asset`): ask for a redeploy.

Per tool:
- **Claude Code:** `claude mcp add acme-design --scope user -e STUDIO_PASSWORD=<password> -- specbeacon mcp --url https://acme-design.pages.dev`
- **Kiro:** `~/.kiro/settings/mcp.json` (user level), the block above.
- **Cursor:** `~/.cursor/mcp.json`, the block above.
- **VS Code (Copilot agent mode):** user `mcp.json` (Command Palette > MCP: Open User Configuration): `"servers": { "acme-design": { "type": "stdio", "command": "specbeacon", "args": ["mcp", "--url", "https://acme-design.pages.dev"], "env": { "STUDIO_PASSWORD": "<password>" } } }`
- **Codex CLI:** `~/.codex/config.toml`: `[mcp_servers.acme-design]`, `command = "specbeacon"`, `args = ["mcp", "--url", "https://acme-design.pages.dev"]`, `env = { STUDIO_PASSWORD = "<password>" }`
- **opencode 2:** `~/.config/opencode/opencode.json` (or `.jsonc`): `"mcp": { "servers": { "acme-design": { "type": "local", "command": ["specbeacon", "mcp", "--url", "https://acme-design.pages.dev"], "environment": { "STUDIO_PASSWORD": "<password>" } } } }`

## Designers: the workspace's own design

Install the studio once (see the README) and keep `specbeacon dev` running in the workspace; `screenshot_frame`,
`export_node` and `list_assets` with a frame render frames from it. When another project's studio holds port 5173, run `specbeacon dev --port 5174` and set `STUDIO_URL` to that address; the screenshot tools say so when the port shows another project. `specbeacon init` registers the server for Claude Code (`.mcp.json`), Kiro
(`.kiro/settings/mcp.json`) and opencode (`opencode.json`); in an older workspace run `specbeacon setup-mcp`. Other agents: the blocks below. The server finds the workspace's `design/` folder from the directory the agent starts in:

```
command: specbeacon
args:    ["mcp"]
env:     STUDIO_URL=http://localhost:5173
```

Claude Code: `claude mcp add design-studio --scope project -e STUDIO_URL=http://localhost:5173 -- specbeacon mcp`.

### Kiro
Add the block to `.kiro/settings/mcp.json` in the workspace (or `~/.kiro/settings/mcp.json` for all workspaces):
```json
{
  "mcpServers": {
    "design-studio": {
      "command": "specbeacon",
      "args": ["mcp"],
      "env": { "STUDIO_URL": "http://localhost:5173" },
      "autoApprove": ["list_files", "list_frames", "get_frame_spec", "screenshot_frame", "list_assets", "list_components", "list_tokens", "check"]
    }
  }
}
```
Reconnect MCP servers or start a new session after changing it.

### Claude Code
From the workspace folder:
```
claude mcp add design-studio --scope project -e STUDIO_URL=http://localhost:5173 -- specbeacon mcp
```
`--scope project` writes `.mcp.json` in the workspace so the whole team gets it. Use `--scope user` for only yourself.

### Claude Desktop
Edit `~/Library/Application Support/Claude/claude_desktop_config.json` (on Windows: `%APPDATA%\Claude\claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "design-studio": {
      "command": "specbeacon",
      "args": ["mcp"],
      "env": { "STUDIO_URL": "http://localhost:5173" }
    }
  }
}
```
Then restart Claude Desktop.

### Cursor
Create `.cursor/mcp.json` in the workspace (or `~/.cursor/mcp.json` for all projects):
```json
{
  "mcpServers": {
    "design-studio": {
      "command": "specbeacon",
      "args": ["mcp"],
      "env": { "STUDIO_URL": "http://localhost:5173" }
    }
  }
}
```

### VS Code (GitHub Copilot agent mode)
Create `.vscode/mcp.json` in the workspace:
```json
{
  "servers": {
    "design-studio": {
      "type": "stdio",
      "command": "specbeacon",
      "args": ["mcp"],
      "env": { "STUDIO_URL": "http://localhost:5173" }
    }
  }
}
```

### Codex CLI
Add to `~/.codex/config.toml`:
```toml
[mcp_servers.design-studio]
command = "specbeacon"
args = ["mcp"]
env = { STUDIO_URL = "http://localhost:5173" }
```

### opencode
`specbeacon init` (or `setup-mcp`) adds it to `opencode.json` in the workspace, or to `opencode.jsonc` when that
file exists and is plain JSON. By hand, in either file (opencode 2 reads servers under `mcp.servers`):
```json
{
  "mcp": {
    "servers": {
      "design-studio": {
        "type": "local",
        "command": ["specbeacon", "mcp"],
        "environment": { "STUDIO_URL": "http://localhost:5173" }
      }
    }
  }
}
```
Or: `opencode mcp add design-studio --env STUDIO_URL=http://localhost:5173 -- specbeacon mcp`. Restart opencode
after changing it.

### Windsurf
Edit `~/.codeium/windsurf/mcp_config.json` with the same `mcpServers` block as Claude Desktop.

## Check that it works
Ask the agent: "List the frames with the design-studio tools, then screenshot app-welcome."
It should return frame links and a PNG of the Welcome screen.
