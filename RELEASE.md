# Releases

Newest first. Written by CI on every merge to `main` (`scripts/release.mjs`) from the commit messages since the last
release. `design-studio update` prints the entries newer than the version you had. A line starting with
**Needs action** says what to change in an existing workspace's `design/` folder.

## 0.50.0 (2027-01-02)
- Take colours, radius and fonts from the CSS variables of the app that a design starts from
- Token names like 2xl give code that compiles, and a second app's values are named

## 0.49.0 (2027-01-02)
- Start the design from the app that is already in the folder, when the user confirms

## 0.48.4 (2027-01-02)
- Load the studio's fonts when it is installed in a project

## 0.48.3 (2027-01-02)
- Find a hairline when zoomed out, and look through fully transparent shadows and gradients

## 0.48.2 (2027-01-02)
- Pick the element under the pointer, not a link stretched over its card
- Skip only an unseen pseudo-element, so badges, icons and overflowing text stay selectable

## 0.48.1 (2026-12-31)
- A picture of a frame shows what a canvas draws, such as a chart
- Export_node finds the first element of a frame, and one beside it

## 0.48.0 (2026-12-31)
- The help of update says what it does for an install from npm
- Dev and publish say when a newer version is out

## 0.47.1 (2026-12-31)
- A copied reference finds the same field where its frame is drawn alone
- Screenshot_frame finds an element by a selector that starts at its frame

## 0.47.0 (2026-12-31)
- A page with many 3D frames no longer loses its panels when zoomed out
- Remove Follow from the canvas
- Copy an element's text, or a reference to it, from the right-click menu

## 0.46.1 (2026-12-29)
- Say what is open source, and how to report a problem or send a change
- Correct commands and lists that were wrong as written

## 0.46.0 (2026-12-29)
- Say at the end of init and before the first publish what stays on your computer and what is sent

## 0.45.0 (2026-12-27)
- Open a design on its first screens instead of its colours and type
- Bring the design rules to Claude Code where a CLAUDE.md keeps it from reading AGENTS.md
  - **Needs action**: run update-rules in each workspace that has a CLAUDE.md, then restart the agent.
- Keep the letters of a project name when their marks go
- Show an interactive prototype on a phone
- Take an agent's screenshot without waiting for every frame of the page
- Publish only the pictures of frames that changed, and open a large page at once
  - **Needs action**: publish again for a design to open faster; versions already published stay as they are.
- A link to a frame on the first page opens on that frame

## 0.44.1 (2026-12-26)
- Save the files an agent asks for into its project
- Replace a file only when save_to names it, and keep to the project through links
- Save a file whole, and never over one that another agent has just written
- Refuse a save_to that goes back out of a folder that does not exist

## 0.44.0 (2026-12-26)
- Keep the studio's class names out of the designs it draws
- Send agents a light picture of a long or heavy frame
- Ask what a design is for, and start one for the web without an answer
- Leave a design's own dialogs alone, and mark hotspots without a class
- Show a long frame from its first pixel to its last, and one part of it on request
- Say how to start for phones, and read --targets=nextjs
- Say which class names of a design are its own
  - **Needs action**: a frame with a class that the studio has too (chip, link, panel, section, box, label, row and others) no longer gets the studio's look, and shows what your own css says. Its approval stays, so look at such frames once.
- Find a part among all the elements of a frame, and take --title=-h as a title

## 0.43.3 (2026-12-26)
- Run where the install cannot be written
- Skip the dev server's sandbox test on Windows

## 0.43.2 (2026-12-25)
- A frame's page is no longer blank when its title, notes or code hold a dollar sign before a quote
- The page that draws frames together is no longer blank in a build made on a Mac
- Let the studio of the MCP test answer whoever asks its port first
- Update-rules writes a design's title with a dollar sign as it is

## 0.43.1 (2026-12-24)
- Publish's small pictures show each frame scrolled as it is, once it has settled

