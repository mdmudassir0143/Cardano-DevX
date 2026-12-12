# Gilt: Sealed-Bid Rate Auction for Treasury Loans, Specification

## 1. Summary

**Gilt** lets a treasury (a project or a DAO) **borrow ADA against a native
token** at a rate set by a **sealed-bid, uniform-price auction** among lenders.
It is built on the ContractsLibrary: the loan note is a fork of the
event-triggered-assets bond, protocol parameters live in a library
`settings_typed` instance, and the borrower is any `Credential` (a key, a
script, a library smart wallet or a library DAO).

An auction runs in three clock phases. Lenders **commit** one-lot sealed bids
(a hash of rate, salt and owner), then **reveal** them, then anyone **closes**
the auction. Close computes the clearing rate from the on-chain rate
histogram alone. Every winning lot is funded at that single rate and receives a
transferable CIP-113 **certificate**. The treasury repays through the loan's
**vault**, and holders claim **coupon tokens** and redeem them by burning. If a
scheduled payment is missed, anyone may trigger **default** and certificate
holders recover the **collateral** pro rata.

Postures that make the protocol legible:

- **No operator decides anything.** The clearing rate, the winner set and the
  default trigger are recomputed on-chain from datums and the validity range.
  Keepers only submit transactions.
- **One global instrument.** Every script is deployed once. A one-shot
  **GiltManifest** reference UTxO holds all script hashes; validators are
  parameterized only by the manifest NFT policy. A loan is a set of
  NFT-tagged UTxOs keyed by `loan_id`, not a set of scripts.
- **Solvency is enforced, not assumed.** The library bond documents that
  holders "trust the owner to keep the vault funded". Gilt adds locked
  collateral, a cumulative repayment schedule `due(k)` and a permissionless
  default path.
- **Exits never depend on the pause flag.** Pause blocks only new auctions and
  new bids.

### Design choices

| Decision | Choice | Rationale |
| --- | --- | --- |
| Pricing | **Sealed-bid, uniform price** | Every winner gets the clearing rate; undercutting and front-running add nothing. Same mechanism as sovereign debt auctions. |
| Bid shape | **One lot per Bid UTxO, exactly `lot` lovelace** | Hides size. Ladders and multi-lot bids are several UTxOs. |
| Commitment | **`blake2b_256(cbor(CommitPreimage{loan_id, rate_bps, salt, owner}))`**, `salt` 32 bytes | Binds loan, rate, salt and owner; neither replayable across loans nor revealable by a third party. |
| Late-bid guard | **Bid-token mint requires `upper_bound ≤ commit_deadline`** | A bid cannot be placed after any rate has been revealed. |
| Clearing | **Smallest rate whose cumulative lots reach `target_lots`** | Computed from the histogram in the Auction datum only. |
| Tie at the margin | **Earlier revealer wins (`seq < take_at_rate`)** | `seq` is fixed at reveal, so ties cannot be manipulated after the fact. |
| Under-subscription | **All revealed lots accepted at the highest revealed rate**, if `total ≥ min_fill_lots`; else `Failed` | Partial fills are allowed; a floor protects the borrower. |
| Non-reveal | **`penalty_bps` of the lot to the borrower's `payout`** | Makes bidding at many rates and revealing only the favourable ones costly. |
| Loan note | **Forked library bond, one global instrument** | `Deposit` becomes `FundCert`; one shared `start`; coupon from Loan state; coupon names carry a loan tag. |
| Coupon amount | **`coupon` from `Settled`, never from a holder-written datum** | Removes coupon-rate forgery. |
| Principal repayment | **Step `N` pays `coupon`; graduation pays `lot`** | Replaces design §5.8's "final step pays `coupon + lot`". `due(k)` is unchanged. The principal is paid in exactly one place. |
| Repayment tracking | **Vault `paid` counter, cumulative** | Default and release compare `paid` with `due(k)`; independent of redemptions. |
| Default | **Permissionless, freeze with no cure** | After default, later coupon claims and graduation are frozen. `Repay` is accepted only as a donation. |
| Collateral | **Locked at request time, in the Auction UTxO, then in the Collateral UTxO** | Any native asset; no oracle; lenders carry price risk (§8). |
| Parameters | **Snapshot into the Auction datum at creation** | Later Settings changes never alter a live loan. |
| Payout address | **Key address or datum-less script address, never a smart-wallet address** | A library smart wallet counts only its NFT-bearing UTxO. Funds are swept in by an off-chain batch (§4.17). |
| Borrower | **Any `Credential`** via `is_authorized` | Demo 1: `wallet_auth` over a library smart wallet. Demo 2: `dao_treasury` over a library DAO. |
| Double-satisfaction guard | **`PayoutTag{source}` inline datum on every payout of script-held value** | Two spent inputs cannot share one output. |
| Immutability | **No admin, issuer or keeper key moves escrowed funds** | Settings can only change future parameters, through propose, delay, apply. |

## 2. Roles

- **Borrower.** A treasury identified by `borrower: Credential`. Creates the
  request, may cancel before the commit deadline, and releases the collateral
  after full repayment. A key must sign; a script must run as a withdraw-0 in
  the same transaction (`is_authorized`).
- **Lender.** Anyone. Commits sealed bids, reveals them, holds certificates
  (freely transferable), claims coupons and redeems them.
- **Keeper.** Anyone. Runs the permissionless cranks: record reveals, close,
  fund, refund, settle unrevealed bids, trigger default, sweep. Every payout a
  keeper triggers goes to an address fixed in a datum.
- **Protocol governance.** The Settings proposer/applier (a multisig). Can
  change future parameters through propose, delay, apply. Cannot touch a live
  loan.
- **Attestor (optional).** A Settings-named credential that mints borrower
  eligibility tokens (Midnight add-on, §4.2a). Gates only who can create a
  request.
