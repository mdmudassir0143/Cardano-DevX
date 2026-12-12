# Gilt frontend design

Status: draft for approval. Replaces the page list in plan Task 13 and adds a
visual system, a motion plan, a library map and a quality loop. The protocol
semantics, privacy rules and Task 13 tests still apply unchanged.

## 1. Intent

Gilt is a sealed-bid rate auction for loans to Cardano project and DAO
treasuries. Lenders seal a rate, reveal it after the deadline, and every winning
lot lends at one clearing rate. Winners get CIP-113 bond certificates that pay
coupons; the borrower's collateral is escrowed until the loan is repaid.

The frontend has three jobs, in order:

1. **Make sealed-bid price discovery visible in ten seconds.** A first-time
   visitor (a hackathon judge, a DAO treasurer, a lender) watches sealed bids
   open and a single rate clear, and understands the product without reading.
2. **Run the whole lifecycle from a browser wallet** on preprod: create a
   request, commit and reveal bids, fund, repay, claim and redeem coupons,
   default and recover, release, transfer certificates.
3. **Look like a finished financial product,** not a hackathon template.

### Goals

- One memorable signature moment: the clearing animation (landing hero, and
  the same component live on the auction page when an auction closes).
- A distinct identity drawn from the subject: gilt-edged bonds, engraved
  security printing, sealed envelopes.
- Every on-chain action reachable with honest state: what is pending, what is
  confirmed, what failed and how to fix it.
- Production quality floor: responsive to 375 px, keyboard accessible, reduced
  motion respected, WCAG AA contrast, fast first load.

### Non-goals

- A light/dark theme toggle. The palette is fixed by design (see §3).
- Mobile wallet connection flows. Mobile is fully readable and the layout
  works, but CIP-30 signing is a desktop-extension flow.
- Server components, SSR or a backend. It is a static Vite SPA reading the
  chain through Blockfrost or Koios.
- The Midnight attestation UI (Task 16 adds it if that task ships).

### Anti-goals (a failure even if it works)

- Any rate, salt or nonce leaving the browser before the reveal phase.
- The histogram or any per-rate information visible while bidding is open.
- A page that could be mistaken for a generic DeFi dashboard or SaaS template:
  rows of identical rounded cards, gradient washes, fade-up-on-scroll for every
  section, all-caps eyebrow labels, a monospace face for data labels, arrows
  appended to buttons.
- Motion that does not explain a state change.

## 2. Constraints

- Plan Task 13 stays the contract: Vite + React + TypeScript, `@meshsdk/react`
  CIP-30, React Router, `gilt-off-chain` via `file:../off-chain`,
  `frontend/.env.example` with `VITE_NETWORK`, `VITE_BLOCKFROST_PROJECT_ID`,
  `VITE_KOIOS_URL`, `VITE_DEPLOYMENT`; provider is Blockfrost when the key is
  set, else Koios; `just frontend` starts it.
- The three Task 13 tests remain: `CommitForm never calls fetch with rate or
  salt`, `Reveal uses derived salt when storage empty`, `Histogram hidden while
  Bidding`.
- Salt derivation is `deriveSalt` from off-chain (CIP-8 `signData`), backup is a
  local download/upload, storage is `localStorage` only.
- The libraries are the user's choice and all of them are used where they are
  strongest: Motion Primitives, Watermelon UI, Kokonut UI, Bklit UI, Anime.js.
  Styling is Tailwind CSS v4 with a shadcn/ui base, which all four component
  sources install into through the shadcn CLI.
- Hackathon deadline 13 Dec 2026 18:00 UTC.

## 3. Visual identity: "security print"

The name is the brief. Gilt-edged securities were engraved paper certificates
with gold edges, guilloché rosettes and fine-line borders, printed so they could
not be forged. Sealed bids are wax-sealed envelopes. The identity borrows that
vernacular instead of the usual crypto look.

**The one bold thing:** engraved guilloché line-work (generated SVG, not
images) and the gilt foil edge. It appears in exactly three places: the hero
stage, bond certificates, and the clearing line. Everything else is quiet.

### Palette

| Name | Hex | Use |
|---|---|---|
| Security paper | `#ECEFE8` | Landing background, certificates, documents. Cool, faintly green, not cream. |
| Engraver's ink | `#14263A` | App shell background, body text on paper. A blue ink, not a tinted black. |
| Guilloché green | `#5F7F78` | Fine line-work, rules, secondary text on paper, chart grid. |
| Gilt | `#B8913A` → `#E3C878` | Foil gradient, used only on the clearing line, certificate edges, the winning-bid stamp. Never for buttons or links. |
| Seal oxblood | `#7A2430` | Wax seals on sealed bids, the default/penalty state. Nowhere else. |
| Verdigris | `#2F7D63` | Confirmed, winning, repaid, on-schedule. |