## 0.43.0 (2026-12-24)
- Hints and help name the command by the name it was called with (sb or specbeacon)
- Sb has a bin entry of its own, and lines meant for an agent say specbeacon

## 0.42.1 (2026-12-23)
- Let the page ring an open comment's pin without moving the view

## 0.42.0 (2026-12-23)
- build: Write only the first line of each frame's notes in spec/index.json, and warn near the hosted studio's limits
- index: First line of notes gives itself again, whatever its indent
- publish: Stop when the design's code cannot be run, because such a version ends every approval of its branch
  - **Needs action**: run `specbeacon update-rules` in each workspace, so that its agents leave --end-approvals to you.
- publish: Stop whenever a design has frames and none of them has a hash
  - **Needs action**: run `specbeacon update-rules` in each workspace, so that its agents know when publish stops.

## 0.41.0 (2026-12-23)
- Give each frame of the build's index its width, for a host that draws a box before the picture is there

## 0.40.0 (2026-12-23)
- Draw the frames of one screen together at /together/, with a mark and a seen for each look

## 0.39.0 (2026-12-23)
- Say which frames show the same screen and how each differs, and see when a frame changed only in style
  - **Needs action**: run `specbeacon update-rules` in each workspace, so that its agents know the two fields.

## 0.38.0 (2026-12-23)
- Publish's small pictures show a frame whole, up to 12 times its width, and the index marks a cut one

## 0.37.2 (2026-12-23)
- Upload a publish in a third of the time
- Wait for the first token build before reading it

## 0.37.1 (2026-12-23)
- Tell agents to publish with a note
  - **Needs action**: run `specbeacon update-rules` in each workspace, so its agents publish with a note.

## 0.37.0 (2026-12-23)
- Send a note on what changed with a published version

## 0.36.0 (2026-12-23)
- Let the page around a build set the colour of its pins
- Take the pictures of a publish in seconds, not minutes
- Keep one's place when a panel opens

## 0.35.0 (2026-12-22)
- Publish small pictures of the frames for the team's lists

## 0.34.0 (2026-12-22)
- Ring the pin whose comments are open

## 0.33.5 (2026-12-22)
- Dock the side panels to the window's edges

## 0.33.4 (2026-12-21)
- What a first publish by someone new ran into

## 0.33.3 (2026-12-21)
- Name it specbeacon, and send readers to pages they can open

## 0.33.2 (2026-12-20)
- A screen counts as changed only for the rules that can reach it

## 0.33.1 (2026-12-20)
- The studio opens in a project that has vite 8

## 0.33.0 (2026-12-20)
- A framed studio says which frame is in view, and folds the inspector earlier
- Find a hotspot on a summary too
- A merge during a release no longer stops the releases after it

## 0.32.0 (2026-12-20)
- Sb is the specbeacon command for short

## 0.31.0 (2026-12-20)
- MCP server lists new frames at once, and screenshots say why they fail
- Links to a prototype flow open that flow
- --help after a command prints the help instead of running it
- Web prototypes say browser window instead of phone
- A spec goes stale only when the PRD sections it uses change
  - **Needs action**: run `specbeacon drift --upgrade` once in each workspace, so the sources recorded before this version are compared by section too.
- Specbeacon check clicks through the whole design and lists what is broken
- Design review before a screen is shown, and the answer to "PRD or spec?"
  - **Needs action**: run `specbeacon update-rules` in each workspace, so its agents follow the design review and use `specbeacon check`.
- Publish and live-tokens tests pass whatever runs beside them

## 0.30.1 (2026-12-20)
- Point to the docs at studio.tnodes.com and cut what they cover

## 0.30.0 (2026-12-20)
- Two fingers zoom the canvas on a touch screen
- The side panels fold in a narrow window, so a phone shows the design

## 0.29.1 (2026-12-19)
- Follow reaches frames whose ids helpers build
- Follow and the changes list survive page reloads

