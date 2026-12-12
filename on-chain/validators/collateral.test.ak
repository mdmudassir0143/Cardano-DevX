// Tests for the Collateral validator: CountFunding, Release, TriggerDefault and
// Recover (spec/gilt.md §4.7, §4.14, §4.15, §4.16).
//
// Every negative test is one change away from a passing positive fixture, so
// it fails only for the rule it names.

use aiken/collection/list
use aiken/interval.{Finite, Interval, IntervalBound, NegativeInfinity}
use cardano/address.{Address, Inline, Script}
use cardano/assets.{Assets, add, from_asset, from_lovelace, merge}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, ScriptPurpose, Spend, Transaction,
}
use collateral
use contracts_library/event_triggered/schedule.{step_name}
use gilt/fixtures.{
  addr, auction_hash, bid_hash, collateral_hash, key, manifest, manifest_input,
  manifest_policy, outref,
}
use gilt/math.{collateral_name, coupon, due, loan_id}
use gilt/types.{
  AuctionDatum, BidAction, BidDatum, CollateralAction, CollateralDatum,
  CollateralPhase, CountFunding, Defaulted, Fund, GiltCertificateDatum,
  GiltVaultDatum, Locked, PayoutTag, Recover, Refund, Release, Released,
  Revealed, Settled, Terms, TriggerDefault,
}

const loan_start = 23_600_000

const lot = 100_000_000

const interval_ms = 2_628_000_000

const grace_ms = 86_400_000

const periods = 3

const accepted = 4

const rate_bps = 500

const coll_policy = #"f0"

const coll_name = "c"

const coll_qty = 10

const coll_ada = 2_000_000

/// Outref of the Collateral input in every fixture.
const own_n = 104

// ---------------------------------------------------------------- fixtures

fn id() -> ByteArray {
  loan_id(outref(1))
}

fn other_id() -> ByteArray {
  loan_id(outref(2))
}

fn c() -> Int {
  coupon(lot, rate_bps, interval_ms)
}

fn due_with(k: Int, funded: Int) -> Int {
  due(k, periods, funded, c(), lot)
}

fn cip() -> ByteArray {
  manifest().cip_policy
}

fn terms() -> Terms {
  let p = fixtures.params()
  Terms {
    borrower: fixtures.owner(1),
    payout: addr(1),
    lot,
    target_lots: 4,
    min_fill_lots: 2,
    max_rate_bps: 2000,
    tick_bps: p.tick_bps,
    interval_ms,
    periods,
    grace_ms,
    funding_window_ms: 3_600_000,
    commit_deadline: 10_000_000,
    reveal_deadline: 20_000_000,
    collateral: (coll_policy, coll_name, coll_qty),
    attestation: None,
    fee_bps: p.fee_bps,
    fee_address: p.fee_address,
    penalty_bps: p.penalty_bps,
    sweep_delay_ms: p.sweep_delay_ms,
  }
}

fn loan_ref() -> Input {
  fixtures.loan_input(
    AuctionDatum {
      loan_id: id(),
      terms: terms(),
      phase: Settled {
        rate_bps,
        accepted,
        take_at_rate: 2,
        coupon: c(),
        loan_start,
      },
    },
  )
}

fn vault_ref(paid: Int) -> Input {
  fixtures.vault_input(GiltVaultDatum { loan_id: id(), paid })
}

fn coll_addr() -> Address {
  Address {
    payment_credential: Script(collateral_hash),
    stake_credential: None,
  }
}

fn nft() -> Assets {
  from_asset(auction_hash, collateral_name(id()), 1)
}

/// The escrow value: min-ADA, the NFT and `q` units of the collateral asset.
fn coll_value(q: Int) -> Assets {
  from_lovelace(coll_ada) |> merge(nft()) |> add(coll_policy, coll_name, q)
}

fn coll_in(phase: CollateralPhase, q: Int) -> Input {
  Input {
    output_reference: outref(own_n),
    output: Output {
      address: coll_addr(),
      value: coll_value(q),
      datum: InlineDatum(CollateralDatum { loan_id: id(), phase }),
      reference_script: None,
    },
  }
}

fn coll_out(phase: CollateralPhase, q: Int) -> Output {
  Output {
    address: coll_addr(),
    value: coll_value(q),
    datum: InlineDatum(CollateralDatum { loan_id: id(), phase }),
    reference_script: None,
  }
}

