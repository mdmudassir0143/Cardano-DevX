// Tests for the forked bond's coupon policy (scheduled claim, graduation,
// burns) and the repay-tracking vault (Repay, Redeem, SweepLeftover).
//
// Every negative test is one change away from a passing positive fixture, so
// it fails only for the rule it names.

use aiken/interval
use cardano/address.{Address, Inline, Script}
use cardano/assets.{Assets, from_asset, from_lovelace, merge}
use cardano/transaction.{InlineDatum, Input, NoDatum, Output, Transaction}
use contracts_library/event_triggered/schedule.{step_name}
use contracts_library/event_triggered/types.{Payout} as lib_types
use gilt/fixtures.{
  addr, auction_hash, manifest, manifest_input, outref, vault_hash,
}
use gilt/math.{coupon, coupon_name, due, loan_id, vault_name}
use gilt/types.{
  AuctionDatum, CollateralDatum, CollateralPhase, Defaulted,
  GiltCertificateDatum, GiltVaultAction, GiltVaultDatum, Locked, PayoutTag,
  Redeem, Released, Repay, Settled, SweepLeftover, Terms,
} as gilt_types
use gilt_bond

const loan_start = 23_600_000

const lot = 100_000_000

const interval_ms = 2_628_000_000

const periods = 3

const accepted = 4

const rate_bps = 500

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

fn due_n() -> Int {
  due(periods, periods, accepted, c(), lot)
}

fn cip() -> ByteArray {
  manifest().cip_policy
}

fn cnt() -> ByteArray {
  manifest().coupon_policy
}

fn sweep_delay() -> Int {
  fixtures.params().sweep_delay_ms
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
    grace_ms: 86_400_000,
    funding_window_ms: 3_600_000,
    commit_deadline: 10_000_000,
    reveal_deadline: 20_000_000,
    collateral: (#"f0", "c", 10),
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

fn coll_ref(phase: CollateralPhase) -> Input {
  fixtures.collateral_input(CollateralDatum { loan_id: id(), phase })
}

fn cert_datum() -> GiltCertificateDatum {
  GiltCertificateDatum {
    start: loan_start,
    commit: None,
    cnt_policy: cnt(),
    loan_id: id(),
  }
}

fn plb_addr() -> Address {
  Address {
    payment_credential: Script(manifest().plb),
    stake_credential: Some(Inline(fixtures.owner(7))),
  }
}

fn cert_out(k: Int) -> Output {
  Output {
    address: plb_addr(),
    value: from_asset(cip(), step_name(k), 1) |> merge(from_lovelace(2_000_000)),
    datum: InlineDatum(cert_datum()),
    reference_script: None,
  }
}

fn cert_in(k: Int) -> Input {
  Input { output_reference: outref(120), output: cert_out(k) }
}

fn coupon_of(name: ByteArray, q: Int) -> Assets {
  from_asset(cnt(), name, q)
}

fn mint_coupon(tx: Transaction) -> Bool {
  gilt_bond.coupon_policy.mint(fixtures.manifest_policy, Void, cnt(), tx)
}

// ------------------------------------------------------------ claim (Advance)

/// Advance `k_in -> k_in + 1` minting one coupon `name`, with the validity
/// lower bound `lower`, the vault showing `paid` and Collateral in `phase`.
fn claim_tx(
  k_in: Int,
  name: ByteArray,
  lower: Int,
  phase: CollateralPhase,
) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [
      manifest_input(),
      loan_ref(),
      vault_ref(0),
      coll_ref(phase),
    ],
    inputs: [cert_in(k_in)],
    outputs: [cert_out(k_in + 1)],
    mint: from_asset(cip(), step_name(k_in), -1)
      |> merge(from_asset(cip(), step_name(k_in + 1), 1))
      |> merge(coupon_of(name, 1)),
    validity_range: interval.after(lower),
  }
}

fn due_at(k: Int) -> Int {
  loan_start + k * interval_ms
}

test claim_step1_ok() {
  mint_coupon(
    claim_tx(0, coupon_name(id(), c()), due_at(1), Locked { funded: 4 }),
  )
}