## 0.29.0 (2026-12-19)
- Publish without copying an id, and add browse, status and logout
- Sign in again when the site ends a sign-in, and count only design/ for drafts

## 0.28.0 (2026-12-19)
- The package no longer installs a design-studio command
  - **Needs action**: in workspaces made with specbeacon before 0.27.0, run specbeacon setup-mcp --force, because their MCP configs start design-studio. Then restart the agent.

## 0.27.0 (2026-12-19)
- The command is specbeacon; design-studio still works
  - **Needs action**: run specbeacon update-rules in each workspace so agents use the new name. In a clone of the studio, run npm link once first.

## 0.26.0 (2026-12-19)
- Comment pins from the page around the studio, and the place a person clicks
- Comment pins no longer restyle a design's own "pin" class

## 0.25.0 (2026-12-19)
- Design-studio login and publish, for a team at the hosted studio
  - **Needs action**: run design-studio update-rules to tell agents about publish.
- Login names the part of the hosted studio it signs in to
- Publish goes on when renewing the sign-in fails for a moment

## 0.24.2 (2026-12-19)
- The MCP read tools are a module that a Worker can run too
- Say which design tools only read, so agents need not ask before each call
- Screenshot_frame, get_spec_target and check_specs say that they only read

## 0.24.1 (2026-12-18)
- The dev server builds a tokens.json save that comes right after the last one

## 0.24.0 (2026-12-18)
- A content hash for each frame in the build's index, so a host can tell which frames a build changed
- Frame hashes through a symlinked project folder, and import.meta.url in strings
- Frame hashes follow new URL, ?inline CSS and package @imports as Vite does
- Four Vite forms no longer stop the hashing of every frame
- Frames that use hooks get a hash, as the canvas draws them

## 0.23.0 (2026-12-18)
- Builds carry no origin, so one build serves from any host
- Copied specs get the site's address back