/// An output to `to` holding `q` collateral units, tagged with the Collateral
/// input's outref.
fn tagged(to: Address, q: Int) -> Output {
  Output {
    address: to,
    value: from_lovelace(2_000_000) |> add(coll_policy, coll_name, q),
    datum: InlineDatum(PayoutTag { source: outref(own_n) }),
    reference_script: None,
  }
}

fn run(
  phase: CollateralPhase,
  _q: Int,
  a: CollateralAction,
  tx: Transaction,
) -> Bool {
  collateral.collateral.spend(
    manifest_policy,
    Some(CollateralDatum { loan_id: id(), phase }),
    a,
    outref(own_n),
    tx,
  )
}

// ------------------------------------------------------------ CountFunding

fn bid_in(ref: Int, loan: ByteArray) -> Input {
  Input {
    output_reference: outref(ref),
    output: Output {
      address: Address {
        payment_credential: Script(bid_hash),
        stake_credential: None,
      },
      value: from_lovelace(lot + 2_000_000)
        |> merge(from_asset(bid_hash, loan, 1)),
      datum: InlineDatum(
        BidDatum {
          loan_id: loan,
          owner: fixtures.owner(ref),
          refund: addr(ref),
          state: Revealed { rate_bps: 300, seq: 0 },
        },
      ),
      reference_script: None,
    },
  }
}

fn bid_act(ref: Int, a: BidAction) -> Pair<ScriptPurpose, Data> {
  let r: Data = a
  Pair(Spend(outref(ref)), r)
}

fn coll_act(a: CollateralAction) -> Pair<ScriptPurpose, Data> {
  let r: Data = a
  Pair(Spend(outref(own_n)), r)
}

/// Spend the Collateral (`Locked { funded }`) with `CountFunding` alongside the
/// bids `refs` of this loan, each spent with `Fund`; the continuation is
/// `Locked { next }` with an unchanged value.
fn count_tx(funded: Int, refs: List<Int>, next: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input()],
    inputs: [
      coll_in(Locked { funded }, coll_qty),
      ..list_map(refs, fn(r) { bid_in(r, id()) })
    ],
    outputs: [coll_out(Locked { funded: next }, coll_qty)],
    redeemers: [
      coll_act(CountFunding),
      ..list_map(refs, fn(r) { bid_act(r, Fund) })
    ],
  }
}

fn list_map(xs: List<Int>, f: fn(Int) -> a) -> List<a> {
  when xs is {
    [] -> []
    [x, ..rest] -> [f(x), ..list_map(rest, f)]
  }
}

fn count(funded: Int, tx: Transaction) -> Bool {
  run(Locked { funded }, coll_qty, CountFunding, tx)
}

test count_funding_increments() {
  count(0, count_tx(0, [10], 1))
}

test count_funding_counts_every_fund_bid() {
  count(1, count_tx(1, [10, 11], 3))
}

test count_funding_fails_without_bid_fund() fail {
  let tx = count_tx(0, [10], 1)
  count(
    0,
    Transaction {
      ..tx,
      redeemers: [coll_act(CountFunding), bid_act(10, Refund)],
    },
  )
}

test count_funding_fails_without_bid() fail {
  // No Fund bid at all; the continuation claims `+0`, so only `n ≥ 1` fails.
  count(0, count_tx(0, [], 0))
}

test count_funding_fails_other_loan_bid() fail {
  let tx = count_tx(0, [10], 1)
  count(
    0,
    Transaction {
      ..tx,
      inputs: [coll_in(Locked { funded: 0 }, coll_qty), bid_in(10, other_id())],
    },
  )
}

test count_funding_fails_undercount() fail {
  count(1, count_tx(1, [10, 11], 2))
}

test count_funding_fails_overcount() fail {
  count(0, count_tx(0, [10], 2))
}

test count_funding_fails_value_changed() fail {
  let tx = count_tx(0, [10], 1)
  count(
    0,
    Transaction {
      ..tx,
      outputs: [
        Output {
          ..coll_out(Locked { funded: 1 }, coll_qty),
          value: coll_value(coll_qty - 1),
        },
      ],
    },
  )
}