test claim_final_step_pays_coupon_only() {
  mint_coupon(
    claim_tx(2, coupon_name(id(), c()), due_at(3), Locked { funded: 4 }),
  )
}

test claim_fails_final_step_with_lot() fail {
  mint_coupon(
    claim_tx(2, coupon_name(id(), c() + lot), due_at(3), Locked { funded: 4 }),
  )
}

test claim_fails_early() fail {
  mint_coupon(
    claim_tx(0, coupon_name(id(), c()), due_at(1) - 1, Locked { funded: 4 }),
  )
}

test claim_fails_wrong_amount() fail {
  mint_coupon(
    claim_tx(0, coupon_name(id(), c() + 1), due_at(1), Locked { funded: 4 }),
  )
}

test claim_fails_other_loan_tag() fail {
  mint_coupon(
    claim_tx(0, coupon_name(other_id(), c()), due_at(1), Locked { funded: 4 }),
  )
}

test claim_fails_beyond_periods() fail {
  mint_coupon(
    claim_tx(3, coupon_name(id(), c()), due_at(4), Locked { funded: 4 }),
  )
}

test claim_due_before_default_succeeds() {
  mint_coupon(
    claim_tx(
      0,
      coupon_name(id(), c()),
      due_at(2),
      Defaulted { live: 4, defaulted_at: due_at(1) },
    ),
  )
}

test claim_due_after_default_fails() fail {
  mint_coupon(
    claim_tx(
      1,
      coupon_name(id(), c()),
      due_at(2),
      Defaulted { live: 4, defaulted_at: due_at(2) - 1 },
    ),
  )
}

test claim_fails_two_coupon_units() fail {
  let tx = claim_tx(0, coupon_name(id(), c()), due_at(1), Locked { funded: 4 })
  mint_coupon(
    Transaction {
      ..tx,
      mint: tx.mint |> merge(coupon_of(coupon_name(id(), c()), 1)),
    },
  )
}

test claim_fails_without_cert_input() fail {
  let tx = claim_tx(0, coupon_name(id(), c()), due_at(1), Locked { funded: 4 })
  mint_coupon(Transaction { ..tx, inputs: [] })
}

test claim_fails_cert_not_at_plb() fail {
  let tx = claim_tx(0, coupon_name(id(), c()), due_at(1), Locked { funded: 4 })
  let ci = cert_in(0)
  mint_coupon(
    Transaction {
      ..tx,
      inputs: [Input { ..ci, output: Output { ..ci.output, address: addr(7) } }],
    },
  )
}

test claim_fails_cert_not_advanced() fail {
  let tx = claim_tx(0, coupon_name(id(), c()), due_at(1), Locked { funded: 4 })
  mint_coupon(Transaction { ..tx, mint: coupon_of(coupon_name(id(), c()), 1) })
}

// ---------------------------------------------------------------- graduation

/// Retire the step-`periods` certificate, minting one coupon `name`.
fn graduate_tx(
  name: ByteArray,
  paid: Int,
  phase: CollateralPhase,
) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [
      manifest_input(),
      loan_ref(),
      vault_ref(paid),
      coll_ref(phase),
    ],
    inputs: [cert_in(periods)],
    outputs: [],
    mint: from_asset(cip(), step_name(periods), -1)
      |> merge(coupon_of(name, 1)),
    validity_range: interval.after(due_at(periods)),
  }
}

test graduate_ok_when_repaid() {
  mint_coupon(
    graduate_tx(coupon_name(id(), lot), due_n(), Locked { funded: 4 }),
  )
}

test graduate_uses_funded_not_accepted() {
  // Two of four winners funded: graduation needs due(N) on two lots only.
  mint_coupon(
    graduate_tx(
      coupon_name(id(), lot),
      due(periods, periods, 2, c(), lot),
      Locked { funded: 2 },
    ),
  )
}

test graduate_fails_underpaid_by_1_funded() fail {
  mint_coupon(
    graduate_tx(
      coupon_name(id(), lot),
      due(periods, periods, 2, c(), lot) - 1,
      Locked { funded: 2 },
    ),
  )
}

test graduate_ok_after_release() {
  mint_coupon(graduate_tx(coupon_name(id(), lot), due_n(), Released))
}