## 0.22.0 (2026-12-18)
- Swift (SwiftUI) target: tokens.swift, SwiftUI copy format, SwiftUI token names in specs and MCP
  - **Needs action**: run design-studio update-rules to add Swift to the workspace rules; add swift to targets (studio.json or a file's targets) to generate tokens.swift.

## 0.21.0 (2026-12-18)
- Live activity stream in dev, live tokens, and a format picker with framework logos
- Publish to npm without the --provenance flag

## 0.20.0 (2026-12-18)
- Studio icon in the browser tab and sidebar, replaceable with the project's logo

## 0.19.0 (2026-12-18)
- MCP asset tools, so developers get images, icons and fonts without asking a designer
  - **Needs action**: run `design-studio deploy` again for each deployed design, so developers can download its files with `get_asset`. Frames do not need to be regenerated.

## 0.18.1 (2026-12-17)
- Copy spec as markdown, root tsconfig and TS 6 baseUrl

## 0.18.0 (2026-12-16)
- Hono target; live player shows each screen's own decisions, rounds the overlay layer

## 0.17.0 (2026-12-16)
- Run the tests before publishing
- Pin the wrangler version that deploy runs
- One password per person on a deployed studio (STUDIO_USERS)
- Register the MCP server for opencode too
  - **Needs action**: run design-studio setup-mcp in existing workspaces to add the server for opencode
- Release only from main
- Taking access back also needs the older deployments deleted

## 0.16.0 (2026-12-16)
- Specs record the PRD they were written from; design-studio drift lists specs whose PRD changed since
  - **Needs action**: run `design-studio update-rules` in each workspace to get the new rule for PRD changes

## 0.15.0 (2026-12-15)
- Developer stack: init pins current library versions per target in studio.json; design-studio stack --refresh proposes newer releases; spec agents name only stack libraries
  - **Needs action**: run design-studio stack --refresh (then --yes) in existing workspaces to create their stack, and design-studio update-rules.

## 0.14.0 (2026-12-15)
- Email target: Email copy format with resolved inline styles, tokens.email.json, Email implementation notes in specs
  - **Needs action**: set targets: ['email'] on email files in design/project.ts, then design-studio tokens; run design-studio update-rules.

## 0.13.0 (2026-12-15)
- Design-studio update-rules refreshes the design rules in a workspace's AGENTS.md
  - **Needs action**: run design-studio update-rules in each workspace, then restart the agent.

## 0.12.0 (2026-12-15)
- Targets are inherited: project -> main file (parents in project.ts) -> sub-file; a file's own targets override
  - **Needs action**: none; projects without parents behave as before. To give a main file's sub-files their platforms, add parents: { '<main file>': { targets: [...] } } to design/project.ts.

## 0.11.1 (2026-12-15)
- README and USAGE for per-file targets and generated token files

## 0.11.0 (2026-12-15)
- Per-file targets (FileDef.targets): specs, inspector tabs and check_specs cover only a file's platforms; only the token files of targets in use are generated
  - **Needs action**: set targets on files in design/project.ts where they differ from studio.json (e.g. a mobile app ['react-native'], an admin site ['nextjs']). Token files of targets no file uses are removed from design/generated on the next design-studio tokens.

## 0.10.0 (2026-12-15)
- Default targets are React Native and Flutter (React / Next.js only when a project lists them)
  - **Needs action**: projects without "targets" in design/studio.json no longer get React / Next.js copy formats or spec notes; add "react" or "nextjs" to targets for a web app.

## 0.9.0 (2026-12-15)
- Spec tools for BA and design in the MCP server: get_spec_target, update_spec, check_specs

## 0.8.0 (2026-12-15)
- Init registers the MCP server for Claude Code and Kiro; design-studio setup-mcp for existing workspaces

## 0.7.0 (2026-12-14)
- Copy links to sections and groups from the sidebar's screen list

## 0.6.0 (2026-12-14)
- Copy links to files and pages from the sidebar (right-click), with .md specs for agents
  - **Needs action**: redeploy (design-studio deploy) so file links work on the deployed site.

## 0.5.0 (2026-12-14)
- Section links (right-click a section > Copy section link) for people and agents; frame pages use the canvas's exact frames

## 0.4.1 (2026-12-14)
- ci: Check that every script parses before releasing (0.2.0 to 0.3.1 shipped a deploy.mjs with a syntax error)

## 0.4.0 (2026-12-14)
- deploy: Check the Cloudflare login, create the Pages project and set the password before building; print the site's URL
  - **Needs action**: none. Projects deployed before keep their password; the first deploy writes .design-studio/deploy.json (already git-ignored with .design-studio/).

## 0.3.1 (2026-12-14)
- README and USAGE for developers, targets, token files and inspector formats

## 0.3.0 (2026-12-14)
- Remote MCP for developers, React / React Native tokens and inspector formats, project targets
  - **Needs action**: redeploy existing designs (design-studio deploy) so developers' agents can read them; optionally add "targets" to design/studio.json (react, nextjs, react-native, flutter).

## 0.2.2 (2026-12-12)
- Move checkout and setup-node to v7 (Node 24)

## 0.2.1 (2026-12-12)
- publish workflow: skip versions already on npm
- Release on every merge to main (version bump, RELEASE.md, npm publish)

## 0.2.0
- `projects/` (local test projects) and project-specific tooling are git-ignored and not in the npm package.
- `design-studio` command, installed once (`npm install -g @kaishj91/ai-first-design-studio`, or `npm link` from a clone); each PRD workspace keeps only `design/` (`init`, `dev`, `build`, `tokens`, `typecheck`, `deploy`, `mcp`).
- `design-studio update` (git pull for a clone, `npm install -g` for the npm package) and `--version`.
- Sample prompts in `init` and the READMEs; the starter has a `concepts/` folder.
- The project's Cloudflare Pages project is `deploy` in `studio.json`. **Needs action** (workspaces made before 0.2.0 from `npm run new-project`): none, those were projects inside the studio repo.

## 0.1.0
- First version: canvas, inspector, prototype player, example project.