Ink-on-paper is the landing, the certificates and the prospectus panels. The
app shell is paper-on-ink: the same two colours swapped, so the product reads
as one printed object seen in two lights. Interactive controls use ink/paper
contrast and a 2 px focus ring in verdigris; gilt is reserved for money that has
been settled.

Contrast is checked for every text pairing (AA minimum, AAA for body text on
paper).

### Type

- **Bodoni Moda** (display, variable optical size): the product name, page
  titles, and every rate and amount shown large: `8.00%`, `₳ 400`. Didone
  contrast is the engraved-banknote voice. Lining tabular figures.
- **IBM Plex Sans** (UI and body), with **IBM Plex Sans Condensed** for dense
  tables and the order-book ladder. All numbers use `font-variant-numeric:
  tabular-nums`. No monospace face anywhere; hashes and loan ids are set in
  Plex Sans Condensed and truncated in the middle (`a1f3…9c02`).
- Scale (1.25, base 16 px): 12.8 / 16 / 20 / 25 / 31.25 / 39 / 61 / 95 px.
  Display sizes only for rates, amounts and page titles. Sentence case
  everywhere; no all-caps labels, no letter-spaced eyebrows.
- Body line length ≤ 70 characters; body line height 1.55 on paper, 1.45 on
  ink.

### Shape, line and depth

- Radius encodes object type: certificates and envelopes are 2 px (paper), form
  controls 6 px, popovers and dialogs 10 px. No uniform radius.
- Depth is a printed edge, not a shadow: a 1 px guilloché-green rule plus a
  2 px offset hairline. The only real shadow is under a lifted certificate in
  the morphing dialog.
- Rules carry meaning: a double rule separates terms from actions in the
  prospectus; a single rule separates rows.

### Layout principles

- Left-aligned everywhere except the certificate face, which is centred like a
  real bond.
- Data before decoration: the auction page is an order-book ladder, not cards.
- A 12-column grid with 24 px gutters; the app uses a fixed 248 px left rail.

## 4. Pages

### 4.1 Landing `/` (ink on paper)

```
┌──────────────────────────────────────────────────────────────────────┐
│ Gilt                                   Auctions  Borrow  Portfolio  [Connect] │
├──────────────────────────────┬───────────────────────────────────────┤
│ Sealed bids set the rate     │   ╭─ guilloché rosette field ───────╮ │
│ on treasury loans.           │   │ 15.00% ┤                        │ │
│                              │   │ 10.00% ┤ ✉✉                     │ │
│ Lenders seal a rate and      │   │  8.00% ┤━━━━━━━ gilt clearing ━━│ │
│ reveal it after the deadline.│   │  5.00% ┤ ▇▇▇▇                   │ │
│ Every winning lot lends at   │   │                                 │ │
│ one clearing rate, enforced  │   ╰─ "Auction #a1f3 cleared 8.00%" ─╯ │
│ by Cardano scripts.          │                                       │
│ [Browse auctions] [Borrow]   │   replay ⟲                            │
├──────────────────────────────┴───────────────────────────────────────┤
│ Open auctions (order-book table: treasury, size, phase, time left,   │
│ fill sparkline, clearing or "sealed")                                │
├──────────────────────────────────────────────────────────────────────┤
│ What a lender holds: one specimen bond certificate, centred,         │
│ guilloché border, gilt edge, real terms of the demo loan             │
├──────────────────────────────────────────────────────────────────────┤
│ How a loan runs: a horizontal timeline that IS a sequence            │
│ (request → sealed bids → reveal → clearing → funding → coupons)      │
└──────────────────────────────────────────────────────────────────────┘
```

- **Hero stage (the signature moment, Anime.js timeline, about 6 s):**
  1. Guilloché rosette field draws in (stroke-dashoffset via Anime.js
     `createDrawable`), 600 ms.
  2. Wax-sealed envelopes drop onto the rate ladder, staggered, with no rate
     shown, only the count ("9 sealed bids").
  3. Reveal: seals crack (SVG path split), each envelope slides to its rung and
     becomes a histogram bar (horizontal, rate on the y axis, like an order
     book).
  4. The gilt clearing line sweeps down from the highest rate, accumulating
     lots until the target is filled, and settles at the clearing rate. The
     number counts to `8.00%` (Motion Primitives `AnimatedNumber`).
  5. Winning lots below the line get a gilt edge; the marginal rung shows the
     partial take; losing lots fade to guilloché green.
  6. Holds the final frame. A small "replay" control restarts it.