- **Core protocol** (trusted infrastructure). The CIP-113 registry, the PLB and
  the library `settings_typed` validator.

Scripts (all global, deployed once):

| Script | Kind | Purpose |
| --- | --- | --- |
| `manifest.manifest_nft` (param `seed`) | mint | One-shot NFT of the manifest. |
| `manifest.hold` | spend | Always fails: the manifest UTxO is immutable. |
| `auction.auction` (param `manifest_policy`) | mint + spend | Auction/Loan-state UTxO and its NFT; creates vault and collateral NFTs at Close. |
| `bid.bid` (param `manifest_policy`) | mint + spend | Bid token and Bid/RevealedBid UTxO. |
| `gilt_bond.issuance` | withdraw (CIP-113 minting logic) | Certificate mint/burn (`FundCert`, `Advance`, `Retire`, `RecoverCert`, `Register`). |
| `gilt_bond.transfer`, `gilt_bond.third_party` | withdraw | Name-monotone transfer; opt-in issuer-triggered claims. |
| `gilt_bond.coupon_policy` | mint | Coupon tokens `cNt`. |
| `gilt_bond.vault` | spend | Per-loan vault: `Repay`, `Redeem`, `SweepLeftover`. |
| `collateral.collateral` | spend | Collateral UTxO: `CountFunding`, `Release`, `TriggerDefault`, `Recover`. |
| `adapters.wallet_auth`, `adapters.dao_treasury` | withdraw + publish | Borrower credentials for the demos. |

## 3. State model

### 3.1 GiltManifest and Settings

The **GiltManifest** is one UTxO at `manifest.hold` (always-fail) carrying the
one-shot manifest NFT. Datum `GiltManifest { auction, bid, issuance,
cip_policy, transfer, third_party, coupon_policy, vault, collateral,
registry_node_cs, plb, settings_policy, settings_name }`. It is created once at
deploy, before the CIP-113 instrument registration (which reads it), and read as a
reference input by every validator (`read_manifest`). Hashes in the manifest
are therefore unforgeable by a keeper, which per-loan parameterization would
not allow.

**Settings** is a library `settings_typed` instance with datum
`ProtocolSettings { gilt: GiltParams }`, `GiltParams { fee_bps, fee_address,
penalty_bps, tick_bps, max_ticks, min_commit_ms, min_reveal_ms,
min_funding_ms, min_grace_ms, sweep_delay_ms, paused, attestor,
require_attestation }`. It is read by `read_settings`.

### 3.2 Loan identity and names

- `loan_id = blake2b_224(cbor.serialise(seed: OutputReference))`, where `seed`
  is the output spent by `CreateAuction`.
- Auction NFT name `#"61" ++ loan_id`, vault NFT name `#"76" ++ loan_id`,
  collateral NFT name `#"63" ++ loan_id`. All three are minted under the
  auction policy.
- Bid token: policy = the bid script hash, name = `loan_id`.
- Coupon asset name: `take(loan_id, 16) ++ decimal_ascii(amount)` under
  `coupon_policy`. A coupon is valid only at its own loan's vault.

### 3.3 Auction UTxO (also the read-only Loan state)

Held at `auction.auction`, authenticated by the auction NFT. Datum
`AuctionDatum { loan_id, terms, phase }`.