test graduate_fails_when_underpaid() fail {
  mint_coupon(
    graduate_tx(coupon_name(id(), lot), due_n() - 1, Locked { funded: 4 }),
  )
}

test graduate_fails_when_defaulted() fail {
  mint_coupon(
    graduate_tx(
      coupon_name(id(), lot),
      due_n(),
      Defaulted { live: 4, defaulted_at: due_at(3) },
    ),
  )
}

test graduate_fails_coupon_amount() fail {
  mint_coupon(
    graduate_tx(coupon_name(id(), c()), due_n(), Locked { funded: 4 }),
  )
}

test graduate_fails_before_final_step() fail {
  let tx = graduate_tx(coupon_name(id(), lot), due_n(), Locked { funded: 4 })
  mint_coupon(
    Transaction {
      ..tx,
      inputs: [cert_in(periods - 1)],
      mint: from_asset(cip(), step_name(periods - 1), -1)
        |> merge(coupon_of(coupon_name(id(), lot), 1)),
    },
  )
}

// --------------------------------------------------------------------- burns

test burn_only_ok() {
  mint_coupon(
    Transaction {
      ..transaction.placeholder,
      mint: coupon_of(coupon_name(id(), c()), -3),
    },
  )
}

test burn_only_needs_no_reference_inputs() {
  mint_coupon(
    Transaction {
      ..transaction.placeholder,
      mint: coupon_of(coupon_name(other_id(), lot), -1),
    },
  )
}

// --------------------------------------------------------------------- vault

const vault_ref_index = 103

fn vault_addr() -> Address {
  Address { payment_credential: Script(vault_hash), stake_credential: None }
}

fn vault_nft() -> Assets {
  from_asset(auction_hash, vault_name(id()), 1)
}

fn vault_out(paid: Int, lovelace: Int) -> Output {
  Output {
    address: vault_addr(),
    value: from_lovelace(lovelace) |> merge(vault_nft()),
    datum: InlineDatum(GiltVaultDatum { loan_id: id(), paid }),
    reference_script: None,
  }
}

fn vault_in(paid: Int, lovelace: Int) -> Input {
  Input {
    output_reference: outref(vault_ref_index),
    output: vault_out(paid, lovelace),
  }
}

fn spend_vault(paid: Int, action: GiltVaultAction, tx: Transaction) -> Bool {
  gilt_bond.vault.spend(
    fixtures.manifest_policy,
    Some(GiltVaultDatum { loan_id: id(), paid }),
    action,
    outref(vault_ref_index),
    tx,
  )
}

fn tagged(to: Address, lovelace: Int) -> Output {
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: InlineDatum(PayoutTag { source: outref(vault_ref_index) }),
    reference_script: None,
  }
}

// --------------------------------------------------------------------- Repay

/// Vault `(paid, lovelace)` -> continuation `out`.
fn repay_tx(paid: Int, lovelace: Int, out: Output) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), loan_ref()],
    inputs: [vault_in(paid, lovelace)],
    outputs: [out],
  }
}

test repay_increments_paid() {
  spend_vault(
    0,
    Repay,
    repay_tx(0, 2_000_000, vault_out(10_000_000, 12_000_000)),
  )
}

test repay_ok_up_to_due_n() {
  spend_vault(
    due_n() - 5,
    Repay,
    repay_tx(due_n() - 5, 2_000_000, vault_out(due_n(), 2_000_005)),
  )
}

test repay_fails_paid_overstated() fail {
  spend_vault(
    0,
    Repay,
    repay_tx(0, 2_000_000, vault_out(10_000_001, 12_000_000)),
  )
}

test repay_fails_paid_understated() fail {
  spend_vault(
    0,
    Repay,
    repay_tx(0, 2_000_000, vault_out(9_999_999, 12_000_000)),
  )
}

test repay_fails_above_due_n() fail {
  spend_vault(
    due_n() - 5,
    Repay,
    repay_tx(due_n() - 5, 2_000_000, vault_out(due_n() + 1, 2_000_006)),
  )
}