test count_funding_fails_when_defaulted() fail {
  let ph = Defaulted { live: 0, defaulted_at: loan_start }
  let tx = count_tx(0, [10], 1)
  run(
    ph,
    coll_qty,
    CountFunding,
    Transaction { ..tx, inputs: [coll_in(ph, coll_qty), bid_in(10, id())] },
  )
}

test count_funding_fails_when_released() fail {
  let tx = count_tx(0, [10], 1)
  run(
    Released,
    0,
    CountFunding,
    Transaction {
      ..tx,
      inputs: [coll_in(Released, 0), bid_in(10, id())],
      outputs: [coll_out(Released, 0)],
    },
  )
}

test count_funding_fails_reference_script() fail {
  let tx = count_tx(0, [10], 1)
  count(
    0,
    Transaction {
      ..tx,
      outputs: [
        Output {
          ..coll_out(Locked { funded: 1 }, coll_qty),
          reference_script: Some(#"00"),
        },
      ],
    },
  )
}

test count_funding_fails_address_changed() fail {
  let tx = count_tx(0, [10], 1)
  count(
    0,
    Transaction {
      ..tx,
      outputs: [
        Output {
          ..coll_out(Locked { funded: 1 }, coll_qty),
          address: Address {
            payment_credential: Script(collateral_hash),
            stake_credential: Some(Inline(fixtures.owner(9))),
          },
        },
      ],
    },
  )
}

// ----------------------------------------------------------------- Release

/// Borrower-signed Release of `Locked { funded }` with the vault at `paid`:
/// the collateral goes to `payout`, tagged; the continuation is `Released`
/// with the NFT and min-ADA.
fn release_tx(funded: Int, paid: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), loan_ref(), vault_ref(paid)],
    inputs: [coll_in(Locked { funded }, coll_qty)],
    outputs: [tagged(addr(1), coll_qty), coll_out(Released, 0)],
    extra_signatories: [key(1)],
  }
}

fn release(funded: Int, tx: Transaction) -> Bool {
  run(Locked { funded }, coll_qty, Release, tx)
}

test release_ok_after_full_repay() {
  release(accepted, release_tx(accepted, due_with(periods, accepted)))
}

test release_fails_underpaid_by_1() fail {
  release(accepted, release_tx(accepted, due_with(periods, accepted) - 1))
}

test release_uses_funded_not_accepted() {
  // Two of four winners funded: the borrower owes due(N) on two lots only.
  release(2, release_tx(2, due_with(periods, 2)))
}

test release_fails_underpaid_by_1_funded() fail {
  release(2, release_tx(2, due_with(periods, 2) - 1))
}

test release_fails_unauthorized() fail {
  release(
    accepted,
    Transaction {
      ..release_tx(accepted, due_with(periods, accepted)),
      extra_signatories: [key(2)],
    },
  )
}

test release_fails_untagged_payout() fail {
  let tx = release_tx(accepted, due_with(periods, accepted))
  release(
    accepted,
    Transaction {
      ..tx,
      outputs: [
        Output { ..tagged(addr(1), coll_qty), datum: NoDatum },
        coll_out(Released, 0),
      ],
    },
  )
}

test release_fails_payout_short_by_1() fail {
  let tx = release_tx(accepted, due_with(periods, accepted))
  release(
    accepted,
    Transaction {
      ..tx,
      outputs: [tagged(addr(1), coll_qty - 1), coll_out(Released, 0)],
    },
  )
}

test release_fails_wrong_payout_address() fail {
  let tx = release_tx(accepted, due_with(periods, accepted))
  release(
    accepted,
    Transaction {
      ..tx,
      outputs: [tagged(addr(2), coll_qty), coll_out(Released, 0)],
    },
  )
}

test release_fails_continuation_not_released() fail {
  let tx = release_tx(accepted, due_with(periods, accepted))
  release(
    accepted,
    Transaction {
      ..tx,
      outputs: [
        tagged(addr(1), coll_qty),
        coll_out(Locked { funded: accepted }, 0),
      ],
    },
  )
}

test release_fails_continuation_extra_ada() fail {
  let tx = release_tx(accepted, due_with(periods, accepted))
  release(
    accepted,
    Transaction {
      ..tx,
      outputs: [
        tagged(addr(1), coll_qty),
        Output {
          ..coll_out(Released, 0),
          value: coll_value(0) |> add("", "", 1),
        },
      ],
    },
  )
}