- **Data:** the hero replays the real histogram of Gilt's first preprod loan
  (Task 14), read from the chain. If it is unavailable, a bundled fixture of the
  same shape is used and labelled "example auction".
- **Reduced motion:** the final frame renders statically with the same labels.
- **Open auctions** is a table, not cards: columns treasury, size (lots × lot),
  phase, time left (Motion Primitives `SlidingNumber` countdown), fill
  (Bklit `Sparkline` of reveals over time once revealing), rate ("sealed" until
  clearing). Rows open the auction page.
- **Specimen certificate:** the same `BondCertificate` component the portfolio
  uses, with demo terms, under a Motion Primitives `Tilt` with a light
  `Spotlight` sheen across the foil edge on pointer move only.
- **Lifecycle timeline:** a genuine sequence, so it is numbered. Watermelon
  stepper/timeline component restyled.

### 4.2 Auction `/auction/:loanId` (paper on ink)

```
┌ rail ┬─────────────────────────────────────────────────────────────┐
│      │ Treasury name   loan a1f3…9c02           phase ●○○○  12:04  │
│      ├────────────────┬──────────────────────────┬─────────────────┤
│      │ Prospectus     │ Order book               │ Your bid        │
│      │ (paper panel)  │                          │                 │
│      │ size 4 × ₳100  │ BIDDING: sealed stack    │ rate ladder     │
│      │ max 20.00%     │   ✉ × 9  (count only)    │  [ 7.50% ]      │
│      │ tick 0.50%     │                          │  lots ‹ 2 ›     │
│      │ periods 3      │ REVEAL/CLEARED: Bklit    │ commit 2 bids   │
│      │ collateral     │ horizontal bar chart,    │                 │
│      │  10 003 HOSKY  │ gilt clearing line,      │ salt backup     │
│      │ ratio gauge    │ marginal rung split      │                 │
│      │ schedule table │                          │                 │
│      ╞════════════════╧══════════════════════════╧═════════════════╡
│      │ Activity: commits, reveals, close, funding (live list)      │
└──────┴─────────────────────────────────────────────────────────────┘
```

- **Phase header:** four-stage phase indicator (Bidding, Reveal, Clearing,
  Funding) with a `SlidingNumber` countdown to the next deadline. Phase changes
  are announced in an `aria-live` region.
- **Prospectus panel:** paper document with the loan terms, a Bklit `Gauge` for
  collateral ratio (from user-entered prices, labelled as such), and the
  repayment schedule from `due(k)` as a table.
- **Order book:**
  - While Bidding: only the count of sealed envelopes, drawn as a stack. The
    histogram component is not mounted (test `Histogram hidden while
    Bidding`).
  - From Reveal: Bklit bar chart (horizontal) of the histogram, updating as
    reveals land.
  - After Close: the same Anime.js clearing sequence as the hero plays once on
    the real data, then rests.
- **Your bid panel (lender):**
  - Rate ladder: a vertical tick ladder clamped to `tick` and `max_rate`
    (Watermelon slider + choice chips for quick rates); lots stepper.
  - Commit: builds with `commitBids`; salts derived locally; a Motion
    Primitives `MorphingDialog` confirmation that shows exactly what is sent
    on-chain (commitment hash, lot amount) and states that the rate stays in
    this browser.
  - Salt backup: download a JSON file; restore by upload (Kokonut file input);
    "Re-derive from wallet" calls `deriveSalt` (test `Reveal uses derived salt
    when storage empty`).
  - During Reveal: one primary action, "Reveal my bids", with the retry on
    contention handled by the builder.
  - After Close: wins and losses per bid, with Fund or Refund buttons.
- **Borrower view** of the same page: Cancel (before commit deadline), Close
  (after reveal deadline), and funding progress.

### 4.3 Borrow `/borrow` (paper on ink)

A three-step form inside a Motion Primitives `TransitionPanel`: terms, then
collateral, then review. Steps are a real sequence, so they are numbered.

- Terms: lot size, target lots, min fill, max rate, tick, periods, interval,
  deadlines. Inputs from Watermelon, each with the protocol bound shown inline.
- Collateral: asset picker from the wallet, quantity, and user-entered prices;
  Bklit `Gauge` shows the ratio live.
- Review: a draft `BondCertificate` and the full repayment schedule (Bklit
  `Gantt` chart of coupon dates, with the schedule table beside it), the
  borrower authorization type (key, smart wallet, DAO), and the create button.
