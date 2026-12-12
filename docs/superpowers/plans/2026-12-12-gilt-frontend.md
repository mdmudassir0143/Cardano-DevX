# Gilt Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Gilt dApp frontend (replaces Task 13 of `2026-12-12-gilt.md`): a "security print" identity, the Anime.js clearing stage, and the full lifecycle on preprod from a CIP-30 wallet, iterated to production quality.

**Architecture:** A static Vite + React + TypeScript SPA in `frontend/`. It reads the chain through a browser-safe query module added to `gilt-off-chain` (Blockfrost when keyed, else Koios), builds transactions with the existing off-chain builders through a `BrowserWallet` adapter, and has a fixture provider implementing the same query interface for example data and screenshots. UI is Tailwind v4 + shadcn base, with components from Watermelon UI, Kokonut UI, Motion Primitives and Bklit UI copied in by the shadcn CLI and restyled to the tokens; the signature clearing sequence is Anime.js.

**Tech Stack:** Vite 6, React 19, TypeScript, React Router 7, Tailwind CSS v4, shadcn CLI, Motion (via Motion Primitives), Anime.js v4, Bklit UI (d3 + SVG), `@meshsdk/react` + `@meshsdk/core` 2.0.1, `gilt-off-chain` (`file:../off-chain`), Vitest + Testing Library, Playwright + axe-core + Lighthouse for the quality loop.

**Spec:** `docs/superpowers/specs/2026-12-12-gilt-frontend-design.md` (approved). Protocol semantics: `spec/gilt.md`.

## Global Constraints

- No rate, salt or nonce ever leaves the browser before the reveal phase; salts live only in `localStorage` and user-downloaded backup files.
- The histogram component is not mounted while an auction is in phase Bidding; only the sealed-bid count is shown.
- Palette (exact): Security paper `#ECEFE8`, Engraver's ink `#14263A`, Guilloché green `#5F7F78`, Gilt `#B8913A`→`#E3C878` (foil gradient), Seal oxblood `#7A2430`, Verdigris `#2F7D63`. Gilt only on the clearing line, certificate edges and the winning-lot stamp; oxblood only on wax seals and default/penalty state.
- Type: Bodoni Moda (display, rates, amounts, page titles), IBM Plex Sans (UI/body), IBM Plex Sans Condensed (tables, ladder, hashes); `tabular-nums` for all numbers; no monospace face; scale 12.8/16/20/25/31.25/39/61/95 px; sentence case; no all-caps labels or letter-spaced eyebrows; body line ≤ 70 ch.
- Radius by object type: paper objects 2 px, controls 6 px, popovers/dialogs 10 px. Depth via 1 px guilloché-green rule + 2 px offset hairline; only shadow is the lifted certificate in the morphing dialog.
- Template tells forbidden: identical rounded card grids, gradient washes, fade-up-on-scroll, middle-dot meta strings, `→` appended to buttons, mono data labels.
- One orchestrated motion moment per page (the clearing sequence); control feedback 120 ms, panels 240 ms; `prefers-reduced-motion` renders final frames and jumps numbers.
- Copy: plain, active, sentence case; an action keeps its name through the flow ("Commit 2 bids" → "2 bids committed"); errors say what happened and how to fix it; no "Oops", no exclamation marks.
- `frontend/.env.example`: `VITE_NETWORK=preprod`, `VITE_BLOCKFROST_PROJECT_ID=`, `VITE_KOIOS_URL=https://preprod.koios.rest/api/v1`, `VITE_DEPLOYMENT=/deployment.json`. Blockfrost when the key is set, else Koios. `just frontend` starts the dev server.
- Registry components (Watermelon, Kokonut, Motion Primitives, Bklit) are copied into `frontend/src/components/` and committed; the build needs no registry network access. A named component that does not exist is built with d3 + Motion in the same style; no view is dropped.
- AGENTS.md rules: no cross-component source imports except the package dependency `gilt-off-chain`; components degrade gracefully when `blueprint/plutus.json` or the deployment is absent (fixture mode).
- Quality bar (§8 of the spec): axe zero serious violations; keyboard-only commit, reveal, repay; Lighthouse performance ≥ 90 on `/`; Mesh + off-chain loaded only on app routes; up to four critique rounds until no Major findings.