test release_fails_when_defaulted() fail {
  let ph = Defaulted { live: accepted, defaulted_at: loan_start }
  let tx = release_tx(accepted, due_with(periods, accepted))
  run(
    ph,
    coll_qty,
    Release,
    Transaction { ..tx, inputs: [coll_in(ph, coll_qty)] },
  )
}

// ---------------------------------------------------------- TriggerDefault

fn deadline(k: Int) -> Int {
  loan_start + k * interval_ms + grace_ms
}

/// TriggerDefault of `Locked { funded }` with the vault at `paid` and the
/// validity lower bound `lower`; the continuation is
/// `Defaulted { live: funded, defaulted_at: lower }` with an unchanged value.
fn default_tx(funded: Int, paid: Int, lower: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), loan_ref(), vault_ref(paid)],
    inputs: [coll_in(Locked { funded }, coll_qty)],
    outputs: [
      coll_out(Defaulted { live: funded, defaulted_at: lower }, coll_qty),
    ],
    validity_range: interval.after(lower),
  }
}

fn trigger(funded: Int, tx: Transaction) -> Bool {
  run(Locked { funded }, coll_qty, TriggerDefault, tx)
}

test default_ok_after_grace_underpaid() {
  trigger(accepted, default_tx(accepted, 0, deadline(1)))
}

test default_fails_within_grace() fail {
  trigger(accepted, default_tx(accepted, 0, deadline(1) - 1))
}

test default_fails_when_paid_up() fail {
  trigger(accepted, default_tx(accepted, due_with(1, accepted), deadline(1)))
}

test default_ok_later_step_underpaid() {
  // Step 1 is paid; step 2 is past grace and short by one.
  trigger(
    accepted,
    default_tx(accepted, due_with(2, accepted) - 1, deadline(2)),
  )
}

test default_ok_final_step_principal_unpaid() {
  trigger(
    accepted,
    default_tx(accepted, due_with(periods, accepted) - 1, deadline(periods)),
  )
}

test default_fails_fully_repaid_long_after_maturity() fail {
  trigger(
    accepted,
    default_tx(accepted, due_with(periods, accepted), deadline(periods + 5)),
  )
}

test default_uses_funded_not_accepted() fail {
  // Two of four winners funded and the vault covers due(1) on two lots: no
  // default, although it would be short against `accepted`.
  trigger(2, default_tx(2, due_with(1, 2), deadline(1)))
}

test default_ok_funded_underpaid_by_1() {
  trigger(2, default_tx(2, due_with(1, 2) - 1, deadline(1)))
}

test default_fails_unbounded_lower() fail {
  let tx = default_tx(accepted, 0, deadline(1))
  trigger(
    accepted,
    Transaction {
      ..tx,
      validity_range: Interval {
        lower_bound: IntervalBound {
          bound_type: NegativeInfinity,
          is_inclusive: True,
        },
        upper_bound: IntervalBound {
          bound_type: Finite(deadline(2)),
          is_inclusive: True,
        },
      },
    },
  )
}

test default_fails_wrong_defaulted_at() fail {
  let tx = default_tx(accepted, 0, deadline(1))
  trigger(
    accepted,
    Transaction {
      ..tx,
      outputs: [
        coll_out(
          Defaulted { live: accepted, defaulted_at: deadline(1) - 1 },
          coll_qty,
        ),
      ],
    },
  )
}

test default_fails_wrong_live() fail {
  let tx = default_tx(accepted, 0, deadline(1))
  trigger(
    accepted,
    Transaction {
      ..tx,
      outputs: [
        coll_out(
          Defaulted { live: accepted + 1, defaulted_at: deadline(1) },
          coll_qty,
        ),
      ],
    },
  )
}

test default_fails_collateral_taken() fail {
  let tx = default_tx(accepted, 0, deadline(1))
  trigger(
    accepted,
    Transaction {
      ..tx,
      outputs: [
        coll_out(
          Defaulted { live: accepted, defaulted_at: deadline(1) },
          coll_qty - 1,
        ),
      ],
    },
  )
}

test default_fails_when_released() fail {
  let tx = default_tx(accepted, 0, deadline(1))
  run(
    Released,
    0,
    TriggerDefault,
    Transaction { ..tx, inputs: [coll_in(Released, 0)] },
  )
}

// ----------------------------------------------------------------- Recover

