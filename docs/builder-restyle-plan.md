# The builder in the new font and colors

## Context

The landing page and the text pages now follow Marjorie Corman Aaron's site (commits `2f4321b`, `43c11cd`): Avenir Next with a Nunito Sans fallback (`--font-brand`), red bars (`--brand-red`), links in the text color. The builder still uses Arial (`body` in `src/app/globals.css`) and blue accents. This brings the builder in line, then checks that text still fits on the tree, then retakes the screenshots that show the builder.

## Decided

| Question              | Decision                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accent in the builder | Blue stays for selection, focus, primary buttons and the user's chat messages. Brand red only for brand elements ("chrome")                                                                                         |
| Why not red           | Chance nodes are rose (`NodeTypes.tsx`), and errors and warnings are red (`WarningCircle.tsx`, `ChatMessage.tsx`, `Chat.tsx`). A red selection would be hard to see on a chance node and read as an error elsewhere |

## Steps (one commit each, when asked)

### 1. Font

- `globals.css`: `body` from `Arial, Helvetica, sans-serif` to `var(--font-brand)`. Builder text at regular weight; the toolbar title (`Toolbar.tsx:280`) semibold, as on the landing page. Then `font-brand` on `StaticPage` is redundant; remove it.
- `src/lib/export.ts:396`: the "Made with TreeDecisions.app" mark is drawn on a canvas in `Geist`. Use the font of the page instead (read `getComputedStyle(document.body).fontFamily`), so it matches and works with the fallback.
- `layout.tsx`: Geist and Geist Mono become unused if nothing uses `font-sans` or `font-mono` (none found by grep; check again). Remove their loading if so.
- Exports (PNG, PDF via `html-to-image` and `jspdf`): check that an export renders in Avenir Next, and in Nunito Sans with the fallback forced.

### 2. Fit of the text

The canvas has numbers measured in Arial:

- `src/lib/edge-step.ts`: `LONG_STEP_PX = 76`, `TERMINAL_TEXT_PX = 80` ("-$43K P=20.0%" measured 77px small, 94px large), `TERMINAL_TEXT_HALF_HEIGHT_PX = 20`. Measure the same text in Avenir Next and Nunito Sans at both label sizes, take the wider, and update the constants and `edge-step.test.ts`.
- Node labels above nodes are `whitespace-nowrap` (`NodeTypes.tsx:81`); edge labels and notes (`NoteNode.tsx`) wrap or overflow by width. `DEFAULT_NODE_HEIGHT` in `src/lib/layout.ts` is measured from rendered nodes.

Review, before and after, with screenshots in the dev app:

- Trees: Hapless Harvest (`src/data/reference/hapless-harvest-defense-with-costs-tree.json`) and one large generated tree; small and large label size; light and dark; Avenir Next and forced fallback.
- Look for: labels overlapping edges or each other, values of terminal nodes crossing a vertical edge segment, text cut off.
- Other UI: toolbar, left panel (tree list), Create dialog, Issues, Chat, Histogram, context menus. Look for wrapped buttons and truncated names.

### 3. Colors

- Brand red in the builder's chrome only: try the toolbar title with a short red bar under it, like the landing page. Judge in the browser; drop if it looks busy.
- Try one step darker for the blue of primary buttons and the tree list button (`bg-blue-500/600` → `bg-blue-600/700` in `LeftSidePanel.tsx`, `CreateDialog.tsx`, `Chat.tsx`), to sit better with the red and the type. Keep only if better. Selection on the canvas stays `blue-500` for visibility.
- Background of the builder unchanged.

### 4. Screenshots

- Quick Start: the nine PNGs in `public/quick-start/` (`evtree-quick-start-1.png` … `-9.png`), shown in `src/app/quick-start/page.tsx`. Retake each with the same framing and pixel size, in light mode, after steps 1–3. Compare old and new side by side before replacing.
- User Guide PDF: `public/user-guide/TreeDecisons User Guide.pdf` is made outside the repo, and is already out of date (TODO in `user-guide/page.tsx`). I can make the new screenshots; whoever edits the PDF's source puts them in. Ask where that source is.

## Verification

- `npx tsc --noEmit`, `npm run lint`, `npx jest` (edge-step tests updated with the new constants).
- Dev app screenshots as listed in step 2, before and after, shown to the user.
- One PNG and one PDF export, in both fonts.
- State plainly what was not checked (e.g. Windows rendering of Nunito Sans is only simulated by forcing the fallback on the Mac).