## Review Focus

1. **Wallet on the wrong network or not connected** — every action shows "Connect a preprod wallet" / "Switch your wallet to preprod" instead of building; test `actions_require_preprod_wallet` (Task F2).
2. **Salt storage cleared or a different device at reveal time** — Reveal re-derives from the wallet and refuses to submit a reveal whose commitment doesn't match, naming the bid; test `reveal_rejects_salt_that_does_not_match_commitment` (Task F4).
3. **Provider errors or rate limits (Koios 429, Blockfrost 403)** — pages keep the last good data with a "data is N s old" notice and retry with backoff, never a blank page; test `query_errors_keep_last_good_data` (Task F2).
4. **Countdowns vs chain time** — countdowns use chain tip time (slot → POSIX), not the browser clock, so a skewed laptop clock does not enable actions early; test `countdown_uses_chain_time_not_browser_clock` (Task F4).
5. **Large and odd amounts** — lot sizes up to 10^13 lovelace and rates in bps format exactly (`₳ 100,000`, `8.00%`, `0.50%`) with no float rounding; test `format_amounts_and_rates_exactly` (Task F2).

---

### Task F1: Off-chain browser entry, queries and wallet adapter

**Files:**
- Create: `off-chain/src/browser.ts` (browser-safe barrel, no `node:` imports), `off-chain/src/gilt/query.ts`, `off-chain/src/gilt/browser-wallet.ts`, `off-chain/src/gilt/query.test.ts`, `off-chain/src/gilt/browser-wallet.test.ts`
- Modify: `off-chain/src/gilt/deploy.ts` (split `parseDeployment(json: unknown): GiltDeployment` out of `loadDeployment`; keep file IO only in the node path), `off-chain/src/gilt/auction.ts` (`createAuction` gains optional `display?: {name: string; url?: string}` → CIP-20 metadata label 674), `off-chain/package.json` (export `"./browser"`)

**Interfaces — Produces:**

```ts
// query.ts
export interface QueryEnv { fetcher: IFetcher; network: "preprod" | "devnet" }
export interface AuctionSummary { loanId: string; auction: AuctionRead; display?: {name: string; url?: string}; borrower: Credential }
export interface BidView { ref: OutRef; datum: BidDatum; lovelace: bigint }
export interface CertView { ref: OutRef; datum: GiltCertificateDatum; step: number; holder: Credential }
export type LoanEvent = { kind: "create"|"commit"|"reveal"|"close"|"cancel"|"fund"|"refund"|"settle"|"repay"|"claim"|"redeem"|"graduate"|"default"|"recover"|"release"|"sweep"; txHash: string; time: number; detail?: Record<string, string> }
export interface GiltQuery {
  listAuctions(): Promise<AuctionSummary[]>;
  readLoan(loanId: string): Promise<{auction: AuctionRead; vault?: VaultRead; collateral?: CollateralRead}>;
  bidsOf(loanId: string): Promise<BidView[]>;
  bidsByOwner(owner: Credential): Promise<BidView[]>;
  certsByHolder(stake: Credential): Promise<CertView[]>;
  couponsOf(address: string): Promise<{loanId: string; amount: bigint; qty: bigint}[]>;
  loanActivity(loanId: string): Promise<LoanEvent[]>;
  tipTime(): Promise<number>;
}
export function createQuery(d: GiltDeployment, env: QueryEnv): GiltQuery
// browser-wallet.ts
export function walletFromBrowser(w: BrowserWallet): Promise<Wallet>   // Wallet from gilt/tx.ts
// browser.ts re-exports: auction, loan, math, salt, datum, names, query, browser-wallet, parseDeployment, tx (minus node-only)
```

- [ ] **Step 1: Write failing tests** (`query.test.ts` with an in-memory `IFetcher` built from the existing mock-chain test support):
  - `listAuctions_returns_only_utxos_holding_an_auction_nft` (a stray UTxO at the auction address without an `61…` NFT is ignored)
  - `bidsByOwner_filters_by_datum_owner`
  - `certsByHolder_filters_by_stake_credential_and_parses_step`
  - `loanActivity_decodes_events_in_time_order` (commit, reveal, close, fund from fixture txs)
  - `createAuction_attaches_cip20_display_name` (metadata 674 `{msg: ["Gilt: <name>", "<url>"]}`)
  - `browser_entry_has_no_node_imports` (scan the compiled `dist/browser.js` import graph for `node:`; fails if any)
  - `walletFromBrowser_signs_and_reports_key_hash` (mock BrowserWallet)
