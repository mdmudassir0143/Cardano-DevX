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

Watermelon and Bklit are registered but nothing is pulled from them in F2; the
Bklit charts and Watermelon form primitives arrive with the pages that use them.

## Decisions

- Wallet connection uses our own CIP-30 context, not `@meshsdk/react` (keeps the landing route and shell Mesh-free).
- `kokonutui/action-search-bar.tsx` was restyled in place: zinc and dark-mode classes replaced with palette tokens, 6 px radius, Plex Sans. The closed state is the visible "Search loans" trigger with a ⌘K hint.
