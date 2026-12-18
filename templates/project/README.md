# __TITLE__ Design

Started with `design-studio init __NAME__`. Everything here is code; the studio (`design-studio dev`) draws it on a canvas, with an inspector, developer notes, flow maps and clickable prototypes.

| | |
|---|---|
| `tokens.json` | The design tokens (source of truth). Edit it, then `design-studio tokens`; never edit `generated/`. The starter values are placeholders: replace them with the brand's. |
| `studio.json` | The project's title, the prefix of its token names (`--__PREFIX__-color-…`, Flutter and Swift `<Prefix>Colors`), its Cloudflare Pages project and `targets`: the platforms developers build it in (`react`, `nextjs`, `react-native`, `flutter`, `swift`, `email`, `hono`). Targets pick the inspector's copy formats and what the developer notes cover. Optional `icon`: the project's logo (`"icon": "assets/logo.svg"`, square) in the browser tab and the sidebar, instead of the studio's. |
| `master/` | `ds.ts` (token helpers), the Foundations pages drawn from the tokens, the prototype player's toast and dialog. |
| `screens/` | Screens as components, their canvas frames (`frames.tsx`) and developer notes (`*.md`). |
| `flows.ts` | Prototype flows over the frames. |
| `prototypes/` | Interactive prototypes over the same screens. |
| `assets/` | Images. |
| `concepts/` | Concept pages: clickable pages to agree layout and style before the design screens. Listed in `concepts/index.ts`; open at `/concept/<id>`. |
| `project.ts` | The project: its files (master, one per app / platform / role) and what they contain. |

The rules for generating designs are in the workspace's `AGENTS.md`. Delete the example screens (`screens/Example.*`) when the first real screen is in.

## Sample prompts

__PROMPTS__