- [ ] **Step 2:** Run `just -f off-chain/Justfile test`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** Address scans use `fetcher.fetchAddressUTxOs`; activity uses `fetcher.fetchAssetAddresses`/tx history where the provider supports it (Blockfrost `assets/{unit}/transactions`, Koios `asset_txs`) behind one adapter, decoding redeemers by matching script purposes.
- [ ] **Step 4:** Run `just -f off-chain/Justfile test` and `just test-off-chain`. Expected: PASS, previous 116 tests still green.
- [ ] **Step 5: Commit** `feat(off-chain): browser entry, chain queries, browser wallet adapter, display metadata`.

### Task F2: Frontend shell, tokens, providers and fixtures

**Files:**
- Create: `frontend/` (Vite React TS; `package.json` with `gilt-off-chain: "file:../off-chain"`), `frontend/Justfile` (`build`, `test`, `clean`, `dev`), `frontend/.env.example`, `frontend/src/styles/tokens.css` (palette, type scale, radii, rules as CSS variables + Tailwind v4 `@theme`), `frontend/public/fonts/` (self-hosted subsets), `frontend/src/lib/{env,format,query-context,chain-time}.ts`, `frontend/src/fixtures/{index,phases,loans}.ts`, `frontend/src/app/{App,Shell,Rail,WalletButton,NetworkGuard,FixtureBadge,TxToasts}.tsx`, `frontend/components.json` (shadcn), tests under `frontend/src/**/*.test.tsx`
- Modify: root `Justfile` (`frontend` recipe → `just -f frontend/Justfile dev`; include frontend in `build`/`test`), `.gitignore` (`frontend/dist`, `frontend/.env`)

**Interfaces — Produces:**

```ts
// lib/query-context.tsx
export function QueryProvider(p: {children: ReactNode}): JSX.Element      // live (deployment present) or fixture
export function useGilt(): { query: GiltQuery; mode: "live" | "fixture"; deployment?: GiltDeployment }
export function useLive<T>(key: string, fn: (q: GiltQuery) => Promise<T>, everyMs?: number): { data?: T; error?: Error; staleSeconds: number }
// lib/format.ts
export function formatAda(lovelace: bigint): string        // "₳ 100,000" ; sub-ADA as "₳ 0.5"
export function formatRate(bps: number): string            // "8.00%"
export function shortHash(hex: string): string             // "a1f3…9c02"
// lib/chain-time.ts
export function useChainNow(): number                      // tip time + monotonic offset, resynced every 20 s
// app/TxToasts.tsx
export function useTx(): (label: {doing: string; done: string}, run: () => Promise<{txHex: string}>) => Promise<void>
// fixtures: export const fixtures: Record<"bidding"|"revealing"|"cleared"|"failed"|"cancelled"|"onSchedule"|"late"|"defaulted"|"repaid"|"released", FixtureWorld>
```

- [ ] **Step 1: Write failing tests:**
  - `provider_is_blockfrost_when_key_set_else_koios`
  - `fixture_mode_when_deployment_missing_shows_example_badge`
  - `actions_require_preprod_wallet` (disconnected → "Connect a preprod wallet"; wallet network 1 → "Switch your wallet to preprod")
  - `query_errors_keep_last_good_data` (fetcher fails after one success → previous data stays, notice "Data is 12 s old")
  - `format_amounts_and_rates_exactly` (`formatAda(10_000_000_000_000n) === "₳ 10,000,000"`, `formatRate(50) === "0.50%"`, `formatRate(800) === "8.00%"`)
  - `tx_toast_names_action_consistently` (`{doing: "Committing 2 bids", done: "2 bids committed"}` appear in order; failure shows mapped reason)
