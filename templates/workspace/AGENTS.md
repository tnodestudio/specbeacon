<!-- design-studio -->
# Design (design/): __TITLE__

Designs are code. The `design/` folder holds the design project; the design studio (installed once, run with `specbeacon`) draws it on a canvas with a developer inspector. You create and edit designs by writing files in `design/`.

## Commands (run in this workspace)
- `specbeacon dev` starts the studio (http://localhost:5173); leave it running while you work.
- `specbeacon tokens` regenerates `design/generated/` after `tokens.json` changes (`build` does it too, and a running `dev` on every save of `tokens.json`).
- `specbeacon typecheck` after every change. `specbeacon check` when a feature is done and before `publish` or `deploy`: it clicks through every flow and prototype and lists dead hotspots, buttons and branches, wrong frame heights (`--fix` corrects them), looks of a screen that nothing tells apart, and broken studio links in the PRDs and specs (`--match <text>` for one feature). Do not write your own click-through scripts. `specbeacon build` makes the static site; `specbeacon publish` sends it to the team's project at https://studio.tnodes.com (the user runs it in a terminal the first time, to sign in and choose the project; add `--note "New checkout screens"`, one line on what changed in plain words, because reviewers do not read commits; when it stops because the design's code could not be run or none of its frames has a hash, correct what it names: `--end-approvals` ends every approval of the branch for good, so only the user runs it), and `specbeacon deploy` uploads it to the Cloudflare Pages project in `design/studio.json` (each only when the user asks).
- `specbeacon mcp` is the studio's MCP server (list and read frames, sections, screenshots, assets, components, tokens, `check`), registered in `.mcp.json` (Claude Code), `.kiro/settings/mcp.json` (Kiro) and `opencode.json` (opencode). **If its tools (`screenshot_frame`, `get_frame_spec`, …) are not available to you, do not write your own screenshot or spec scripts: ask the user to run `specbeacon setup-mcp` here and restart the agent.**

**If `design/FROM-CODE.md` exists, the design starts from the app in this workspace and is not brought in yet: do what that file says before any new design.**

## Layout of design/
- `tokens.json` source of truth for tokens. Edit this, never `generated/` (`tokens.css`, `tailwind.css`, `tokens.dart`, `tokens.swift`, `tokens.index.json`).
- `targets` (in `project.ts`) are inherited: project (`studio.json`) → main file (`parents: { 'Mobile App': { targets: [...] } }`) → sub-file (`parent: 'Mobile App'`); a file's own `targets: [...]` overrides what it inherits. A file's its specs need implementation notes only for those platforms. Do not write notes for platforms a file does not target.
- `studio.json` title, token prefix (`--__PREFIX__-color-…`, Flutter and Swift `<Prefix>Colors`), Cloudflare Pages project, `targets` (the platforms developers build in: `react`, `nextjs`, `react-native`, `flutter`, `swift`, `email`, `hono`). Optional `icon`: the project's logo for the browser tab and the sidebar, a path relative to `design/` (`"icon": "assets/logo.svg"`, square); without it the studio's icon is used.
- `master/ds.ts` token helpers: `c()`, `radius()`, `text()`, `shadow()`, `alpha()`, `asset()`, `meta()`. `master/Foundations.tsx` the token pages. `master/live.tsx` the prototype player's toast and dialog.
- `screens/` screens as components (`<Screen>.tsx`), developer notes next to them (`<Screen>.md`), canvas frames in `frames.tsx`.
- `flows.ts` prototype flows: ordered steps (frame ids) and hotspots (`text` = visible label, `component`, `selector`, `closest`, `after`, `to` = frame id or 'back'). `specbeacon check` finds hotspots that resolve to nothing.
- `prototypes/` interactive prototypes over the same screens. `assets/` images. `project.ts` lists the studio files.

## Concepts, designs, pages, subpages
- A **concept** is a clickable page built from tokens and components to agree layout and style first: `design/concepts/<name>.tsx` exporting a `ConceptDef` (`src/types.ts` in the studio: `id`, `title`, `platform`, `status: 'draft'`, `start`, `pages`), listed in `concepts/index.ts`; it opens at `/concept/<id>`. When the user confirms it, set `status: 'confirmed'`, generate the design screens from it (same components and layout) and point `screens` at them.
- A **design** is the set of screens of a feature: one component per screen in `screens/`, one canvas frame per state in `screens/frames.tsx`, a spec (`<Screen>.md`), a flow in `flows.ts`.
- A **page** is a labelled section on a file's canvas (`page` of a `FrameDef`; frames with the same `page` sit together). A **subpage** is a screen reached from another one: its own component, frames (same `page` group or a child group), a spec, and a hotspot with `to` plus a way back in `flows.ts`.
- Before building from a PRD, read it; never invent fields, rules or copy that are not in it (ask instead).

