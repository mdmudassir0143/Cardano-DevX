# Gilt: sealed-bid rate auctions for treasury loans on Cardano

Design document · 12 Dec 2026 · Cardano DevX Hackathon (alwaystrue × IOG)
Working name "Gilt" (after UK government bonds sold by auction) is a placeholder.

## 1. Intent

Cardano project and DAO treasuries pay for runway by selling their own token
into thin markets, which drives the price down. Gilt lets a treasury **borrow
ADA against its token instead**, at a rate set by a **sealed-bid auction**
among lenders. Every winning lender receives a **transferable bond
certificate** (the ContractsLibrary event-triggered-assets bond, extended), and
the treasury pays coupons into the bond's vault. If it misses a payment,
lenders take the collateral.

Why it matters, in the hackathon's terms:

- **Price discovery.** Existing Cardano lending entries (Kolatra, CushionLend,
  Bondra) and live protocols post rates publicly. Lenders undercut each other,
  and offers can be front-run. A sealed, uniform-price auction (the way the US
  Treasury and the UK DMO sell debt) gives the borrower the market rate and
  gives every winning lender the same rate.
- **Closes a gap the library documents.** The library's bond spec says
  holders "trust the owner to keep the vault funded" (spec §7, *Vault solvency*).
  Gilt makes that enforceable: collateral plus a default path.
- **Uses the library as intended.** The bond becomes the loan note, Settings
  governs protocol parameters, and the borrower is a pluggable `Credential`
  demonstrated with a library smart wallet (M-of-N treasury council).
- **Nobody else is building it.** A survey of about 220 hackathon repos
  (12 Dec) found no sealed-bid or commit-reveal auction.

The person building this wants a winning entry, with nothing cut for time,
built by several agents working in parallel.

## 2. Goals, non-goals, anti-goals

**Goals**

1. A trustless **commit-reveal, uniform-price** rate auction, fully on Cardano
   (Aiken validators), where the clearing rate is computed from on-chain state
   and never supplied by an operator.