fn cert_datum(loan: ByteArray) -> GiltCertificateDatum {
  GiltCertificateDatum {
    start: loan_start,
    commit: None,
    cnt_policy: manifest().coupon_policy,
    loan_id: loan,
  }
}

fn cert_in(ref: Int, holder: Int, k: Int, loan: ByteArray) -> Input {
  Input {
    output_reference: outref(ref),
    output: Output {
      address: Address {
        payment_credential: Script(manifest().plb),
        stake_credential: Some(Inline(fixtures.owner(holder))),
      },
      value: from_asset(cip(), step_name(k), 1)
        |> merge(from_lovelace(2_000_000)),
      datum: InlineDatum(cert_datum(loan)),
      reference_script: None,
    },
  }
}

/// Holder `holder` burns its step-1 certificate and recovers `take` units from
/// `Defaulted { live }` holding `q`, leaving `q - take` under `live - 1`.
fn recover_tx(live: Int, q: Int, holder: Int, take: Int) -> Transaction {
  let ph = Defaulted { live, defaulted_at: deadline(1) }
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), loan_ref()],
    inputs: [coll_in(ph, q), cert_in(120, holder, 1, id())],
    outputs: [
      tagged(addr(holder), take),
      coll_out(
        Defaulted { live: live - 1, defaulted_at: deadline(1) },
        q - take,
      ),
    ],
    mint: from_asset(cip(), step_name(1), -1),
    extra_signatories: [key(holder)],
  }
}

fn recover(live: Int, q: Int, tx: Transaction) -> Bool {
  run(Defaulted { live, defaulted_at: deadline(1) }, q, Recover, tx)
}

test recover_pro_rata_3_holders_10_tokens() {
  // Shares 3, 3, 4: floor(10/3), floor(7/2), then the remainder.
  and {
    recover(3, 10, recover_tx(3, 10, 7, 3)),
    recover(2, 7, recover_tx(2, 7, 8, 3)),
    recover(1, 4, recover_tx(1, 4, 9, 4)),
  }
}

test recover_last_holder_leaves_nft_and_min_ada() {
  let tx = recover_tx(1, 4, 9, 4)
  expect [_, last] = tx.outputs
  and {
    recover(1, 4, tx),
    last.value == ( from_lovelace(coll_ada) |> merge(nft()) ),
  }
}

test recover_fails_without_cert_burn() fail {
  recover(3, 10, Transaction { ..recover_tx(3, 10, 7, 3), mint: assets.zero })
}

test recover_fails_wrong_step_burn() fail {
  recover(
    3,
    10,
    Transaction {
      ..recover_tx(3, 10, 7, 3),
      mint: from_asset(cip(), step_name(2), -1),
    },
  )
}

test recover_fails_with_advance_mint() fail {
  // The holder advances step 1 -> 2 instead of burning: the -1 of step 1 is
  // present but a live step-2 certificate continues, which could recover
  // again.
  let tx = recover_tx(3, 10, 7, 3)
  let cert_cont = Output {
    address: Address {
      payment_credential: Script(manifest().plb),
      stake_credential: Some(Inline(fixtures.owner(7))),
    },
    value: from_asset(cip(), step_name(2), 1) |> merge(from_lovelace(2_000_000)),
    datum: InlineDatum(cert_datum(id())),
    reference_script: None,
  }
  recover(
    3,
    10,
    Transaction {
      ..tx,
      outputs: list.concat(tx.outputs, [cert_cont]),
      mint: from_asset(cip(), step_name(1), -1)
        |> merge(from_asset(cip(), step_name(2), 1)),
    },
  )
}

test recover_fails_with_coupon_mint() fail {
  let tx = recover_tx(3, 10, 7, 3)
  recover(
    3,
    10,
    Transaction {
      ..tx,
      mint: tx.mint |> merge(from_asset(manifest().coupon_policy, "x", 1)),
    },
  )
}

test recover_ok_with_coupon_burn() {
  let tx = recover_tx(3, 10, 7, 3)
  recover(
    3,
    10,
    Transaction {
      ..tx,
      mint: tx.mint |> merge(from_asset(manifest().coupon_policy, "x", -1)),
    },
  )
}

test recover_fails_overtake() fail {
  recover(3, 10, recover_tx(3, 10, 7, 4))
}