test repay_fails_zero_gain() fail {
  spend_vault(0, Repay, repay_tx(0, 2_000_000, vault_out(0, 2_000_000)))
}

test repay_fails_extra_asset() fail {
  let o = vault_out(10_000_000, 12_000_000)
  spend_vault(
    0,
    Repay,
    repay_tx(
      0,
      2_000_000,
      Output { ..o, value: o.value |> merge(from_asset(#"f1", "x", 1)) },
    ),
  )
}

test repay_fails_reference_script() fail {
  let o = vault_out(10_000_000, 12_000_000)
  spend_vault(
    0,
    Repay,
    repay_tx(0, 2_000_000, Output { ..o, reference_script: Some(#"f2") }),
  )
}

test repay_fails_address_change() fail {
  let o = vault_out(10_000_000, 12_000_000)
  spend_vault(
    0,
    Repay,
    repay_tx(
      0,
      2_000_000,
      Output {
        ..o,
        address: Address {
          payment_credential: Script(vault_hash),
          stake_credential: Some(Inline(fixtures.owner(9))),
        },
      },
    ),
  )
}

test repay_fails_loan_id_change() fail {
  let o = vault_out(10_000_000, 12_000_000)
  spend_vault(
    0,
    Repay,
    repay_tx(
      0,
      2_000_000,
      Output {
        ..o,
        datum: InlineDatum(
          GiltVaultDatum { loan_id: other_id(), paid: 10_000_000 },
        ),
      },
    ),
  )
}

// -------------------------------------------------------------------- Redeem

const vault_balance = 50_000_000

/// Burn `burn`, vault loses `loss`, pay `payouts`, with extra `outs`.
fn redeem_tx(burn: Assets, loss: Int, outs: List<Output>) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input()],
    inputs: [vault_in(due_n(), vault_balance)],
    outputs: [vault_out(due_n(), vault_balance - loss), ..outs],
    mint: burn,
  }
}

fn redeem(payouts: List<Payout>, tx: Transaction) -> Bool {
  spend_vault(due_n(), Redeem { payouts }, tx)
}

fn holder() -> Address {
  addr(7)
}

test redeem_exact() {
  redeem(
    [Payout { address: holder(), amount: 2 * c() }],
    redeem_tx(
      coupon_of(coupon_name(id(), c()), -2),
      2 * c(),
      [tagged(holder(), 2 * c())],
    ),
  )
}

test redeem_exact_mixed_names() {
  redeem(
    [
      Payout { address: holder(), amount: c() },
      Payout { address: addr(8), amount: lot },
    ],
    redeem_tx(
      coupon_of(coupon_name(id(), c()), -1)
        |> merge(coupon_of(coupon_name(id(), lot), -1)),
      c() + lot,
      [tagged(holder(), c()), tagged(addr(8), lot)],
    ),
  )
}

test redeem_fails_overpay_by_1() fail {
  redeem(
    [Payout { address: holder(), amount: 2 * c() }],
    redeem_tx(
      coupon_of(coupon_name(id(), c()), -2),
      2 * c() + 1,
      [tagged(holder(), 2 * c() + 1)],
    ),
  )
}

test redeem_fails_underpay_payouts() fail {
  redeem(
    [Payout { address: holder(), amount: 2 * c() - 1 }],
    redeem_tx(
      coupon_of(coupon_name(id(), c()), -2),
      2 * c(),
      [tagged(holder(), 2 * c())],
    ),
  )
}

test redeem_fails_foreign_tag_only() fail {
  redeem([], redeem_tx(coupon_of(coupon_name(other_id(), c()), -2), 0, []))
}

test redeem_foreign_tag_contributes_nothing() {
  redeem(
    [Payout { address: holder(), amount: c() }],
    redeem_tx(
      coupon_of(coupon_name(id(), c()), -1)
        |> merge(coupon_of(coupon_name(other_id(), c()), -1)),
      c(),
      [tagged(holder(), c())],
    ),
  )
}

test redeem_fails_counting_foreign_tag() fail {
  redeem(
    [Payout { address: holder(), amount: 2 * c() }],
    redeem_tx(
      coupon_of(coupon_name(id(), c()), -1)
        |> merge(coupon_of(coupon_name(other_id(), c()), -1)),
      2 * c(),
      [tagged(holder(), 2 * c())],
    ),
  )
}

test redeem_fails_untagged_payout() fail {
  redeem(
    [Payout { address: holder(), amount: 2 * c() }],
    redeem_tx(
      coupon_of(coupon_name(id(), c()), -2),
      2 * c(),
      [Output { ..tagged(holder(), 2 * c()), datum: NoDatum }],
    ),
  )
}

test redeem_fails_payout_tagged_for_other_input() fail {
  redeem(
    [Payout { address: holder(), amount: 2 * c() }],
    redeem_tx(
      coupon_of(coupon_name(id(), c()), -2),
      2 * c(),
      [
        Output {
          ..tagged(holder(), 2 * c()),
          datum: InlineDatum(PayoutTag { source: outref(104) }),
        },
      ],
    ),
  )
}

test redeem_fails_paid_changed() fail {
  let tx = redeem_tx(
    coupon_of(coupon_name(id(), c()), -2),
    2 * c(),
    [tagged(holder(), 2 * c())],
  )
  redeem(
    [Payout { address: holder(), amount: 2 * c() }],
    Transaction {
      ..tx,
      outputs: [
        vault_out(due_n() - 2 * c(), vault_balance - 2 * c()),
        tagged(holder(), 2 * c()),
      ],
    },
  )
}

// ------------------------------------------------------------- SweepLeftover

fn sweep_threshold() -> Int {
  loan_start + periods * interval_ms + sweep_delay()
}

fn sweep_tx(
  phase: CollateralPhase,
  lower: Int,
  outs: List<Output>,
) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), loan_ref(), coll_ref(phase)],
    inputs: [vault_in(1_000, vault_balance)],
    outputs: outs,
    mint: from_asset(auction_hash, vault_name(id()), -1),
    validity_range: interval.after(lower),
  }
}