- [ ] **Step 2:** Run `npm --prefix frontend test`. Expected: FAIL.
- [ ] **Step 3: Implement.** `npx shadcn@latest init` (Tailwind v4), then register the Watermelon, Kokonut, Motion Primitives and Bklit registries in `components.json`; record each pulled component's source URL + date in `frontend/src/components/REGISTRY.md`. Shell layout per spec §4.6 (248 px rail, slot clock, network badge). Mesh/off-chain imported only inside route modules (`React.lazy`). The deployment JSON is fetched from `VITE_DEPLOYMENT` and parsed with `parseDeployment`; `just -f frontend/Justfile build` copies `deploy/preprod.json` to `frontend/public/deployment.json` when present.
- [ ] **Step 4:** Run `npm --prefix frontend test` and `just frontend` (serves on localhost, rail + empty routes render in fixture mode). Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): shell, security-print tokens, providers, fixtures`.

### Task F3: Clearing stage, guilloché and bond certificate

**Files:**
- Create: `frontend/src/art/guilloche.ts` (pure SVG path generator), `frontend/src/art/ClearingStage.tsx`, `frontend/src/art/BondCertificate.tsx`, `frontend/src/art/WaxSeal.tsx`, tests

**Interfaces — Produces:**

```ts
export function rosette(o: {cx: number; cy: number; rOuter: number; rInner: number; lobes: number; lines: number; phase?: number}): string[]   // SVG path d strings
export interface ClearingInput { histogram: [number, number][]; targetLots: number; minFillLots: number; clearing?: { rateBps: number; accepted: number; takeAtRate: number } | { fail: true } }
export function ClearingStage(p: { input: ClearingInput; play: "once" | "loop" | "static"; label: string; onDone?: () => void }): JSX.Element
export function BondCertificate(p: { loanId: string; treasury: string; lot: bigint; rateBps: number; periods: number; start: number; step: number; holder: string; specimen?: boolean }): JSX.Element
```

- [ ] **Step 1: Write failing tests:**
  - `rosette_is_deterministic_and_closed` (same params → identical strings; each path starts with `M` and ends with `Z`)
  - `clearing_line_settles_on_clearing_rate` (static mode: the gilt line's y equals the rung for `rateBps`; `clear` computed with `math.clear` when `clearing` absent)
  - `winners_get_gilt_edge_and_marginal_rung_shows_partial_take` (marginal rung split `takeAtRate`/`count`)
  - `failed_auction_shows_no_clearing_line_and_says_min_fill_not_reached`
  - `reduced_motion_renders_final_frame_without_animating` (mock `matchMedia`; Anime.js `animate` spy not called)
  - `certificate_renders_terms_with_tabular_figures` (rate "8.00%", lot "₳ 100", step "2 of 3")
- [ ] **Step 2:** Run `npm --prefix frontend test -- art`. Expected: FAIL.
- [ ] **Step 3: Implement.** Sequence and timings exactly as spec §4.1 (rosette draw 600 ms via `createDrawable`, staggered envelope drop, seal crack, bars slide to rungs, gilt line sweep from top accumulating lots until `targetLots`, `AnimatedNumber` to the rate, losers fade to guilloché green, hold final frame). Anime.js used inside `createScope` and reverted on unmount. Certificate: centred face, generated guilloché border, gilt foil edge, `Tilt` + `Spotlight` only when `specimen`.
- [ ] **Step 4:** Run `npm --prefix frontend test -- art`. Expected: PASS. Also view `/dev/stage` (dev-only route) in the browser at 1440 and 375 px and attach screenshots to the report.
- [ ] **Step 5: Commit** `feat(frontend): clearing stage, guilloché generator, bond certificate`.

### Task F4: Auction page

**Files:**
- Create: `frontend/src/routes/auction/{AuctionPage,PhaseHeader,Prospectus,OrderBook,SealedStack,BidPanel,RateLadder,SaltBackup,BorrowerActions,Activity}.tsx`, `frontend/src/lib/salts.ts`, tests

**Interfaces — Produces:**

```ts
// lib/salts.ts
export interface StoredBid { loanId: string; outRef?: OutRef; rateBps: number; salt: string; nonce: number }
export function saveBids(loanId: string, bids: StoredBid[]): void          // localStorage only
export function loadBids(loanId: string): StoredBid[]
export function exportBackup(loanId: string): Blob                        // JSON download
export function importBackup(file: File): Promise<StoredBid[]>
export async function recoverSalts(wallet: Wallet, loanId: string, sealed: BidView[], rates: number[]): Promise<StoredBid[]>  // deriveSalt over nonces 0..n, matched by commitment
```

- [ ] **Step 1: Write failing tests:**
  - `CommitForm never calls fetch with rate or salt` (spy `fetch` and `XMLHttpRequest`; commit 2 bids in fixture mode; no request body/URL contains the rate digits or salt hex)
  - `Reveal uses derived salt when storage empty` (empty localStorage; `deriveSalt` mock; reveal builds with the derived salt)
  - `Histogram hidden while Bidding` (bidding fixture: no element with role `img` named "Rate histogram"; "9 sealed bids" visible)
  - `reveal_rejects_salt_that_does_not_match_commitment` (imported backup with a wrong salt → "This backup does not match bid a1f3…9c02. Re-derive from your wallet.")
  - `countdown_uses_chain_time_not_browser_clock` (browser clock +1 h vs tip time: Reveal button stays disabled until chain time passes the commit deadline)
  - `rate_ladder_clamps_to_tick_and_max` (max 2000, tick 50: typing 1237 → 1250; 2600 → 2000 with the inline bound message)
  - `cleared_view_marks_wins_and_offers_fund_or_refund`
  - `borrower_sees_cancel_before_commit_deadline_and_close_after_reveal_deadline`
- [ ] **Step 2:** Run `npm --prefix frontend test -- auction`. Expected: FAIL.
- [ ] **Step 3: Implement** per spec §4.2: phase header (Watermelon stepper restyled + `SlidingNumber`, `aria-live` phase announcements), prospectus paper panel (Bklit `Gauge` collateral ratio from user-entered price, schedule table from `due(k)`), order book (`SealedStack` while Bidding; Bklit horizontal bar from Reveal; `ClearingStage play="once"` on first view after Close), bid panel (Watermelon slider + choice chips, lots stepper, `MorphingDialog` confirm showing commitment hash and lot amount and the sentence "Your rate stays in this browser until you reveal it."), salt backup (download; Kokonut file upload to restore; "Re-derive from wallet"), activity list from `loanActivity`. Builders called through `useTx`.
- [ ] **Step 4:** Run `npm --prefix frontend test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): auction page with sealed commit, reveal and clearing`.

### Task F5: Borrow page

**Files:**
- Create: `frontend/src/routes/borrow/{BorrowPage,TermsStep,CollateralStep,ReviewStep,AuthPicker}.tsx`, tests

- [ ] **Step 1: Write failing tests:**
  - `terms_show_protocol_bounds_inline` (values outside Settings bounds show the bound and disable Next)
  - `collateral_ratio_uses_user_price_and_is_labelled` (label "Your price, not an oracle"; ratio = qty × price / (target × lot))
  - `schedule_matches_due_k` (table rows equal `math.due(k, periods, target, coupon, lot)` for k = 1..periods)
  - `refuses_smart_wallet_script_hash_as_payout` (message names the fix: "Use the council address, then sweep to the wallet")
  - `dao_auth_reads_proposal_from_pasted_outref`
  - `create_passes_display_name_metadata`
- [ ] **Step 2:** Run `npm --prefix frontend test -- borrow`. Expected: FAIL.
- [ ] **Step 3: Implement** per spec §4.3: three numbered steps in a Motion Primitives `TransitionPanel`, Watermelon inputs, Bklit `Gauge`, Bklit `Gantt` coupon schedule beside the table, draft `BondCertificate`, auth picker (key / smart wallet by address / DAO by outref).
- [ ] **Step 4:** Run `npm --prefix frontend test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): borrow flow`.

### Task F6: Loan page and portfolio

**Files:**
- Create: `frontend/src/routes/loan/{LoanPage,PaidVsDue,Breakdown,RepayTab,CouponsTab,CollateralTab,CertificatesTab}.tsx`, `frontend/src/routes/portfolio/PortfolioPage.tsx`, tests

- [ ] **Step 1: Write failing tests:**
  - `repay_is_capped_at_due_with_funded_lots` (funded 3 of accepted 4: cap = `due(periods, periods, 3, coupon, lot) − paid`)
  - `repay_disabled_after_release_with_reason`
  - `paid_vs_due_uses_funded_lots_and_shades_grace`
  - `recover_shows_share_before_signing` (live 4, remaining 10_003 → "You receive 2,500")
  - `trigger_default_only_when_overdue` (button disabled with reason until chain time passes the grace)
  - `irreversible_actions_need_hold_to_confirm` (Release, Trigger default use the Kokonut hold/slide confirm)
  - `certificate_transfer_preserves_loan_and_asks_for_stake_address`
  - `portfolio_empty_state_points_to_auctions`
- [ ] **Step 2:** Run `npm --prefix frontend test -- loan portfolio`. Expected: FAIL.
- [ ] **Step 3: Implement** per spec §4.4–4.5: status header, Bklit `Composed` (paid bars, due step line), Bklit `Waterfall`, Watermelon animated tabs, certificates as `BondCertificate` faces opening in `MorphingDialog` with Transfer, portfolio with Bklit `Ring` exposure.
- [ ] **Step 4:** Run `npm --prefix frontend test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): loan servicing and portfolio`.

### Task F7: Landing page and command palette

**Files:**
- Create: `frontend/src/routes/home/{HomePage,Hero,OpenAuctions,Specimen,Lifecycle}.tsx`, `frontend/src/app/CommandPalette.tsx`, tests

- [ ] **Step 1: Write failing tests:**
  - `hero_replays_first_cleared_loan_or_labels_example` (live: first Settled loan's histogram; none → fixture with "Example auction")
  - `open_auctions_is_a_table_with_sealed_until_clearing` (rate column "Sealed" while Bidding/Revealing)
  - `lifecycle_steps_are_numbered_in_order`
  - `palette_jumps_to_loan_by_id_prefix_and_treasury_name` (⌘K, type "a1f3" → navigates to `/auction/a1f3…`)
  - `landing_does_not_load_mesh` (dynamic import spy: `@meshsdk/core` not requested on `/`)
- [ ] **Step 2:** Run `npm --prefix frontend test -- home palette`. Expected: FAIL.
- [ ] **Step 3: Implement** per spec §4.1 with the exact headline "Sealed bids set the rate on treasury loans." and body "Lenders seal a rate and reveal it after the deadline. Every winning lot lends at one clearing rate, enforced by Cardano scripts."; buttons "Browse auctions", "Borrow". `ClearingStage play="once"` with a "Replay" control; table rows with `SlidingNumber` countdowns and Bklit `Sparkline`; specimen certificate; numbered lifecycle timeline. Kokonut action search as the palette.
- [ ] **Step 4:** Run `npm --prefix frontend test` and `npm --prefix frontend run build`. Expected: PASS; landing JS chunk excludes Mesh.
- [ ] **Step 5: Commit** `feat(frontend): landing page and command palette`.

### Task F8: Quality loop

**Files:**
- Create: `frontend/e2e/screens.spec.ts` (Playwright: every route × fixtures {bidding, revealing, cleared, failed, cancelled, onSchedule, late, defaulted, repaid, released} × widths {1440, 1024, 768, 375}, saved to `frontend/e2e/screens/`), `frontend/e2e/a11y.spec.ts` (axe on each route; keyboard-only commit → reveal → repay in fixture mode), `frontend/scripts/lighthouse.mjs`, `docs/frontend-quality.md` (round log)

- [ ] **Step 1: Write the checks** (`a11y.spec.ts` asserts zero serious/critical axe violations; keyboard test asserts every action reachable with Tab/Enter and focus visible; Lighthouse script asserts performance ≥ 90 on `/` from `vite preview`).
- [ ] **Step 2:** Run `npx --prefix frontend playwright test` and `node frontend/scripts/lighthouse.mjs`. Expected: initial failures listed.
- [ ] **Step 3: Iterate** in rounds (max 4). Each round: fix, regenerate screenshots, then the controller dispatches a fresh design critic (most capable model) with the spec and the screenshot folder; Major findings are fixed in the next round. Log each round's findings and fixes in `docs/frontend-quality.md`.
- [ ] **Step 4:** Final: `npm --prefix frontend test`, Playwright suite, Lighthouse ≥ 90, critic reports no Major findings; `just test` still prints `✓ All tests passed`.
- [ ] **Step 5: Commit** `test(frontend): visual, accessibility and performance quality loop`.