`Terms` (immutable after creation): `borrower`, `payout`, `lot` (lovelace per
lot, the bond's unit principal), `target_lots`, `min_fill_lots`,
`max_rate_bps`, `tick_bps`, `interval_ms`, `periods`, `grace_ms`,
`funding_window_ms`, `commit_deadline`, `reveal_deadline`, `collateral:
(PolicyId, AssetName, Int)`, `attestation`, and the Settings **snapshot**
`fee_bps`, `fee_address`, `penalty_bps`, `sweep_delay_ms`.

`Phase`:

| Phase | Meaning |
| --- | --- |
| `Bidding` | Commit window open; no rate revealed. |
| `Revealing { histogram }` | At least one reveal recorded. `histogram: Pairs<rate_bps, lots>`, ascending by rate. |
| `Cancelled` | Borrower cancelled before `commit_deadline`. |
| `Failed` | Close found `total < min_fill_lots`. |
| `Settled { rate_bps, accepted, take_at_rate, coupon, loan_start }` | Close succeeded. `loan_start = reveal_deadline + funding_window_ms`. |

Before Close the Auction UTxO holds the collateral. After Close it holds only
the NFT and min-ADA and serves as the Loan state that bid, coupon and default
logic reference.

### 3.4 Bid and RevealedBid UTxO

Held at `bid.bid`, one bid token per UTxO. Datum `BidDatum { loan_id, owner,
refund, state }`, `state = Sealed { commitment } | Revealed { rate_bps, seq }`.
Value: the bid token plus `lot` ≤ lovelace ≤ `lot + 5_000_000`. The off-chain
builder uses `lot + 2_000_000`.

### 3.5 Vault UTxO

Held at `gilt_bond.vault`, authenticated by the vault NFT. Datum
`GiltVaultDatum { loan_id, paid }`. `paid` is the cumulative ADA added by
`Repay`; it is not reduced by redemptions.

### 3.6 Collateral UTxO

Held at `collateral.collateral`, authenticated by the collateral NFT. Holds the
full collateral asset. Datum `CollateralDatum { loan_id, phase }`:

| Phase | Meaning |
| --- | --- |
| `Locked { funded }` | Loan running; `funded` counts certificates minted. |
| `Defaulted { live, defaulted_at }` | Default triggered at lower bound `defaulted_at`; `live` is the certificates not yet recovered. |
| `Released` | Collateral returned to the borrower after full repayment. |

### 3.7 Certificate and coupon (forked bond)

The certificate is the library's CIP-113 certificate at the PLB, holder-staked
(ownership = inline stake credential), with asset name = one byte, the current
step. Datum `GiltCertificateDatum { start, commit, cnt_policy, loan_id }`.
`start = loan_start` for every certificate of the loan. Transfer and
third-party preserve `start`, `cnt_policy` and `loan_id` byte-for-byte.

A coupon `cNt` is a native asset under `coupon_policy`, name as in §3.2,
quantity 1 per claim. Redemption burns it at the vault.

### 3.8 Schedule and arithmetic

- `year_ms = 31_536_000_000`. Rates are annual basis points.
- `coupon(lot, rate_bps, interval_ms) = lot * rate_bps * interval_ms /
  (10_000 * year_ms)`, integer floor division. Example: `coupon(100_000_000,
  1200, 2_628_000_000) = 1_000_000`.
- `due(k) = accepted * coupon * k + (if k == periods then accepted * lot else
  0)`. Example: `due(3, 3, 4, 1_000_000, 100_000_000) = 412_000_000`.
  Release, TriggerDefault and graduation evaluate `due` with the Collateral's
  `funded` count in place of `accepted`: unfunded winners were refunded, so
  the borrower owes nothing on them. The Vault's Repay cap keeps `accepted`.
- Step `k` (1 ≤ k ≤ `periods`) is due at `start + k * interval_ms`.
- `fee(lot) = floor(lot * fee_bps / 10_000)`; `penalty(lot) = floor(lot *
  penalty_bps / 10_000)`.
- `share(remaining, live) = floor(remaining / live)`, and `remaining` when
  `live == 1`.

### 3.9 Payout tag

Every output that releases value from script-held funds carries inline datum
`PayoutTag { source: OutputReference }` naming the input it pays for. This
covers bid lots (principal, fee, refund, penalty), collateral (cancel, failed
close, release, recover), vault redemptions (tag = the vault input's outref)
and sweeps. Freshly minted coupon and certificate outputs are exempt. `paid_tagged(outputs, to, source)`
sums the lovelace of outputs to `to` tagged with `source`.

## 4. Transactions

Each section is one transaction (or one family). Rules stated per section are
the validator obligations; builders must also satisfy the library's
composability rule (ARCHITECTURE §1.1): validators never assert total inputs,
total outputs, total value or the exact signer set, only their own UTxOs,
authorization, time and related tokens. Every continuation has an exact value
(its NFT, the expected ADA/assets, nothing else) and `reference_script: None`.

### 4.1 Deploy (once per network)

| | |
| --- | --- |
| **Effect** | Deploy the CIP-113 core, the Settings instance, mint the manifest NFT (`manifest.manifest_nft`, one-shot on `seed`), create the GiltManifest UTxO at `manifest.hold`, and register the instrument once in the CIP-113 registry (`GiltMintingAction.Register`, frozen stance as in the library). |
| **Rule** | The manifest is never spent. No per-loan registration exists. The GiltManifest UTxO must exist **before** the bond registration transaction: `Register` reads it as a reference input (its `transfer` and `third_party` hashes pin the frozen stance), so the two cannot share one transaction. |

### 4.2 CreateAuction

| | |
| --- | --- |
| **Inputs** | `seed` (any wallet UTxO, its outref defines `loan_id`); the collateral asset; borrower authorization. |
| **Reference inputs** | Manifest, Settings. (The attestation token, when required, is in a spent input, not a reference input.) |
| **Mint** | `auction` policy: exactly `auction_name(loan_id(seed))` × 1, no other name. |
| **Outputs** | Auction UTxO at `m.auction`: NFT + exactly the collateral amount + min-ADA, datum `AuctionDatum { loan_id, terms, Bidding }`. |
| **Constraints** | `lot > 0`; `target_lots ≥ min_fill_lots ≥ 1`; `periods ≥ 1`; `interval_ms > 0`; `tick_bps` equals the Settings tick; `max_rate_bps % tick == 0` and `max_rate_bps / tick ≤ max_ticks`; `commit_deadline ≥ upper_bound + min_commit_ms`; `reveal_deadline ≥ commit_deadline + min_reveal_ms`; `funding_window_ms ≥ min_funding_ms`; `grace_ms ≥ min_grace_ms`; `fee_bps`, `fee_address`, `penalty_bps`, `sweep_delay_ms` equal the current Settings; `paused == False`; if `require_attestation`: Settings `attestor = Some(a)`, `attestation = Some((policy, name))` with `policy == attestation_policy(a)` and `name == attestation_name(borrower)`, and that asset is in a spent input (see §4.2a); the borrower is authorized. |

### 4.2a Attestation token (Midnight add-on)

Only read by CreateAuction, and only when Settings `require_attestation` is
true. The token is minted off-protocol by the Settings `attestor`, after it
sees a verified eligibility proof on Midnight (`midnight/README.md`).

- **Policy.** `attestation_policy(attestor)`: for `VerificationKey(k)`, the
  hash of the native script `ScriptPubkey(k)`, that is
  `blake2b_224(#"00" ++ #"8200581c" ++ k)`; for `Script(h)`, `h` itself (any
  policy the attestor controls, e.g. a multisig native script).
- **Name.** `attestation_name(borrower)`: the borrower credential's 28-byte
  hash (key or script). A token issued to one borrower cannot open an auction
  for another.
- **Presence.** At least one unit in a **spent** input of the CreateAuction
  transaction. A reference input is not enough: anyone can reference any UTxO.
  The token is not burned; it returns to the borrower as change and can be
  reused for later requests.
- `require_attestation` with `attestor = None` makes CreateAuction fail
  (governance error, fixed by a Settings update).
- **Trust.** The attestor can only gate who creates a request. It never
  signs, spends or receives anything in any Gilt script action.

### 4.3 CancelAuction

| | |
| --- | --- |
| **Inputs** | Auction UTxO with redeemer `CancelAuction`. |
| **Constraints** | Phase is `Bidding`; `upper_bound < commit_deadline`; borrower authorized. |
| **Outputs** | Continuation with phase `Cancelled`, NFT + min-ADA only. Collateral to `payout`, tagged with the Auction input's outref. |
| **Note** | Pause is not read. Bids already placed refund under §4.9 and §4.10. |

### 4.4 Commit (MintBid)

| | |
| --- | --- |
| **Reference inputs** | Manifest, Settings, the Auction UTxO (read by `loan_id`). |
| **Mint** | Bid policy `MintBid`: one token per Bid UTxO, name `loan_id`. |
| **Outputs** | One Bid UTxO per token at `m.bid`: datum `BidDatum { loan_id, owner, refund, Sealed { commitment } }`, `commitment` exactly 32 bytes, value = the token + `lot` ≤ lovelace ≤ `lot + 5_000_000`. |
| **Constraints** | Auction phase `Bidding`; `upper_bound ≤ commit_deadline`; not paused. |
| **Burn** | `BurnBid` admits negative quantities only, alongside bid spends of the same `loan_id`. |

### 4.5 Reveal (batched, with RecordReveal)

| | |
| --- | --- |
| **Inputs** | One or more Sealed Bid UTxOs of one loan, each with `Reveal { rate_bps, salt }`; the Auction UTxO with `RecordReveal`. |
| **Window** | `lower_bound > commit_deadline` and `upper_bound ≤ reveal_deadline`. |
| **Bid checks** | `owner` authorized; `commitment` matches `CommitPreimage { loan_id, rate_bps, salt, owner }`; `rate_bps ≤ max_rate_bps`; `rate_bps % tick_bps == 0`; the Auction input of this `loan_id` is spent with `RecordReveal` in the same transaction. |
| **Bid output** | Same address, same value, datum `Revealed { rate_bps, seq }` where `seq` is the value `record` returns for this bid. |
| **Auction checks** | Phase `Bidding` or `Revealing`. Processing the revealed bids **in outref-sorted order**, the continuation's histogram equals the fold of `record` over their rates; value unchanged. First reveal moves `Bidding` to `Revealing`. |
| **seq** | `record(histogram, rate)` returns the new histogram and `seq` = the count at `rate` before the increment. Same-rate reveals in one batch get 0, 1, 2… in sorted-outref order. |
| **Contention** | Reveals queue on the Auction UTxO. A liveness cost only; the frontend retries on conflict. |

### 4.6 Close

Permissionless, `lower_bound > reveal_deadline`, phase `Revealing` or `Bidding`.
`clear(histogram, target_lots, min_fill_lots)`:

- `total = Σ histogram`. If there were no reveals or `total < min_fill_lots`
  the result is `Fail`.
- Otherwise `rate_bps` = smallest rate whose cumulative lots (cheapest first)
  reach `target_lots`; if `total < target_lots` every revealed lot is accepted
  and `rate_bps` is the highest revealed rate. `accepted = min(total,
  target_lots)`; `take_at_rate = accepted - cum(< rate_bps)`.
- A RevealedBid **wins** iff `rate < rate_bps` or (`rate == rate_bps` and `seq
  < take_at_rate`).

**Fail:** phase becomes `Failed`; the collateral goes to `payout`, tagged.

**Settled:** phase becomes `Settled { rate_bps, accepted, take_at_rate,
coupon(lot, rate_bps, interval_ms), loan_start = reveal_deadline +
funding_window_ms }`. The transaction also mints `vault_name` and
`collateral_name` (one each, auction policy) and creates:

- Vault output at `m.vault`: vault NFT + min-ADA, datum `{ loan_id, paid: 0 }`;
- Collateral output at `m.collateral`: collateral NFT + the full collateral,
  datum `{ loan_id, Locked { funded: 0 } }`.

The validator does not fix their lovelace. Off-chain, Close funds each with the
min-ADA of its largest later datum (`paid` near 2^63; `Defaulted` with large
`live` and `defaulted_at`) plus a margin, because every later continuation
(`CountFunding`, `TriggerDefault`, `Redeem`) keeps the value exactly while
the datum grows. Funded at the bare min-ADA of the Close datum, the
`TriggerDefault` continuation would fall below the ledger's minimum.

The Auction UTxO keeps its NFT and min-ADA and becomes the Loan state. Mint
without `CreateAuction` is admitted only in a Close transaction, for exactly
those two names. The only burn admitted is -1 of `vault_name(loan_id)`, only
when that vault is spent with `SweepLeftover`.

At most one auction may be closed per transaction (the mint-size check admits
exactly two names); this is a liveness limit, not a safety one.

### 4.7 Fund (per winning bid, permissionless, parallel)

| | |
| --- | --- |
| **Inputs** | A RevealedBid with `Fund`; the loan's Collateral UTxO with `CountFunding`. |
| **Reference inputs** | Manifest, Settings, Loan state (phase `Settled`). |
| **Checks** | `wins` holds; `upper_bound ≤ loan_start`. |
| **Outputs** | `payout` receives ≥ `lot - fee(lot)`, tagged with the bid's outref; `fee_address` receives ≥ `fee(lot)`, tagged. Collateral continues (`CountFunding`) with `Locked { funded + n }` and an unchanged value, where `n ≥ 1` is the number of bid inputs at `m.bid` holding this loan's bid token and spent with `Fund` in the transaction. |
| **Mint / burn** | Bid token -1. `cip_policy` mints exactly one step-0 certificate (`FundCert`): at the PLB with inline stake = the bid's `owner`, datum `{ start: loan_start, commit: None, cnt_policy: m.coupon_policy, loan_id }`. `FundCert` requires a bid input of this `loan_id` spent with `Fund`. |
| **Contention** | Every Fund spends the Collateral UTxO. Funding contention occurs only inside the funding window. |

### 4.8 Refund

Per bid, permissionless. Allowed when:

- phase `Cancelled`; or phase `Failed` and the bid is Revealed (a Sealed bid in a
  `Failed` auction settles via §4.9 with the penalty, per G5); or
- phase `Settled` and the bid is Revealed with `!wins`; or
- phase `Settled`, Revealed with `wins`, and `lower_bound > loan_start` (an
  unfunded winner; no penalty).

`refund` receives ≥ `lot`, tagged with the bid's outref. Bid token -1. Two
bids refunded to one address need two separate tagged outputs.

### 4.9 SettleUnrevealed

Per Sealed bid, permissionless, `lower_bound > reveal_deadline`. If phase is
`Cancelled`: `refund` receives ≥ `lot`. Otherwise `refund` receives ≥ `lot -
penalty(lot)` and `payout` receives ≥ `penalty(lot)`, each tagged. Bid token -1.

### 4.10 Repay

Anyone. Spends the Vault with `Repay`; the continuation keeps address, NFT and
`loan_id`, and `paid' = paid + gain` where `gain > 0` is the ADA actually
added, and `paid' ≤ due(periods)`: over-repayment is refused. No other assets
are added. After default Repay is still accepted, as a
donation that helps coupon redemptions; it never reverses `Defaulted`. The
demo repays from the smart wallet through its M-of-N spend path.

### 4.11 Coupon claim (step k, `Advance`)

The certificate holder (or the issuer on the opt-in third-party path) burns the
current step name and mints the next, together with one coupon.

- Coupon mint: exactly one name, quantity 1, `decode_coupon(cert.loan_id, name)
  == Some(amount)`. Reads Loan state from a reference input.
- `k_out = k_in + 1 ≤ periods`; `amount == Settled.coupon` for every k,
  including `k == periods`; `lower_bound ≥ start + k_out * interval_ms`.
- If Collateral is `Defaulted { defaulted_at }`, additionally `start + k_out *
  interval_ms ≤ defaulted_at`.
- `Advance` requires the coupon mint under `m.coupon_policy`. Burns are always
  admitted by the coupon policy.
- The coupon is bound to the certificate actually advancing: the policy takes
  the single certificate input at `Script(m.plb)` under `m.cip_policy`; its
  datum's `loan_id` is the loan whose tag the coupon name must carry, and its
  step is `k_in`. The policy requires the exact certificate burn of `k_in` and
  mint of `k_out` under `m.cip_policy`. One positive coupon unit (one
  certificate) per transaction; burns may accompany it.

> **Note (schedule split).** Design §5.8 says "the final step pays `coupon +
> lot`". The implementation splits it: **step N pays `coupon`; graduation
> (§4.13) pays `lot`.** The principal is minted only by graduation, so it can
> never be paid twice, matching the library (step coupons are interest, the
> graduation coupon is the principal). `due(k)` is unchanged.

### 4.12 Redeem (burn-to-pay)

Spends the Vault with `Redeem { payouts }`. The vault's net ADA loss equals
`Σ decode_coupon(loan_id, name) × burned`, over burned names under
`m.coupon_policy` carrying this loan's tag. Burned names with another loan's
tag contribute nothing and fail if they are the only burn. The payouts are
present and tagged with the vault input's outref. The vault continuation keeps
its NFT, address, `loan_id` and `paid`.

### 4.13 Graduate

The holder retires a certificate at step `periods`: burn the certificate
(`Retire`) and mint one coupon with `decode_coupon(cert.loan_id, name) == lot`
(graduation pays the principal only; step N already paid its `coupon`). The Vault
Collateral is `Released`, or `Locked { funded }` with the Vault reference
showing `paid ≥ due(periods)` computed on `funded` lots (§3.8); a `Defaulted`
Collateral fails. There is no continuation.

### 4.14 TriggerDefault

Permissionless. Spends the Collateral UTxO (`Locked { funded }`) with
`TriggerDefault`. Requires some `k ≤ periods` with `lower_bound ≥ loan_start +
k * interval_ms + grace_ms` and the Vault reference showing `paid < due(k)`,
computed on `funded` lots (§3.8). The lower bound must be finite; the
triggerer chooses it, bounded above by real time, and an earlier value only
narrows the coupon claims admitted after default (`due_at ≤ defaulted_at`). The
validator searches `k` from 1 upward; the redeemer carries no data. The
continuation has phase `Defaulted { live: funded, defaulted_at: lower_bound }`
and an unchanged value.

### 4.15 Recover

A certificate holder burns one certificate name at any step (`RecoverCert`) and
the Collateral UTxO is spent with `Recover`. Requires phase `Defaulted { live ≥
1 }` and exactly one certificate input at the PLB under `m.cip_policy`, whose
datum `loan_id` is this loan, and the mint under `m.cip_policy` is exactly
that step name at -1 (an Advance, which keeps a live certificate, is refused),
so one certificate can never unlock two collaterals or recover twice. The caller receives
`share(remaining, live)` of the collateral asset in outputs tagged with the
Collateral input's outref, at any address: `RecoverCert` requires the holder's
authorization, so the holder controls the transaction's outputs, and the tag
still stops one output from paying two inputs. `RecoverCert` also refuses any
positive mint under `m.coupon_policy` in the same transaction, and so does
the Collateral validator (burns stay allowed). `live' = live - 1`, `defaulted_at` is kept and the continuation
holds exactly `share` less collateral. When `live == 1` the remainder is paid out and the
continuation keeps the NFT with zero collateral. Coupons already minted stay
redeemable at the vault, first come first served. The frontend tells holders to
claim due coupons and redeem them before recovering.

### 4.16 Release and SweepLeftover

**Release.** Borrower authorized; Vault reference shows `paid ≥ due(periods)`
computed on `funded` lots (§3.8); phase `Locked { funded }`. The full collateral asset goes to `payout`, tagged; the
continuation has phase `Released` and holds exactly the NFT and the input's
lovelace. This can happen
before holders graduate, because the vault already holds everything owed.
An early Release (including with `funded = 0`) ends funding: `CountFunding`
needs `Locked`, so no further Fund succeeds, and unfunded winners refund after
`loan_start`.

**SweepLeftover.** Spends the Vault. Requires Collateral `Defaulted { live: 0 }`
only (there is no sweep for a `Released` loan), and `lower_bound > loan_start + periods * interval_ms +
sweep_delay_ms`. Everything goes to `payout`, tagged, and the vault NFT is
burned (admitted by the auction policy). Holders must claim and redeem
within `sweep_delay_ms` of maturity (§7).

### 4.17 Smart-wallet and DAO helpers

- **Demo 1.** `borrower = Script(wallet_auth)`. `wallet_auth` (param
  `wallet_policy`) approves iff an input holding the wallet NFT (any name
  under `wallet_policy`, at `Script(wallet_policy)`) is spent with
  the library smart-wallet `Spend` redeemer, so M-of-N and rule scripts run.
  `payout` is the council's native 2-of-3 script address. The off-chain
  `sweepToWallet` batch moves funds from that address into the wallet with a
  library `Deposit` after funding, so Fund stays parallel and keeps its tags.
  The frontend refuses a smart-wallet script hash as `payout`.
- **Demo 2.** `borrower = Script(dao_treasury)`. `dao_treasury` (params
  `proposal_policy`, `treasury_wallet_policy: Option<PolicyId>`,
  `gilt_auction_policy`) takes the withdraw redeemer
  `GiltAction { loan_id: Option<ByteArray>, action: ByteArray }` and approves
  iff all of these hold:
  - **Approved by a vote.** The library DAO binds a vote only to effect
    script hashes (`ProposalDatum.results`); it has no effect datum. So the
    action is bound through the effect hash. The approving option's effect
    is the native script `RequireAnyOf [RequireAllOf [], RequireSignature
    tag]`, with `tag = blake2b_224(own_hash ++ cbor(GiltAction))`. Its CBOR is
    `8202828201808200581c ++ tag`, and its hash is
    `blake2b_224(0x00 ++ that CBOR)`. The script always validates, so `tag`
    serves only to identify the action. The adapter requires library
    `am_i_the_winner(proposal_policy, effect_hash, tx)`. That is, exactly one
    proposal input (NFT under `proposal_policy`, at `Script(proposal_policy)`)
    is **spent** with `EndProposal { winner: Some(effect_hash) }`, which the
    proposal validator checks against the tally.
  - **One-shot.** This is the library's own execution flow. `EndProposal`
    burns the proposal NFT, so a winning proposal authorizes exactly one
    transaction. A referenced proposal does not count. Before `EndProposal`,
    the effect's stake credential must be registered (otherwise the library
    cannot end the poll).
  - **One transaction.** `EndProposal`, the effect's withdraw-0 (its native
    script in the witness set) and the Gilt action must all be in **one**
    transaction. The adapter only sees that transaction.
  - **Effect griefing.** The effect native script always validates, so
    anyone can deregister its stake credential. This lets them take the
    registration deposit and delay `EndProposal` (the poll cannot end while
    the winner is unregistered). A cancel must still land before
    `commit_deadline`. Off-chain therefore registers the effect and submits
    `EndProposal` + effect withdraw-0 + Gilt action in the very next
    transaction, and registers it again if it was deregistered. The worst
    case is a lost deposit and a delay; no action can be forged.
  - **The transaction does exactly that action.**
    - `loan_id: Some(id)` (cancel, release):
      - `action = name ++ cbor(r)`, for a spent input holding
        `(gilt_auction_policy, name)` with quantity 1, where `name` is
        `61 ++ id` (Auction UTxO, `CancelAuction`) or `63 ++ id` (Collateral
        UTxO, `Release`) and `r` is its spend redeemer. The name is part of
        the bytes because `CancelAuction` and `Release` encode to the same
        `Data`.
      - Every input carrying a `gilt_auction_policy` token, and every
        `gilt_auction_policy` mint or burn, concerns only the names
        `61/76/63 ++ id`.
    - `loan_id: None` (create): `action = cbor(seed)`. That seed is spent, no
      input carries a `gilt_auction_policy` token, and the
      `gilt_auction_policy` mint is exactly
      `{61 ++ blake2b_224(action): 1}` (= `auction_name(loan_id(seed))`).
      A create vote binds only the seed, not the terms: voters trust the
      seed's owner (who builds the create) to set the terms they discussed.
      With `treasury_wallet_policy = Some(p)`, the wallet's M-of-N must also
      sign the create, which limits this trust.
    - Because one withdrawal satisfies every `is_authorized` check in the
      transaction, these isolation rules keep a second loan's borrower action
      from riding on the vote.
  - **Treasury wallet.** If `treasury_wallet_policy = Some(p)`, a wallet UTxO
    of `p` is also spent with the smart-wallet `Spend` redeemer (the
    `wallet_auth` rule), so funds and collateral leave the DAO's smart wallet
    under its own rules.