fn sweep(tx: Transaction) -> Bool {
  spend_vault(1_000, SweepLeftover, tx)
}

fn recovered() -> CollateralPhase {
  Defaulted { live: 0, defaulted_at: due_at(2) }
}

test sweep_ok_after_delay_when_all_recovered() {
  sweep(
    sweep_tx(
      recovered(),
      sweep_threshold() + 1,
      [tagged(addr(1), vault_balance)],
    ),
  )
}

test sweep_fails_live_nonzero() fail {
  sweep(
    sweep_tx(
      Defaulted { live: 1, defaulted_at: due_at(2) },
      sweep_threshold() + 1,
      [tagged(addr(1), vault_balance)],
    ),
  )
}

test sweep_fails_when_released() fail {
  sweep(
    sweep_tx(Released, sweep_threshold() + 1, [tagged(addr(1), vault_balance)]),
  )
}

test sweep_fails_at_threshold() fail {
  sweep(
    sweep_tx(recovered(), sweep_threshold(), [tagged(addr(1), vault_balance)]),
  )
}

test sweep_fails_short_payout() fail {
  sweep(
    sweep_tx(
      recovered(),
      sweep_threshold() + 1,
      [tagged(addr(1), vault_balance - 1)],
    ),
  )
}

test sweep_fails_wrong_destination() fail {
  sweep(
    sweep_tx(
      recovered(),
      sweep_threshold() + 1,
      [tagged(addr(2), vault_balance)],
    ),
  )
}

test sweep_fails_without_burn() fail {
  let tx = sweep_tx(
    recovered(),
    sweep_threshold() + 1,
    [tagged(addr(1), vault_balance)],
  )
  sweep(Transaction { ..tx, mint: assets.zero })
}

// --------------------------------------------------------- vault identity

test vault_fails_without_nft() fail {
  let tx = repay_tx(0, 2_000_000, vault_out(10_000_000, 12_000_000))
  spend_vault(
    0,
    Repay,
    Transaction {
      ..tx,
      inputs: [
        Input {
          output_reference: outref(vault_ref_index),
          output: Output {
            ..vault_out(0, 2_000_000),
            value: from_lovelace(2_000_000),
          },
        },
      ],
    },
  )
}
