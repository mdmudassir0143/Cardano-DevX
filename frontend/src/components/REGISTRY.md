# Registry components

Components copied into the repository with the shadcn CLI, so the build needs no
registry network access. Registries are declared in `frontend/components.json`:

| Registry | URL template |
|---|---|
| `@watermelon` | `https://registry.watermelon.sh/r/{name}.json` |
| `@kokonut` | `https://kokonutui.com/r/{name}.json` |
| `@motion-primitives` | `https://motion-primitives.com/c/{name}.json` |
| `@bklit` | `https://ui.bklit.com/r/{name}.json` |

## Pulled

| Component | Source | Pulled | Used for | Local changes |
|---|---|---|---|---|
| `ui/button.tsx` | shadcn init (radix-vega) | 2026-12-12 | Base button, themed by the tokens | import of `cn` fixed to `@/lib/utils` |
| `kokonutui/action-search-bar.tsx` (v2.0.0, 2026-10-14) | https://kokonutui.com/r/action-search-bar.json | 2026-12-12 | Command palette (⌘K) in the shell | none yet; restyled through the shadcn variables mapped to the palette |
| `ui/sliding-number.tsx` | https://motion-primitives.com/c/sliding-number.json | 2026-12-12 | Slot clock in the rail | `type: 'spring' as const` for the typecheck |
| `charts/*` (`@bklit/bar-chart`, `@bklit/gauge-chart`, with `chart-context`, `grid`, tooltip and pattern deps) | https://ui.bklit.com/r/bar-chart.json, https://ui.bklit.com/r/gauge-chart.json (the host answers 301; the CLI follows it) | 2026-12-12 | Order-book histogram (horizontal `BarChart`, `Bar`, `BarYAxis`, `Grid`) and the collateral-ratio `Gauge` on the auction page | colour variables mapped to the palette in `styles/tokens.css`; `@types/d3-scale`, `@types/d3-shape`, `@types/d3-array` added |
| `watermelon/scrub-slider.tsx` | https://registry.watermelon.sh/r/scrub-slider.json | 2026-12-12 | Rate ladder slider | controlled (`value`/`onChange`/`step`), pointer events, slider role and arrow keys, palette colours, formatted bubble |
| `watermelon/emoji-spree-choice-chips.tsx` | https://registry.watermelon.sh/r/emoji-spree-choice-chips.json (Watermelon has no plain choice-chips item) | 2026-12-12 | Quick-rate chips | emoji and particle burst removed; single-select controlled `ChoiceChips`; spring tap kept |
| `kokonutui/file-upload.tsx` | https://kokonutui.com/r/file-upload.json | 2026-12-12 | Salt backup restore | zinc/dark classes mapped to palette, middle dots removed, `aria-label` on the input |
| `ui/morphing-dialog.tsx` | https://motion-primitives.com/c/morphing-dialog.json | 2026-12-12 | Commit confirmation | backdrop in ink, `disabled` on the trigger, exported `useMorphingDialog`, dialog title id and `aria-describedby` wired, trigger `aria-label` removed so the button keeps its own name |



## Decisions

- Wallet connection uses our own CIP-30 context, not `@meshsdk/react` (keeps the landing route and shell Mesh-free).
- `kokonutui/action-search-bar.tsx` was restyled in place: zinc and dark-mode classes replaced with palette tokens, 6 px radius, Plex Sans. The closed state is the visible "Search loans" trigger with a ⌘K hint.

## Borrow page additions (F5)

| Component | Source | Pulled | Used for | Local changes |
|---|---|---|---|---|
| `ui/transition-panel.tsx` | https://motion-primitives.com/c/transition-panel.json | 2026-12-12 | The three borrow steps | type-only imports |
| `watermelon/floating-input.tsx` | https://registry.watermelon.sh/r/floating-input-base.json | 2026-12-12 | Every borrow field | controlled value, hint and error text with aria links, unit suffix, palette colours, 6 px radius |
| `charts/gantt/*` (`@bklit/gantt-chart`, with `x-axis-hover`, `date-ranges`, `use-category-slots`, `weekends`, `deadline`, `legend/legend-context`) | https://ui.bklit.com/r/gantt-chart.json | 2026-12-12 | Coupon schedule beside the table | scales `quarter` (120 days) and `year` (400 days) added for multi-month schedules; the legend and tooltip-only dependencies that need `@base-ui/react` were not pulled |