## 5. Determinism & time

- Every time rule reads the transaction validity interval. `upper_bound` rules
  (commit, reveal end, fund, cancel) are sound because the ledger guarantees `now
  ≤ upper_bound`; `lower_bound` rules (reveal start, close, refund, settle,
  claim, default, sweep) are sound because `now ≥ lower_bound`.
- Windows: commit `(.., commit_deadline]`; reveal `(commit_deadline,
  reveal_deadline]`; close after `reveal_deadline`; funding up to `loan_start =
  reveal_deadline + funding_window_ms`; step `k` due at `loan_start + k *
  interval_ms`; default eligible at `loan_start + k * interval_ms + grace_ms`.
- Coupon amounts are schedule constants, so a late claim lands on the same
  amount; staleness costs nothing.
- Clearing, `seq`, `wins` and `due(k)` are pure functions of datums; the
  off-chain mirror in `off-chain/src/gilt/math.ts` must produce the same
  results as `on-chain/lib/gilt/math.ak`.
- Same-rate reveals in one transaction are ordered by input outref, so the
  batch is deterministic.
- Coupon accrual starts at `loan_start` regardless of when Fund happens.
- Release and refund of cancelled or failed auctions read no deadline other than
  those stated above; pause is read nowhere except §4.2 and §4.4.