test recover_fails_last_holder_short_changed() fail {
  // The final holder's share is the whole remainder: a payout of one less
  // fails (the continuation is correctly emptied).
  let tx = recover_tx(1, 4, 9, 4)
  expect [_, cont] = tx.outputs
  recover(1, 4, Transaction { ..tx, outputs: [tagged(addr(9), 3), cont] })
}

test recover_fails_payout_short_by_1() fail {
  let tx = recover_tx(3, 10, 7, 3)
  expect [_, cont] = tx.outputs
  recover(3, 10, Transaction { ..tx, outputs: [tagged(addr(7), 2), cont] })
}

test recover_fails_untagged_payout() fail {
  let tx = recover_tx(3, 10, 7, 3)
  expect [pay, cont] = tx.outputs
  recover(
    3,
    10,
    Transaction { ..tx, outputs: [Output { ..pay, datum: NoDatum }, cont] },
  )
}

test recover_fails_other_loan_cert() fail {
  let tx = recover_tx(3, 10, 7, 3)
  expect [coll, _] = tx.inputs
  recover(
    3,
    10,
    Transaction { ..tx, inputs: [coll, cert_in(120, 7, 1, other_id())] },
  )
}

test recover_fails_cert_not_at_plb() fail {
  let tx = recover_tx(3, 10, 7, 3)
  expect [coll, cert] = tx.inputs
  recover(
    3,
    10,
    Transaction {
      ..tx,
      inputs: [
        coll,
        Input { ..cert, output: Output { ..cert.output, address: addr(7) } },
      ],
    },
  )
}

test recover_fails_two_cert_inputs() fail {
  let tx = recover_tx(3, 10, 7, 3)
  recover(
    3,
    10,
    Transaction {
      ..tx,
      // A second certificate (step 2) of the same loan, also burned: one
      // Recover may consume exactly one certificate.
      inputs: list.concat(tx.inputs, [cert_in(121, 8, 2, id())]),
      mint: from_asset(cip(), step_name(1), -1)
        |> merge(from_asset(cip(), step_name(2), -1)),
    },
  )
}

test recover_fails_live_not_decremented() fail {
  let tx = recover_tx(3, 10, 7, 3)
  expect [pay, _] = tx.outputs
  recover(
    3,
    10,
    Transaction {
      ..tx,
      outputs: [
        pay,
        coll_out(Defaulted { live: 3, defaulted_at: deadline(1) }, 7),
      ],
    },
  )
}

test recover_fails_defaulted_at_changed() fail {
  let tx = recover_tx(3, 10, 7, 3)
  expect [pay, _] = tx.outputs
  recover(
    3,
    10,
    Transaction {
      ..tx,
      outputs: [
        pay,
        coll_out(Defaulted { live: 2, defaulted_at: deadline(1) + 1 }, 7),
      ],
    },
  )
}

test recover_fails_live_zero() fail {
  recover(0, 10, recover_tx(0, 10, 7, 10))
}

test recover_fails_when_locked() fail {
  let tx = recover_tx(3, 10, 7, 3)
  expect [_, cert] = tx.inputs
  run(
    Locked { funded: 3 },
    10,
    Recover,
    Transaction { ..tx, inputs: [coll_in(Locked { funded: 3 }, 10), cert] },
  )
}

test recover_fails_nft_missing_from_continuation() fail {
  let tx = recover_tx(3, 10, 7, 3)
  expect [pay, cont] = tx.outputs
  recover(
    3,
    10,
    Transaction {
      ..tx,
      outputs: [
        pay,
        Output {
          ..cont,
          value: from_lovelace(coll_ada) |> add(coll_policy, coll_name, 7),
        },
      ],
    },
  )
}

// ----------------------------------------------------------------- general

test spend_fails_without_collateral_nft() fail {
  // A look-alike UTxO at the collateral address without the NFT is not escrow
  // state. Release builds its continuation value from scratch, so only the
  // NFT guard stops this spend.
  let tx = release_tx(accepted, due_with(periods, accepted))
  let ci = coll_in(Locked { funded: accepted }, coll_qty)
  let bare = Input {
    ..ci,
    output: Output {
      ..ci.output,
      value: from_lovelace(coll_ada) |> add(coll_policy, coll_name, coll_qty),
    },
  }
  release(accepted, Transaction { ..tx, inputs: [bare] })
}
