Replace the <…> parts. Give a copied frame link (right-click a frame > Copy link) wherever a screen is meant.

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

**Review a design**
> Do the design review of AGENTS.md on `<link>`: look at its screenshots, say what is weak, fix it and show me before and after.

**Change a flow or prototype**
> In the <onboarding> flow, after <Verified> go to a new "<Bank details>" screen. Run specbeacon check on it.

**Review and hand-off**
> Read the spec of `<link>` and list missing states and edge cases. Then list the API calls the screen needs, with request and response shapes.