## 6. Invariants

- **G1: Commit window.** A bid token is minted only while the Auction is
  `Bidding`, unpaused, and `upper_bound ≤ commit_deadline`. No bid can be
  placed after any rate has been revealed.
- **G2: Commitment binding.** A Reveal succeeds only if `blake2b_256(cbor(
  CommitPreimage { loan_id, rate_bps, salt, owner })) == commitment`. Changing
  any field changes the hash, so a reveal cannot be forged or replayed across
  loans or owners.
- **G3: Owner-only reveal.** A Reveal needs the salt and the authorization of
  `owner`. Another party cannot reveal a bid.
- **G4: Rate range.** A revealed `rate_bps` satisfies `rate_bps ≤ max_rate_bps`
  and `rate_bps % tick_bps == 0`.
- **G5: Non-reveal penalty.** A Sealed bid after `reveal_deadline` can only be
  settled with `penalty(lot)` to `payout` and the rest to `refund` (none if the
  auction was `Cancelled`).
- **G6: Fixed bid size.** Every Bid UTxO holds exactly one lot (`lot` ≤ lovelace
  ≤ `lot + 5_000_000`) and exactly one token, so bid size leaks nothing.
- **G7: On-chain clearing.** The `Settled` fields are exactly `clear(histogram,
  target_lots, min_fill_lots)` and `coupon(lot, rate_bps, interval_ms)`. No
  redeemer or operator input chooses the rate or the winner set.