## Rules
1. Use tokens only: colours `c('primary-normal')`, radius `radius('small')`, type `text('desktop-body-normal-medium')` from `master/ds.ts`. No raw hex, px radius or font sizes; add the token instead.
2. Build reusable pieces once (a component per file) and reuse them; do not re-implement a button inside a screen.
3. Every `FrameDef` gets `notes` for developers: states, behaviour, token usage, API and acceptance criteria, and how to build it on each target in `studio.json` (React / Next.js elements, React Native components, Flutter widgets, SwiftUI views); skip targets the project does not ship on.
4. When several frames draw one screen, on the web and a phone or in light and dark, give them the same `screen` (an id, also across files) and each a `look` that says how it differs: `screen: 'cart', look: 'Phone, dark'`. The team then sees and approves them as one screen. A state that shows other content, such as empty or an error, is a screen of its own, with its own `screen`. A screen with one frame needs neither. `specbeacon check` names a look that is missing or there twice.
5. Each screen is one component whose props set its state; `<Screen>.md` is its spec (purpose, states, fields and validation, actions, API, acceptance criteria, an Implementation section per target). Keep it current with the code.
6. Mobile screens render at 390px wide and set `platform: 'mobile'` on the file.
7. After changes: `specbeacon typecheck`; for visual checks use the MCP `screenshot_frame` tool while `specbeacon dev` runs. When the feature is done: `specbeacon check`.
8. Never show the user a new or visibly changed screen before its design review (below).

## Design review (before the user sees a screen)
The checks say that a design works, not that it is good. Do this for every new screen or concept, and for every change someone can see; skip it for changes to notes or wording only.
1. **Look.** `screenshot_frame` of the default state, the fullest state and an error or empty one. Judge the pictures, not the code.
2. **Ask, and answer honestly:**
   - Is it clear at a glance what this screen is for, and is its main action the first thing the eye finds?
   - Could it be any other product's screen if the logo were gone? Log-in, sign-up, welcome, confirmation and empty screens most often are: give them something of this brand (a picture, its colour, its shapes), not a form on a blank page.
   - Is an area empty for no reason, or crowded?
   - Is the control right for the job? Do the main task once in the prototype and count taps. Long lists to scroll, a sheet that opens from a sheet, or typing what could be picked mean the control needs another design, not another style.
   - Do the longest real texts fit, do edges line up, is the spacing even, are touch targets at least 44px on mobile?
3. **Use a design skill if you have one** (for example `design-taste-frontend`): for this review, and before the first version of a log-in or welcome page or an unusual control (time, calendar, map, range). The PRD, the tokens and the shared components win over its advice.
4. **Fix what you found and take the screenshots again.** Then show the user, and say in a line or two what the review changed and what you are still not sure about.

## Developers building from the deployed design
`specbeacon deploy` publishes the design with an index for agents (`/spec/`: frames, flows, components, tokens, token files). Developers connect their agent with `specbeacon mcp --url <deployed site>` and `STUDIO_PASSWORD`; see the studio's `docs/mcp-setup.md`. Keep specs complete: that is what their agent reads.

## Developer stack
`design/studio.json` `"stack"` names the framework and the library for each job per target, with versions (pinned at `init`; `specbeacon stack --refresh` looks up newer releases). Implementation notes name only these libraries at these versions. **Do not research or pick other libraries.** If a screen needs one that is not in the stack (audio, sign-in, maps…), ask the user which to use. They add it to `"stack"` by name (`"audio": "expo-audio"`), and `specbeacon stack --refresh` adds the version.

## Writing specs (BA and design)
Each screen's spec is `<Screen>.md` beside its component; its frames show it as `notes` (`import notes from './<Screen>.md?raw'`). Use the studio's MCP tools instead of searching for files:
- `get_spec_target` (frame link or id): which spec file the frame uses, the frames that share it, its text, and what is missing.
- `update_spec`: write one section (`## Acceptance criteria`, `## API (expected)`, `## Implementation`, …); the rest of the file stays. It creates the file when needed.
- `set_spec_source`: after writing a spec from a PRD, record that PRD and every section of it the screen is built from: the spec goes stale when one of them changes. The tool adds the PRD's current version and content hashes to the spec's `## Source`. For several specs, make one call with `records`. Never type that section by hand, and never call the tool before the spec matches the PRD.
- `check_specs`: everything missing across the design, and specs whose PRD changed since they were written. Run it after writing specs and before `specbeacon deploy`.
A complete spec has the sections in `design/studio.json` `"spec"` (default: API and Acceptance criteria required; Layout and Behaviour recommended) and one implementation note per target. Write only what the PRD says; put guesses under "Open points".

**When a PRD changes:** run `specbeacon drift --prd <path>`. For each stale spec, read the changed sections it names, update the spec and its screens, then call `set_spec_source` again (one call with `records`; without `sections` it keeps the recorded ones). Specs listed under "not the sections these specs use" are current: check once that no new rule belongs on their screens, then record them again. A field, state, rule or text the design needs and the PRD lacks goes to the PRD first.


<!-- /design-studio -->