- Refuses a smart-wallet script hash as `payout` (design §6a.1), with the fix
  stated in the error.

### 4.4 Loan `/loan/:loanId` (paper on ink)

- Header: status (On schedule, Late, Defaulted, Repaid, Released) with the
  verdigris / oxblood semantic colours.
- **Paid vs due:** Bklit `Composed` chart: bars for cumulative paid, step line
  for `due(k)` computed with funded lots; grace windows shaded.
- **Repayment breakdown:** Bklit `Waterfall` (principal, coupons, fee).
- Tabs (Watermelon animated tabs): Repay, Coupons, Collateral, Certificates.
  - Repay: amount capped at `due(periods)` with funded lots; disabled after
    release with the reason.
  - Coupons: claimable steps, claimed, redeemed; Claim and Redeem.
  - Collateral: Release (borrower), Trigger default (anyone, when overdue),
    Recover (holders) with the pro-rata share shown before signing.
  - Certificates: the holder's certificates as `BondCertificate` faces.
    Clicking one opens a `MorphingDialog` with Transfer.

### 4.5 Portfolio `/portfolio`

The connected wallet's bids (sealed, revealed, won, lost), certificates and
coupons, plus loans it borrows. Bklit `Ring` chart of exposure by loan. Empty
states say what to do next ("You have no bids. Open auctions are listed on the
Auctions page.").

### 4.6 App shell

- Left rail with Auctions, Borrow, Portfolio; network badge (preprod); a slot
  clock.
- Kokonut action search as a command palette (⌘K) to jump to a loan id or
  treasury.
- Wallet connect via `@meshsdk/react`, restyled; shows balance and the stake
  credential that receives certificates.
- Transaction toasts with three honest states: building, waiting for
  signature, submitted (with explorer link), confirmed, or failed with the
  validator reason mapped to plain language.

## 5. Library map

| Library | Used for | Not used for |
|---|---|---|
| **Anime.js (v4)** | The clearing sequence (hero and live close), guilloché line drawing on certificates when minted (`createDrawable`), wax-seal crack. One shared `ClearingStage` component driven by real histogram data. | Generic entrances, hovers, page transitions. |
| **Motion Primitives** | `AnimatedNumber` for rates and amounts, `SlidingNumber` countdowns, `MorphingDialog` (bid confirm, certificate detail), `TransitionPanel` (borrow steps), `Tilt` + `Spotlight` on the specimen certificate. | Text effects on headlines, scroll reveals. |
| **Watermelon UI** | Form primitives, sliders, choice chips, steppers, animated tabs, dropdowns, tooltips, table/list components; one dashboard block as a starting skeleton for Portfolio, restyled. | Its hero/marketing blocks (the hero is bespoke). |
| **Kokonut UI** | Action search (command palette), file upload (salt restore), its slide-to-confirm or hold-to-confirm button style for irreversible actions (trigger default, release). Builder confirms each exists in the registry and picks the nearest equivalent if not. | AI chat components. |
| **Bklit UI** | Horizontal bar (histogram), sparkline (auction table), gauge (collateral ratio), composed (paid vs due), waterfall (repayment), gantt (coupon schedule), ring (portfolio exposure). All themed through the palette CSS variables. | Decorative charts with no data. |

All registry components are copied into `frontend/src/components/` by the
shadcn CLI and restyled to the tokens; nothing keeps its default look.

## 6. Motion rules

- One orchestrated moment per page: the clearing sequence. Everything else is
  motion that answers an action (confirming, expanding, a number changing).
- Durations: 120 ms for control feedback, 240 ms for panels, 6 s for the
  clearing sequence. Easing: Anime.js `out(3)` for settles, springs only for
  the dialog morph.
- `prefers-reduced-motion`: numbers jump to their value, the clearing stage
  renders its final frame, dialogs cross-fade.
- No scroll-triggered entrance animations.

## 7. Copy

Plain, active, sentence case. The action keeps its name through the flow:
"Commit 2 bids" → toast "2 bids committed". Errors say what happened and how to
fix it: "This rate is above the 20.00% maximum. Pick 20.00% or lower." Validator
failures are mapped to such messages from the builders' pre-checks. No
exclamation marks, no "Oops".

## 8. Quality loop (the "100%" bar)

Built and then iterated until a fresh reviewer finds no Major issues, at most
four rounds:

1. **Screenshots:** every page at 1440, 1024, 768 and 375 px, each auction phase
   (Bidding, Reveal, Cleared, Failed, Cancelled) and each loan status, captured
   with headless browser automation against fixture data.
2. **Design critique** by a fresh reviewer against this document: hierarchy,
   spacing rhythm, type scale use, palette discipline, template tells listed in
   §1, copy.
3. **Accessibility:** axe-core with zero serious violations; keyboard-only run
   of commit, reveal and repay; visible focus everywhere; reduced motion.
4. **Performance:** Lighthouse performance ≥ 90 on the landing page; route-level
   code splitting so Mesh and the off-chain bundle load only on app routes;
   fonts subset and preloaded.
5. **Function:** the three Task 13 tests, plus a smoke run against the preprod
   deployment (Task 14) or a devnet deployment.

Each round's screenshots and findings are kept in the task report so the
iterations are traceable.

## 9. Approaches considered

- **A. Watch the price get discovered (chosen):** a hero that animates sealed
  bids opening into a clearing rate; app pages in a bond-desk layout. Most
  distinctive; costs a hand-built Anime.js stage.
- **B. Bond desk terminal everywhere:** credible, fast with dashboard blocks,
  but the sealed-bid idea disappears and it resembles other DeFi dashboards.
- **C. Two doors (borrow / lend split hero):** clearest onboarding, least
  memorable.

The user picked A. The bond-desk density of B is kept for the app pages.

## 10. Data, integration and scope decisions

These answer the builder check; each is marked as the design author's call.

1. **Discovery (my call).** A browser-safe query module in `off-chain`
   (`src/gilt/query.ts`, Blockfrost/Koios through the Mesh fetcher) provides:
   `listAuctions()` (UTxOs at the auction script address holding an `61…`
   NFT), `bidsByOwner(cred)` (bid script address filtered by datum owner),
   `certsByHolder(stakeCred)` (PLB UTxOs under the cip policy with that stake
   credential), `couponsByWallet`, and `loanActivity(loanId)` (transaction
   history of the loan's NFTs, decoded into commit / reveal / close / fund /
   repay / claim events). Reveal-over-time sparklines come from that history.
2. **Treasury name (my call).** `createAuction` attaches CIP-20 metadata
   (label 674) with a display name and optional URL; the frontend shows it,
   falling back to the truncated borrower credential. It is display-only and
   never trusted by scripts.
3. **Off-chain in the browser (my call).** Task 13 may change `off-chain`:
   a browser entry (`gilt-off-chain/browser`) with no `node:` imports,
   `parseDeployment(json)` alongside the file-based loader, and a
   `BrowserWallet` → `Wallet` adapter. The deployment JSON is copied into
   `frontend/public/deployment.json` at build; `VITE_DEPLOYMENT` names that
   URL. Mesh and off-chain load only on app routes (dynamic import).
4. **Live and fixture modes (my call).** Live preprod is the primary
   deliverable. A fixture provider implementing the same query interface runs
   when `VITE_DEPLOYMENT` is unset or `?fixture=<name>` is in the URL; it
   covers every auction phase and loan status and drives the screenshots. A
   visible "example data" badge shows in fixture mode.
5. **Clearing stage input (my call).** `{ histogram: [rateBps, lots][],
   targetLots, minFillLots, clearing?: { rateBps, accepted, takeAtRate } }`,
   built from the auction datum (`Revealing.histogram` or `Settled`) and
   terms; `clearing` absent means compute it with `math.clear` for the
   preview.
6. **Missing registry items (my call).** If a named Bklit chart or Kokonut
   component does not exist, build that one view with d3 + Motion styled to
   the tokens; never drop the view. Registry components are copied at a
   recorded commit/version and committed, so the build needs no network.
7. **Prices (spec).** Collateral ratio uses user-entered prices in ADA per
   unit for the collateral asset, labelled "your price, not an oracle".
8. **Borrower authorization UI (my call).** Key: full. Smart wallet: the user
   picks the wallet by address; the UI reads its datum for members and script.
   DAO: the user pastes the winning proposal's outref; the UI reads the rest.
9. **Scope and order (user: nothing is cut for time).** Build order:
   tokens and shell, `ClearingStage`, Auction page, Borrow, Loan, Portfolio,
   landing. The quality loop in §8 is mandatory.
10. **Fonts.** Bodoni Moda and IBM Plex are OFL; self-host subsets.

## 11. Left to the builder

- Exact Watermelon and Kokonut component picks where §5 names a category, as
  long as each is restyled to the tokens.
- The guilloché generator's parameters (rosette lobes, line counts).
- Data fetching and caching strategy (polling interval, query library).
- Fixture shapes for screenshots, provided they cover every phase and status.
- Font loading strategy, provided §8 performance holds.