- **G8: Fixed winner set.** `seq` is assigned at reveal in outref-sorted order
  and `wins` depends only on `(rate, seq, Clearing)`. The accepted lots equal
  `accepted`.
- **G9: Single exit per bid.** Each bid leaves the protocol through exactly one of
  Fund, Refund or SettleUnrevealed, each of which spends the Bid UTxO and burns
  its token.
- **G10: Tagged payouts.** Every payout of script-held value carries
  `PayoutTag { source }` naming the input it pays for; two inputs cannot be
  satisfied by one output.
- **G11: Certificate cap.** Certificates are minted only by `FundCert`, one per
  Fund of a winning bid, and the Collateral `funded` counter increments each
  time. At most `accepted` certificates exist per loan.
- **G12: Coupon from Loan state.** Every scheduled coupon equals `Settled.coupon`,
  read from the Loan state reference input. A holder-written datum cannot
  change it. Graduation equals `lot`.
- **G13: Exact repay counter.** `Repay` increases `paid` by exactly the ADA added
  to the vault, keeps `paid' ≤ due(periods)` (over-repayment is refused) and adds
  no other assets.
- **G14: Default only when due.** Default requires some `k ≤ periods` past
  `loan_start + k * interval_ms + grace_ms` with `paid < due(k)` (on `funded`
  lots).