## Loan page and portfolio additions (F6)

| Component | Source | Pulled | Used for | Local changes |
|---|---|---|---|---|
| `charts/composed-chart.tsx` with `series-bar`, `line`, `area`, `x-axis`, `y-axis`, `reference-area` and their deps | https://ui.bklit.com/r/composed-chart.json, reference-area.json | 2026-12-12 | Paid against due (hatched bars, step line, grace bands) | none; the CLI overwrote `x-axis-hover.ts` and `date-ranges.ts`, which were restored from F4/F5 |
| `charts/ring-chart.tsx`, `ring.tsx`, `ring-center.tsx` | https://ui.bklit.com/r/ring-chart.json | 2026-12-12 | Portfolio exposure by loan | none |
| Bklit waterfall | Not a separate item: `charts/waterfall.ts` plus `Bar baseKey/colorKey` in `bar-chart` | 2026-12-12 | Repayment breakdown | fills are the engraved hatch patterns (`routes/loan/Hatch.tsx`) |
| `watermelon/continuous-tabs.tsx` | https://registry.watermelon.sh/r/continuous-tabs-base.json | 2026-12-12 | Repay, Coupons, Collateral, Certificates tabs | controlled, tablist/tab roles with arrow keys, palette colours |
| `kokonutui/hold-button.tsx` (v2.0.0) | https://kokonutui.com/r/hold-button.json | 2026-12-12 | Release and Trigger default confirmation | variants replaced by `ink` and `oxblood`, palette colours, `hasPointerCapture?.` guard for jsdom |
| `shimmering-text.tsx`, `@base-ui/react` | dependencies of the Bklit chart loading label and legend | 2026-12-12 | none directly | none |

Kokonut `slide-to-confirm` was pulled and removed: hold-to-confirm covers both irreversible actions.

## Landing v2

| Component | Source | Pulled | Used for | Local changes |
|---|---|---|---|---|
| `ui/text-effect.tsx` | https://motion-primitives.com/c/text-effect.json | 2026-12-12 | Hero headline, word by word | whitespace segments render as plain spaces so a wrapped line does not start with one |
| `ui/in-view.tsx` | https://motion-primitives.com/c/in-view.json | 2026-12-12 | Per-section reveal (`Reveal` in `routes/home/Band.tsx`) | none |
| `ui/infinite-slider.tsx` | https://motion-primitives.com/c/infinite-slider.json | 2026-12-12 | Auction and rate ticker | none |
| `ui/accordion.tsx` | https://motion-primitives.com/c/accordion.json | 2026-12-12 | FAQ | `cloneElement` typing. Watermelon's accordion installs to the same path and adds a Radix dependency, so it was not used |
| `ui/animated-number.tsx`, `spotlight.tsx`, `tilt.tsx` | Motion Primitives (earlier) | | Stats band numbers; bond certificate | none |
| `charts/area-chart.tsx`, `area.tsx`, `grid.tsx`, `x-axis.tsx`, `y-axis.tsx` | Bklit (already in `charts/`) | | Clearing rate by auction in the stats band | chart colour variables set on the figure for ink ground |
| Anime.js (`animejs`) | npm | | Looping hero `ClearingStage`, guilloche rule line-draw, staggered "How a loan runs" steps | none |
| Bricolage Grotesque variable (`public/fonts/bricolage-grotesque-latin-opsz-normal.woff2`) | `@fontsource-variable/bricolage-grotesque` 5.3.2 | 2026-12-12 | Display font app-wide, replacing Bodoni Moda | the ADA sign falls back to IBM Plex Sans (its Latin Extended subset loads on demand) |

Kokonut and Watermelon pieces from earlier steps (action search bar, hold button, scrub slider, tabs, chips, floating input) stay as listed above; the landing page uses the Kokonut search bar in its header.