2. **Transferable loan notes**: winning lots become CIP-113 bond certificates
   (forked from the library's event-triggered-assets), with coupon tokens and
   burn-to-pay redemption at a per-loan vault.
3. **Enforced solvency**: collateral locked at request time, a cumulative
   repayment schedule, a permissionless default trigger, and pro-rata
   collateral recovery by certificate holders.
4. **Pluggable borrower**: any `Credential`. The demo borrower is a library
   smart wallet (2-of-3 council). A DAO-governed borrower (library DAO
   proposal effect) is the second demo.
5. **Settings-governed protocol**: fee, penalty, tick size, windows and pause
   live in a library `settings_typed` instance.
6. **Hackathon compliance**: cardano-init first commit (Aiken + MeshJS + Yaci),
   `just build` / `just test` passing, including devnet end-to-end tests;
   validators on preprod with addresses and policy IDs in the README;
   `just frontend` with `.env.example` and an external preprod provider key;
   README with team and overview; pitch PDF.
7. **Optional Midnight add-on**: a borrower eligibility attestation (private
   KYB / reserve proof on Midnight, relayed by a disclosed, Settings-named
   attestor). It is off the security-critical path, and an auction can be
   created without it.

**Non-goals**

- Price oracles or liquidation before a missed payment. Default happens only
  when a scheduled payment is missed.
- Variable rates, early repayment, refinancing, partial-lot bids.
- Non-ADA principal. The library bond is ADA-only; the collateral may be any
  native asset.
- Keeping bids private after the reveal phase. Privacy holds while bidding
  is open, which is when it matters.
- Mainnet launch during the hackathon.

**Anti-goals** (failure even if it "works")

- Any admin, issuer or keeper key that can move escrowed funds (bids, vault,
  collateral) or change a loan's terms.
- A clearing rate or winner set decided off-chain.
- A frontend that sends salts or bid rates to a server before the reveal phase.
- A pause that blocks exits: refunds, repayment, coupon claims, redemption,
  recovery and collateral release must always work.

## 3. Constraints

- **Deadline:** 13 Dec 2026 18:00 UTC (repo, preprod deploy, README, pitch).
- **Team:** Bright Shadow. Member: Mohammad Mudassir. This goes in the
  README and the pitch.
- **Repo:** `mdmudassir0143/Cardano-DevX` (public, created after the 10 Dec
  12:00 UTC start, currently empty). **Its first commit must be the cardano-init
  output.** This document is committed only after that scaffold commit.
- **Stack:** cardano-init v0.6.1 (`--on-chain aiken --off-chain meshjs --devnet
  yaci`); Aiken `contracts-library-aiken` v0.2.0; `@contracts-library/meshjs`
  (Node 22+, ESM); CIP-113 core from `cardano-foundation/cip113-programmable-tokens`
  (the library verified the bond against commit `369e8c2`); Plutus V3.
- **Library composability rules** (ARCHITECTURE §1.1): validators assert only
  their own UTxOs, the authorization, the time range and related tokens. They
  never assert total inputs or outputs, total value, or the exact signer set.
- **No forbidden content:** nothing in the repo may address automated reviewers.

## 4. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | Auction + **forked library bond** (CIP-113 certificates, coupon tokens, vault), plus collateral and default | Deepest library use; fixes the bond's own documented solvency assumption; biggest build; depends on the CIP-113 core on devnet and preprod; notes need CIP-113-aware tooling | **Chosen** |
| B | Auction + plain native-token notes, single bullet repayment, burn-for-share | Simpler and smaller audit surface; tradeable on any DEX; thin library story; close to Kolatra and Bondra | Rejected |
| C | Non-transferable lender positions | Worse than what Bondra already ships | Dropped |
| D | Auction run on Midnight | Cardano cannot verify the result; fails the preprod/validator rules | Dropped; Midnight kept as an optional attestation |

## 5. Decided parts of the how

### 5.1 Actors

- **Borrower**: a treasury identified by a `Credential` (key, native/Plutus
  script, smart wallet, DAO). Creates the loan request, cancels before bidding
  closes, releases collateral after full repayment.
- **Lender**: anyone. Commits sealed bids, reveals them, and holds the
  resulting certificates (transferable).
- **Keeper**: anyone. Runs permissionless cranks: close auction, fund winners,
  refund losers, trigger default. Every payout a keeper triggers is bound to an
  address fixed in datum.
- **Protocol governance**: the Settings proposer/applier (a multisig). It can
  change future parameters through propose → delay → apply, and can never touch
  live loans.
- **Attestor (optional)**: a Settings-named credential that mints borrower
  eligibility tokens for the Midnight add-on.

### 5.2 Lifecycle

```
Request ──(commit window)──► Bidding ──(reveal window)──► Revealing ──► Close
   │                                                              │
   └─ Cancel (before commit deadline) ──► Cancelled              ├─► Failed  (lots < min_fill): all refunds, collateral back
                                                                  └─► Settled (clearing rate r, A lots)
Settled ──fund winners──► Active loan ──coupons k=1..N──► Repaid ──► collateral released
                                   └─ missed payment + grace ──► Defaulted ──► certificate holders recover collateral pro-rata
```

### 5.3 Auction state (Auction UTxO)

One UTxO per loan request, authenticated by a one-shot **auction NFT** (seed
UTxO = loan id). It holds the collateral until close, after which the
collateral moves to the Collateral UTxO (§5.8). Datum (inline):

- `borrower: Credential`, `payout: Address` (where principal is paid; for the
  smart-wallet demo, the wallet's address)
- `lot: Int` (lovelace per lot = the bond's unit principal), `target_lots`,
  `min_fill_lots`
- `max_rate_bps` (annual), `tick_bps`
- `interval_ms`, `periods N`, `grace_ms`, `funding_window_ms`
- `commit_deadline`, `reveal_deadline` (POSIX ms)
- `collateral: (PolicyId, AssetName, Int)`
- `attestation: Option<AssetClass>` (Midnight add-on)
- `phase`: `Bidding | Revealing { histogram: Pairs<rate, lots>, revealed } |
  Cancelled | Failed | Settled { rate, accepted, take_at_rate, loan_start }`

Creation checks: every parameter is within the Settings bounds (min windows,
`tick_bps` equal to the Settings tick, `max_rate / tick ≤ max_ticks`); the
collateral is present; the protocol is not paused; and, if Settings demands
it, an attestation token is present.

### 5.4 Sealed bid (commit)

- A lender creates a **Bid UTxO** at the bid validator holding **exactly one
  lot** of principal (plus min-ADA) and a **bid token** minted under the bid
  policy.
- Datum: `{ loan_id, owner: Credential, refund: Address, commitment }`.
- `commitment = blake2b_256(cbor(loan_id, rate_bps, salt, owner))`.
- To bid several lots, or a ladder of rates, a lender submits several Bid
  UTxOs, possibly from different addresses.
- **Bid policy** (mint) admits exactly one token per Bid UTxO, only when:
  - the transaction's validity upper bound is ≤ `commit_deadline`;
  - the output sits at the bid validator with exactly `lot` lovelace + min-ADA;
  - the datum is well-formed and names a live auction (the auction NFT is a
    reference input, in phase `Bidding`, not paused).
  
  This blocks **late bids** placed after some rates have been revealed.
- The bid token is burned when the bid finally leaves the protocol (fund,
  refund or penalty).
- **Salt** (frontend):
  - `salt = blake2b_256(CIP-8 signData(wallet, "gilt-bid" ‖ loan_id ‖ nonce))`.
  - Ed25519 signatures are deterministic, so the lender can recompute the salt
    from their own wallet on any device.
  - The salt also goes into a downloadable backup.
  - The salt and rate never leave the browser before the reveal.

### 5.5 Reveal

- **Window:** validity lower bound > `commit_deadline` and upper bound ≤
  `reveal_deadline`.
- **The lender** spends their Bid UTxO with `Reveal { rate_bps, salt }` and
  signs as `owner`. The **bid validator** checks:
  - the commitment matches;
  - `rate_bps ≤ max_rate_bps` and is a multiple of `tick_bps`.
- **The same transaction** spends the Auction UTxO with
  `RecordReveal`. The **auction validator**:
  - moves the phase to `Revealing` on the first reveal;
  - adds 1 lot to `histogram[rate]`;
  - stamps the revealed bid with `seq = histogram[rate]` *before* the
    increment.
- **Output:** the bid continues as a **RevealedBid UTxO** (same lot, same bid
  token, datum `{ loan_id, owner, refund, rate_bps, seq }`).
- **Batching:** one lender may reveal several bids in one transaction.
- **Contention:** reveals queue on the Auction UTxO. This affects only liveness
  and is acceptable at this scale. The reveal window is sized for it, and the
  frontend retries on conflict.

### 5.6 Close (clearing rate)

Permissionless, with lower bound > `reveal_deadline`. It is computed only from
the histogram in the datum:

- `total = Σ histogram`.
- **If `total < min_fill_lots`, then `Failed`.**
- **Otherwise:**
  - **Clearing rate:** `r` = the smallest rate whose cumulative lots
    (cheapest first) reach `target_lots`. If `total < target_lots`, every
    revealed lot is accepted and `r` = the highest revealed rate.
  - **Accepted lots:** `accepted = min(total, target_lots)`.
  - **Lots taken at the clearing rate:** `take_at_rate = accepted −
    cum(< r)`.
  - **Loan start:** `loan_start = reveal_deadline + funding_window_ms`.
- **A RevealedBid wins** iff `rate < r` or (`rate == r` and `seq <
  take_at_rate`). Earlier revealers win ties at the margin. This is
  documented as an incentive to reveal promptly.
- **On `Settled`, the Close transaction also:**
  - **Creates the per-loan bond instrument.**
    - The loan's minting logic, coupon policy and vault are parameterized by
      `loan_id`.
    - The registration authority is the loan's own withdraw-0 script, which
      approves only for a `Settled` auction.
    - Registration happens either in the Close transaction or in an
      immediately following, permissionless Register transaction (builder's
      call, §7).
  - **Creates the Vault** (vault NFT for the loan) with datum `{ cnt_policy,
    loan_id, paid: 0 }`.
  - **Moves the collateral** into the Collateral UTxO (§5.8).

The auction NFT stays in the Auction UTxO, which becomes the read-only **Loan
state** that coupon and default logic reference.

### 5.7 Fund winners and refund losers (per bid, permissionless, parallel)

All run after Close; each spends one RevealedBid and reads the Loan state.

**Fund** (winning bid), within the funding window:
- **Principal:** `lot − fee` goes to `payout`, tagged with the bid's outref
  as inline datum (double-satisfaction guard). The fee
  (`fee_bps` from Settings) goes to the fee address.
- **Certificate:** mints the lender's bond certificate (step 0) at the PLB with
  stake credential `owner`.
- **Bid token:** burned.

**Refund** (losing bid, or any bid when the auction is `Failed`/`Cancelled`):
the full lot goes to `refund`, tagged; the bid token is burned.

**Unrevealed bid**, after `reveal_deadline`:
- Anyone may settle it: `lot × (1 − penalty_bps)` to `refund` and the
  penalty to the borrower's `payout`.
- The penalty compensates the borrower and makes it costly to bid at many
  rates and reveal only the favourable ones.
- No penalty if the auction was `Cancelled`.

**Unfunded winners** after the funding window: Fund stays open with no
deadline. The principal is escrowed, so a keeper (or the frontend's crank)
always completes it. Coupon accrual starts at `loan_start` regardless.

### 5.8 Loan: coupons, repayment, default (bond fork)

**Fork changes to event-triggered-assets** (spec §1 decisions modified):

| Library bond | Gilt fork |
|---|---|
| Deposit: the vault gains `principal` | **Fund**: a Settled-winning RevealedBid is spent and `lot − fee` is paid to the borrower's `payout`; the certificate is minted to the bid's `owner` |
| Per-certificate `start` = deposit time | **Shared** `start = loan_start` from Loan state, so all lots share one schedule |
| Coupon amounts baked in `cnt_policy` | Coupon policy parameterized by `loan_id`. Each period's coupon is `coupon = floor(lot × rate × interval_ms / (10_000 × year_ms))`, read from Loan state; the final step pays `coupon + lot` |
| Vault datum `{ cnt_policy }`; top-up accepts any gain | Vault datum `{ cnt_policy, loan_id, paid }`; `Repay` increases `paid` by exactly the ADA added |
| Solvency is an assumption | **Collateral + default**, below |
| Open issuance | Certificates mint only through Fund: at most `accepted` per loan |

Unchanged from the library:
- name-monotone steps;
- one coupon claim per step;
- burn-to-pay exactness;
- freely transferable certificates;
- the optional issuer trigger (the keeper may claim for holders who commit a
  payout credential);
- the PLB custody guarantees.

**Repayment schedule** (cumulative):
- `due(k) = accepted × coupon × k`, plus `accepted × lot` when `k = N`.
- The vault's `paid` counter records cumulative repayments, independent of
  redemptions.
- Anyone may Repay. The demo repays from the smart wallet through its M-of-N
  spend path.

**Collateral UTxO** (per loan, NFT-authenticated). Datum: `{ loan_id, phase:
Locked | Defaulted { live } | Released }`.

**Release:** once `paid ≥ due(N)`, the borrower (`Credential` authorization)
takes the collateral back. That can happen before lenders graduate, because
the vault already holds everything owed.

**Default** (permissionless):
- **Trigger:** exists `k ≤ N` with `now ≥ loan_start + k × interval_ms +
  grace_ms` and `paid < due(k)`. The vault and Loan state are read as
  reference inputs. The phase becomes `Defaulted { live = accepted }`.
- **Recover:**
  - A certificate holder burns their certificate at any step and receives
    `floor(collateral_remaining / live)`; the last holder receives the
    remainder. `live` decreases by 1.
  - Coupons already minted stay redeemable at the vault, first come, first
    served (as in the library).
  - The frontend tells holders to claim and redeem the coupons that are due
    before recovering.
- **Leftover vault ADA** after every certificate is retired, plus a Settings
  sweep delay: returned to the borrower's `payout`.

**Rate units:** bids are in **annual bps**, the language treasuries use.
`year_ms = 31_536_000_000`. The demo uses short intervals (minutes) on devnet
and preprod.

### 5.9 Settings (library `settings_typed`)

`GiltSettings { fee_bps, fee_address, penalty_bps, tick_bps, max_ticks,
min_commit_ms, min_reveal_ms, min_funding_ms, min_grace_ms, sweep_delay_ms,
paused, attestor: Option<Credential>, require_attestation }`.

- **Read** as a reference input by request creation, the bid policy, Fund
  (fee) and the attestation check.
- **Pause** blocks only new requests and new bids.
- **Snapshot:** each auction copies the parameters it depends on (fee,
  penalty, tick) into its datum at creation. Later Settings changes never
  alter a live loan.

### 5.10 Borrower credential and library composition

- **Authorization:** `borrower` is a `Credential`. A key must sign; a script
  must run as a withdraw-0 in the same transaction (ARCHITECTURE §3).
- **Demo 1, smart wallet:**
  - The treasury holds funds in a library smart wallet with a 2-of-3 floor.
  - Collateral posting and Repay are smart-wallet `Spend`s.
  - Principal and released collateral are paid into the wallet (open
    depositors).
  - Optional rule scripts show treasury policy, e.g. `fee_cap`, a spending
    window.
- **Demo 2, DAO:** a library DAO proposal whose effect creates the loan
  request (borrower = the DAO treasury credential).

### 5.11 Midnight add-on (optional, off the critical path)

- A Compact contract on Midnight testnet proves borrower eligibility privately
  (e.g. a registered legal entity or a minimum reserve) without revealing the
  underlying data.
- The Settings `attestor` watches it and mints a non-transferable
  **eligibility token** to the borrower on Cardano. Auctions with
  `attestation: Some` require it at creation.
- **Trust:** the attestor is a trusted relayer, stated plainly in the README
  and the threat model. Its only power is to gate *who can create* requests;
  it can never touch funds or outcomes.
- **Upgrade path:** trustless Midnight→Cardano messaging (LayerZero /
  Hua interop) when it exists.
- Built last. Removing it changes nothing else.

### 5.12 Threat model (must appear in `spec/` with a test per item)

**Defended:**
- **Late bid** after reveals start: the bid policy's deadline.
- **Reveal forgery or replay:** the commitment binds rate, salt, owner and
  loan_id.
- **Revealing someone else's bid:** needs the salt plus `owner`'s signature.
- **Out-of-range rates:** bounded by `max_rate` and the tick.
- **Strategic non-reveal:** the penalty.
- **Size leakage:** fixed one-lot bids.
- **Operator-chosen clearing rate:** none; the rate comes from the on-chain
  histogram only.
- **Winner-set manipulation:** the `seq` tie-break is fixed at reveal.
- **Double funding or refunding:** the bid token is burned and the bid UTxO
  is spent.
- **Double satisfaction:** payouts tagged with the source outref.
- **Certificate over-issuance:** at most `accepted` lots, one per winning bid.
- **Coupon rate forgery:** the rate comes from Loan state, not the datum the
  holder writes.
- **Repay counter inflation:** `paid` must equal the ADA actually added.
- **Premature default:** `due(k)` and the grace period.
- **Collateral drain:** pro-rata with the remainder to the last holder.
- **Early collateral release:** requires `paid ≥ due(N)`.
- **Live-loan parameter changes:** blocked by the snapshot.
- **Keeper redirecting payouts:** every address is fixed in datum.
- **Pause trapping funds:** exits ignore pause.
- **Datum, token or script smuggling** into protocol UTxOs: exact value and no
  reference scripts on continuations.

**Assumptions:**
- **Reveal contention:** a liveness risk only.
- **Collateral value:** lenders carry the price risk of the borrower's token
  (no oracle, by design). The frontend shows the collateral ratio at request
  time.
- **CIP-113 core:** trusted infrastructure, as in the library.
- **Midnight attestor:** trusted for eligibility only.
- **Coupon fungibility:** coupons are fungible across steps of equal amount
  (library behaviour).

## 6. Deliverables and repo layout

- **`on-chain/` (Aiken):**
  - `auction`, `bid` (spend + bid policy), `loan_state` withdraw-0
    (registration authority);
  - forked bond: `gilt_issuance`, `gilt_transfer`, `gilt_third_party`,
    `gilt_vault`, `gilt_coupon_policy`, `gilt_vault_nft`;
  - `collateral`; Settings instance from the library.
  - Unit tests and property tests (`aiken-lang/fuzz`) for every invariant and
    every threat-model item, plus negative tests per redeemer.
- **`off-chain/` (MeshJS):**
  - builders for every action (create, cancel, commit, reveal, close,
    register, fund, refund, settle-unrevealed, repay, claim, redeem,
    graduate, default, recover, release, sweep);
  - salt derivation; histogram and clearing-rate calculation mirroring
    on-chain.
- **`devnet/` (Yaci):** end-to-end scenarios run by `just test`:
  1. happy path with a ladder of bids, a marginal tie and a partial take;
  2. failed auction (under min fill);
  3. cancel;
  4. non-reveal penalty;
  5. full repayment, collateral release and graduation;
  6. missed coupon, default and pro-rata recovery;
  7. certificate transfer mid-loan, where the new holder claims;
  8. smart-wallet borrower (2-of-3);
  9. DAO borrower;
  10. paused protocol: new bids blocked, exits work.
- **`spec/`:** the protocol spec in the library's format (actions, state
  model, invariants, threat model) plus `devx-notes.md` (tooling friction
  found; the judges value this).
- **`frontend/` (`just frontend`):**
  - pages for treasuries (create request, collateral ratio, repay schedule);
  - pages for lenders (bid ladder, sealed-bid status, reveal reminder, salt
    backup, my certificates and coupons);
  - a public auction page (rates hidden during bidding; live histogram and
    clearing rate after reveals);
  - a loan page (schedule, paid vs due, default and recover).
  - `.env.example` with a Blockfrost / Koios / Demeter preprod key.
- **`just crank`:** keeper script (close, fund, refund, settle unrevealed,
  default).
- **Preprod deployment:** a deploy script, with every script address and
  policy ID in the README, plus a scripted live demo loan whose transaction
  links appear in the README.
- **README:** team, overview, how it works, addresses, measured results from
  preprod transactions (rate achieved vs the borrower's max, lender
  outcomes), threat model summary.
- **Pitch PDF:**
  - customer: named Cardano project/DAO treasuries, researched with sources;
  - revenue: `fee_bps` on funded principal;
  - measured gap: treasury token sales vs on-chain borrowing, and public-offer
    lending competitors.

## 6a. Decisions from the design review (Claude's calls, override if wrong)

The reviewer found these gaps. Each is settled here as my call. Where this
section contradicts §5, this section wins.

1. **Payouts to a smart-wallet borrower.**
   - **Problem:** a library smart wallet counts only the UTxO that carries its
     NFT. Anything else paid to its address is locked forever.
   - **Payout address:** `payout` must be a key address or a plain (native or
     Plutus V3, datum-less) script address. It must never be a smart-wallet
     script address.
   - **Demo 1:** the payout is the council's **native 2-of-3 script address**
     (the same keys as the wallet's M-of-N floor).
   - **Sweep into the wallet:** an off-chain builder, `sweepToWallet`, moves
     funds from that address into the smart wallet with a library `Deposit`.
     It runs as one batch after funding, so Fund stays parallel and keeps its
     outref tags.
   - **Frontend:** refuses a smart-wallet script hash as `payout`.
2. **Borrower credential for a smart wallet.**
   - **Problem:** the library smart wallet can't act as a withdraw-0
     authorizer.
   - **New script, `wallet_auth`:** a small withdraw-0 script parameterized by
     the wallet's NFT policy. It approves only when the NFT-bearing wallet UTxO
     is spent with `Spend` in the same transaction, so the wallet's M-of-N and
     its rule scripts run.
   - **Demo 1:** `borrower = Script(wallet_auth)`, and collateral is posted
     with a smart-wallet `Spend`. The pitch line is that the borrower really is
     the smart wallet.
3. **DAO borrower (Demo 2).**
   - **Problem:** effect scripts are one-shot.
   - **New script, `dao_treasury`:** a small withdraw-0 adapter parameterized
     by the DAO's proposal policy. It approves when the transaction spends or
     references a proposal that won, with an effect that names this exact
     action and loan id.
   - **Borrower:** `Script(dao_treasury)`.
   - **Collateral:** comes from a DAO treasury address that `dao_treasury`
     also guards.
   - **Workstream size:** about a day. It's last in the build order, just
     before Midnight.
4. **Counting certificates.**
   - **Funding cutoff:** Fund must happen before `loan_start`. After that, an
     unfunded winning bid is refunded, with no penalty.
   - **Counting:** each Fund spends the Collateral UTxO and increments
     `funded` (contention during the funding window only; acceptable).
     `live` starts at `funded`.
   - **Graduation:** allowed only once the loan is `Repaid` (`paid ≥ due(N)`).
     So a defaulted loan can't have retired certificates, and `live` stays
     accurate.
   - **Recover:** burns one certificate and decrements `live`. The last holder
     takes the remainder.
   - **Leftover sweep:** only when `live == 0` and `now ≥ maturity +
     sweep_delay`.
5. **After default: freeze, no cure.**
   - **Frozen:** coupon claims for steps due *after* the default trigger, and
     graduation.
   - **Still works:** claims for steps already due before default, and
     redeeming coupons already minted.
   - **Repay:** still accepted, as a donation to the vault that helps coupon
     redemptions. It never reverses `Defaulted`.
   - **Enforcement:** the coupon policy and the collateral validator check the
     Loan or Collateral phase.
   - **Tests:** scenario 6 covers this ordering.
6. **CIP-113 core.** We deploy our own core at commit `369e8c2` on devnet and
   preprod, and the README lists its addresses.
7. **One global instrument, not one per loan** (found while planning; this
   replaces the per-loan parameterization in §5.6 and §5.8).
   - **The problem:** per-loan scripts would need Close to write the loan's
     coupon policy ID into a datum. No validator can check that a written
     script hash is the right one, so a keeper could inject a hostile coupon
     policy.
   - **Global scripts:** Gilt deploys every script once: auction, bid, the
     forked issuance, transfer, third-party, coupon policy, vault, collateral.
     The CIP-113 instrument is registered once, at deploy time.
   - **The manifest:** an immutable **GiltManifest** reference UTxO holds every
     script hash. It sits at the always-fail address, carries a one-shot NFT,
     and is created once at deploy. Validators are parameterized only by the
     manifest NFT policy and read the hashes from it. This breaks the
     dependency cycles with no governance trust; the CIP-113 core uses the
     same pattern for its IssuanceCborHex template.
   - **Loan identity:**
     - `loan_id = blake2b_224(cbor(seed OutputReference))`.
     - NFT names: auction / Loan state = `"a" ++ loan_id`, vault =
       `"v" ++ loan_id`, collateral = `"c" ++ loan_id`.
     - The certificate datum gains a `loan_id` field.
   - **Coupon names:** `take(loan_id, 16) ++ decimal(amount)`. A coupon is
     therefore valid only at its own loan's vault, and coupons can't be
     swapped between loans.

## 7. Left to the builder

- Whether instrument registration happens inside Close or in a following
  permissionless Register transaction (transaction size and budget decide).
- How the per-loan scripts are parameterized and the CIP-113 dependency order
  for each loan (follow `applyBond` and `e2e/src/cip113/scripts.ts`).
- Exact encodings (redeemer indices, output-index hints), min-ADA handling,
  CBOR for the commitment.
- How the frontend retries reveal contention.
- Frontend framework, provided it starts with `just frontend`.
- Demo timings (minute-scale intervals) and seed data.

## 8. Build order (for parallel agents)

1. **Scaffold** with cardano-init and make it the first commit. Then add this
   document.
2. **Spec first:** `spec/gilt.md` from this document. Every agent works
   against it.
3. **In parallel:**
   - (a) auction + bid validators and tests;
   - (b) bond fork + collateral and tests;
   - (c) CIP-113 core and Settings deploy on devnet;
   - (d) frontend shell.
4. MeshJS builders, then devnet end-to-end scenarios 1–10.
5. Preprod deployment, then the live demo loan and README.
6. Pitch PDF, then the Midnight add-on.