- **G15: Pro-rata recovery.** Each Recover pays `share(remaining, live)`,
  decrements `live`, burns one certificate, and the last holder receives the
  remainder. No holder can take more than their share.
- **G16: Release gate.** Collateral is released only when `paid ≥ due(periods)`
  (on `funded` lots),
  the phase is `Locked`, and the borrower is authorized.
- **G17: Parameter snapshot.** Terms are copied from Settings at creation and
  cannot change; a later Settings update never alters a live loan.
- **G18: Fixed destinations.** Every address that can receive funds from an
  action (`payout`, `refund`, `fee_address`, committed credential) is fixed in a
  datum; a keeper cannot redirect any payout.
- **G19: Pause scope.** The pause flag blocks only `CreateAuction` and bid-token
  minting. Cancel, reveal, close, fund, refund, settle, repay, claim, redeem,
  graduate, default, recover, release and sweep never read it.
- **G20: Exact continuations.** Every continuation holds its NFT plus the
  expected ADA/assets and nothing else, keeps its datum shape, and carries no
  `reference_script`. Datum, token and script smuggling into protocol UTxOs is
  impossible.
- **G21: Immutable instrument.** All scripts are global and their hashes sit in
  the GiltManifest, which can never be spent. No admin or keeper key can move
  escrowed funds or change a loan's terms.
- **G22: Default freeze.** After `Defaulted`, coupon claims for steps due after
  `defaulted_at`, and graduation, fail. Claims due before default, coupon
  redemption and Repay (as a donation) still work.
- **G23: Loan-bound coupons.** A coupon is valid only at the vault of the loan
  whose tag it carries; coupons cannot be swapped between loans.
- **G24: Funding cutoff.** Fund requires `upper_bound ≤ loan_start`; after that
  an unfunded winning bid can only be refunded, with no penalty.
- **G25: Burn-to-pay exactness.** A Redeem releases exactly `Σ decode_coupon ×
  burned` ADA for coupons of this loan, and the coupons are destroyed.
- **G26: Ownership.** Ownership of a certificate is its inline stake credential;
  it moves with the token and carries the right to that unit's future coupons,
  principal coupon and collateral share. Name monotonicity and one claim per
  step are inherited from the library bond.

## 7. Threat model & assumptions

### Defended

Each bullet maps to one invariant and one test (named per the owning task's
test list; the owning task adds any test not listed).

| Threat | Defence | Inv. | Test anchor |
| --- | --- | --- | --- |
| **Late bid** after reveals start | Bid-token mint requires `upper_bound ≤ commit_deadline` and phase `Bidding`. | G1 | `mint_bid_fails_after_commit_deadline` |
| **Reveal forgery or replay** | The commitment binds `loan_id`, rate, salt and owner. | G2 | `reveal_fails_wrong_salt`, `commitment_changes_with_each_field` |
| **Revealing someone else's bid** | Needs the salt and `owner`'s authorization. | G3 | `reveal_fails_other_owner_signs` |
| **Out-of-range rates** | Bounded by `max_rate_bps` and the tick. | G4 | `reveal_fails_rate_above_max`, `reveal_fails_off_tick` |
| **Strategic non-reveal** | Penalty to the borrower. | G5 | `settle_unrevealed_penalty_split` |
| **Size leakage** | Fixed one-lot bids. | G6 | `mint_bid_fails_wrong_lot`, `mint_bid_fails_two_tokens_one_output` |
| **Operator-chosen clearing rate** | Rate computed from the on-chain histogram only. | G7 | `close_fails_wrong_rate_in_datum`, `prop_clearing_accepts_exactly_min_target_total` |
| **Winner-set manipulation** | `seq` tie-break fixed at reveal. | G8 | `reveal_batch_two_bids_same_rate_assigns_seq_0_and_1`, `fund_fails_marginal_seq_over_take` |
| **Double funding or refunding** | Bid token burned and Bid UTxO spent. | G9 | `fund_fails_loser`, `refund_ok_loser` (the spent input cannot be replayed) |
| **Double satisfaction** | Payouts tagged with the source outref. | G10 | `refund_two_bids_one_untagged_output_fails`, `close_fails_collateral_untagged` |
| **Certificate over-issuance** | At most `accepted` lots, one per winning bid, counted on the Collateral UTxO. | G11 | `fund_cert_fails_two_certs`, `fund_cert_fails_without_bid_fund`, `count_funding_fails_without_bid_fund` |
| **Coupon rate forgery** | Rate read from Loan state, not the holder's datum. | G12 | `claim_fails_wrong_amount` |
| **Repay counter inflation** | `paid` must equal the ADA actually added and never exceed `due(periods)`. | G13 | `repay_fails_paid_overstated`, `repay_fails_above_due_n` |
| **Premature default** | `due(k)` and the grace period. | G14 | `default_fails_within_grace`, `default_fails_when_paid_up` |
| **Collateral drain** | Pro rata, remainder to the last holder. | G15 | `recover_pro_rata_3_holders_10_tokens`, `recover_fails_overtake` |
| **Early collateral release** | Requires `paid ≥ due(periods)`. | G16 | `release_fails_underpaid_by_1` |
| **Live-loan parameter changes** | Snapshot in the Auction datum. | G17 | `create_fails_snapshot_mismatch_fee` |
| **Keeper redirecting payouts** | Every address fixed in datum. | G18 | `fund_fails_payout_short_by_1`, `refund_ok_loser` |
| **Pause trapping funds** | Exits ignore pause. | G19 | e2e scenario 10 (paused protocol: new bids blocked, exits work) |
| **Datum, token or script smuggling** | Exact value, no reference scripts on continuations. | G20 | `close_fails_extra_asset_in_vault` |

Further defences without a separate threat bullet: manifest immutability (G21),
default freeze (G22; `claim_due_before_default_succeeds`,
`claim_due_after_default_fails`, `graduate_fails_when_defaulted`), loan-bound
coupons (G23; `claim_fails_other_loan_tag`, `redeem_fails_foreign_tag_only`),
the funding cutoff (G24; `fund_fails_after_loan_start`,
`refund_ok_unfunded_winner_after_start`), burn-to-pay exactness (G25;
`redeem_exact`, `redeem_fails_overpay_by_1`).

### Assumptions / out of scope

- **Reveal contention.** Reveals queue on the Auction UTxO. A liveness risk only:
  it can delay, never mis-compute. The reveal window is sized for it.
- **Collateral value.** Lenders carry the price risk of the borrower's token (no
  oracle, by design). Default happens only when a scheduled payment is missed.
  The frontend shows the collateral ratio at request time.
- **CIP-113 core.** Trusted infrastructure, as in the library. Gilt deploys its
  own core at commit `369e8c2` on devnet and preprod and lists its addresses
  in the README.
- **Library contracts.** The ContractsLibrary is pre-release and unaudited
  (v0.2.0); script hashes may change between versions.
- **Midnight attestor.** Trusted for eligibility only (it can gate who creates a
  request; it can never touch funds or outcomes). An auction can be created
  without it. A leaked attestor key can attest anyone (the gate degrades to
  "open"), and an issued token cannot be revoked; governance answers either by
  rotating `attestor` through a Settings update, which orphans every token of
  the old policy. The attestor in turn trusts the Midnight indexer it reads
  (run your own node and indexer over TLS) and the KYB operator, who fixes each
  member's Cardano credential in its Merkle leaf.
- **Coupon fungibility.** Coupons of equal amount and loan tag are fungible
  across steps (library behaviour).
- **Smart-wallet payout.** `payout` must not be a smart-wallet script address;
  this is refused by the frontend and the off-chain builders, not by an on-chain
  check.
- **Sweep delay.** After `loan_start + periods * interval_ms + sweep_delay_ms`
  unredeemed vault ADA of a defaulted loan whose certificates are all recovered
  (`live == 0`) goes to `payout`. Holders must redeem within that window. A
  released (fully repaid) loan's vault is never swept.
- **Fee and penalty bounds.** Settings must keep `fee_bps` and `penalty_bps`
  at most 10_000.
- **Keeper margin.** Fund, Refund and SettleUnrevealed are permissionless and
  pay at least `lot`, so the min-ADA margin above `lot` (up to 5 ADA) goes to
  whoever builds the transaction; keepers may keep it.
- **Tie-break incentive.** Earlier revealers win ties at the margin; bidders
  should reveal promptly.
- **No early repayment, variable rate, refinancing, partial-lot bids or
  non-ADA principal.** Out of scope.
- **Privacy ends at reveal.** Bids are private while bidding is open only.
