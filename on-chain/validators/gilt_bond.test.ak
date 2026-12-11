// Tests for the forked event-triggered bond: issuance (Register, FundCert,
// Advance, Retire, RecoverCert), transfer and third-party logic.

use aiken/collection/list
use aiken/interval
use cardano/address.{Address, Credential, Inline, Script, VerificationKey}
use cardano/assets.{Assets, from_asset, from_lovelace, merge}
use cardano/certificate.{RegisterCredential, UnregisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, ScriptPurpose, Spend, Transaction,
}
use contracts_library/event_triggered/schedule.{step_name}
use contracts_library/event_triggered/types.{Move,
  RegistryNode, Trigger} as lib_types
use gilt/fixtures.{
  addr, bid_hash, key, manifest, manifest_input, manifest_policy, outref, params,
}
use gilt/math.{coupon, loan_id}
use gilt/types.{
  Advance, AuctionDatum, BidAction, BidDatum, CollateralAction, CollateralDatum,
  Defaulted, Fund, FundCert, GiltCertificateDatum, GiltMintingAction, Phase,
  Recover, RecoverCert, Refund, Register, Retire, Revealed, Revealing, Settled,
  Terms, TriggerDefault,
}
use gilt_bond

const loan_start = 23_600_000

const lot = 100_000_000

const interval_ms = 2_628_000_000

const coupon_name = "1040"

// ---------------------------------------------------------------- fixtures

fn issuer() -> Credential {
  VerificationKey(key(50))
}

fn id() -> ByteArray {
  loan_id(outref(1))
}

fn cip() -> ByteArray {
  manifest().cip_policy
}

fn cnt() -> ByteArray {
  manifest().coupon_policy
}

fn node_cs() -> ByteArray {
  manifest().registry_node_cs
}

fn terms() -> Terms {
  let p = params()
  Terms {
    borrower: fixtures.owner(1),
    payout: addr(1),
    lot,
    target_lots: 4,
    min_fill_lots: 2,
    max_rate_bps: 2000,
    tick_bps: p.tick_bps,
    interval_ms,
    periods: 3,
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
  loan_ref_in(
    Settled {
      rate_bps: 500,
      accepted: 4,
      take_at_rate: 2,
      coupon: coupon(lot, 500, interval_ms),
      loan_start,
    },
  )
}

fn loan_ref_in(phase: Phase) -> Input {
  fixtures.loan_input(AuctionDatum { loan_id: id(), terms: terms(), phase })
}

fn node_datum() -> RegistryNode {
  let m = manifest()
  RegistryNode {
    key: m.cip_policy,
    next: #"ffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
    minting_logic_script: Script(m.issuance),
    transfer_logic_script: Script(m.transfer),
    third_party_logic_script: Script(m.third_party),
    unfracking_logic_script: VerificationKey(#""),
    global_state_cs: #"",
  }
}

fn node_output_with(node: RegistryNode) -> Output {
  Output {
    address: Address {
      payment_credential: Script(node_cs()),
      stake_credential: None,
    },
    value: from_asset(node_cs(), cip(), 1) |> merge(from_lovelace(2_000_000)),
    datum: InlineDatum(node),
    reference_script: None,
  }
}

fn node_ref() -> Input {
  Input { output_reference: outref(90), output: node_output_with(node_datum()) }
}

fn good_datum() -> GiltCertificateDatum {
  GiltCertificateDatum {
    start: loan_start,
    commit: None,
    cnt_policy: cnt(),
    loan_id: id(),
  }
}

fn plb_addr(n: Int) -> Address {
  Address {
    payment_credential: Script(manifest().plb),
    stake_credential: Some(Inline(fixtures.owner(n))),
  }
}

fn cert_out(n: Int, k: Int, d: GiltCertificateDatum) -> Output {
  Output {
    address: plb_addr(n),
    value: from_asset(cip(), step_name(k), 1) |> merge(from_lovelace(2_000_000)),
    datum: InlineDatum(d),
    reference_script: None,
  }
}

fn cert_in(ref: Int, n: Int, k: Int, d: GiltCertificateDatum) -> Input {
  Input { output_reference: outref(ref), output: cert_out(n, k, d) }
}

fn revealed(n: Int) -> BidDatum {
  BidDatum {
    loan_id: id(),
    owner: fixtures.owner(n),
    refund: addr(n),
    state: Revealed { rate_bps: 300, seq: 0 },
  }
}

fn bid_in(n: Int) -> Input {
  bid_in_of(n, n)
}

/// Bid UTxO at `outref(ref)` owned by `fixtures.owner(n)`.
fn bid_in_of(ref: Int, n: Int) -> Input {
  Input {
    output_reference: outref(ref),
    output: Output {
      address: Address {
        payment_credential: Script(bid_hash),
        stake_credential: None,
      },
      value: from_lovelace(lot + 2_000_000)
        |> merge(from_asset(bid_hash, id(), 1)),
      datum: InlineDatum(revealed(n)),
      reference_script: None,
    },
  }
}

fn bid_act(n: Int, a: BidAction) -> Pair<ScriptPurpose, Data> {
  let r: Data = a
  Pair(Spend(outref(n)), r)
}

fn coll_act(a: CollateralAction) -> Pair<ScriptPurpose, Data> {
  let r: Data = a
  Pair(Spend(outref(104)), r)
}

fn collateral_in() -> Input {
  fixtures.collateral_input(
    CollateralDatum {
      loan_id: id(),
      phase: Defaulted { live: 2, defaulted_at: loan_start + 1 },
    },
  )
}

fn certs(k: Int, q: Int) -> Assets {
  from_asset(cip(), step_name(k), q)
}

fn coupon_mint(policy: ByteArray, q: Int) -> Assets {
  from_asset(policy, coupon_name, q)
}

fn issue(a: GiltMintingAction, tx: Transaction) -> Bool {
  gilt_bond.issuance.withdraw(
    manifest_policy,
    node_cs(),
    issuer(),
    a,
    Script(manifest().issuance),
    tx,
  )
}

fn move(tx: Transaction) -> Bool {
  gilt_bond.transfer.withdraw(node_cs(), Move, Script(manifest().transfer), tx)
}

fn trigger(tx: Transaction) -> Bool {
  gilt_bond.third_party.withdraw(
    node_cs(),
    issuer(),
    Trigger,
    Script(manifest().third_party),
    tx,
  )
}

// ---------------------------------------------------------------- Register

fn register_tx(node: RegistryNode) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input()],
    outputs: [node_output_with(node)],
    mint: from_asset(node_cs(), cip(), 1),
    extra_signatories: [key(50)],
  }
}

test register_ok_frozen_stance() {
  issue(Register, register_tx(node_datum()))
}

test register_fails_foreign_transfer_logic() fail {
  issue(
    Register,
    register_tx(
      RegistryNode { ..node_datum(), transfer_logic_script: Script(#"01") },
    ),
  )
}

test register_fails_without_issuer() fail {
  issue(
    Register,
    Transaction { ..register_tx(node_datum()), extra_signatories: [] },
  )
}

// ---------------------------------------------------------------- FundCert

fn fund_tx(
  bids: List<Int>,
  outs: List<Output>,
  q: Int,
  bid_action: BidAction,
) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), node_ref(), loan_ref()],
    inputs: list.concat(list.map(bids, bid_in), [collateral_in()]),
    redeemers: list.map(bids, fn(n) { bid_act(n, bid_action) }),
    outputs: outs,
    mint: certs(0, q) |> merge(from_asset(bid_hash, id(), -list.length(bids))),
    validity_range: interval.before(loan_start),
  }
}

test fund_cert_ok() {
  issue(FundCert, fund_tx([110], [cert_out(110, 0, good_datum())], 1, Fund))
}

test fund_cert_ok_batch_two_bids() {
  issue(
    FundCert,
    fund_tx(
      [110, 111],
      [cert_out(111, 0, good_datum()), cert_out(110, 0, good_datum())],
      2,
      Fund,
    ),
  )
}

test fund_cert_fails_wrong_start() fail {
  let d = GiltCertificateDatum { ..good_datum(), start: loan_start - 1 }
  issue(FundCert, fund_tx([110], [cert_out(110, 0, d)], 1, Fund))
}

test fund_cert_fails_wrong_stake() fail {
  issue(FundCert, fund_tx([110], [cert_out(111, 0, good_datum())], 1, Fund))
}

test fund_cert_fails_batch_missing_owner() fail {
  issue(
    FundCert,
    fund_tx(
      [110, 111],
      [cert_out(110, 0, good_datum()), cert_out(110, 0, good_datum())],
      2,
      Fund,
    ),
  )
}

/// Two bids of one owner need two certificates to that owner: one cert to the
/// owner plus one elsewhere must not satisfy both (bijection, not "any").
test fund_cert_fails_same_owner_bids_share_one_cert() fail {
  let tx = fund_tx([110, 111], [], 2, Fund)
  issue(
    FundCert,
    Transaction {
      ..tx,
      inputs: [bid_in_of(110, 110), bid_in_of(111, 110), collateral_in()],
      outputs: [cert_out(110, 0, good_datum()), cert_out(111, 0, good_datum())],
    },
  )
}

test fund_cert_ok_same_owner_two_bids() {
  let tx = fund_tx([110, 111], [], 2, Fund)
  issue(
    FundCert,
    Transaction {
      ..tx,
      inputs: [bid_in_of(110, 110), bid_in_of(111, 110), collateral_in()],
      outputs: [cert_out(110, 0, good_datum()), cert_out(110, 0, good_datum())],
    },
  )
}

test fund_cert_fails_two_certs() fail {
  issue(
    FundCert,
    fund_tx(
      [110],
      [cert_out(110, 0, good_datum()), cert_out(110, 0, good_datum())],
      2,
      Fund,
    ),
  )
}

test fund_cert_fails_without_bid_fund() fail {
  issue(FundCert, fund_tx([110], [cert_out(110, 0, good_datum())], 1, Refund))
}

fn fund_one_with(o: Output) -> Bool {
  issue(FundCert, fund_tx([110], [o], 1, Fund))
}

test fund_cert_fails_extra_token() fail {
  let o = cert_out(110, 0, good_datum())
  fund_one_with(
    Output { ..o, value: o.value |> merge(from_asset(#"f1", "brick", 1)) },
  )
}

test fund_cert_fails_reference_script() fail {
  let o = cert_out(110, 0, good_datum())
  fund_one_with(Output { ..o, reference_script: Some(#"f2") })
}

test fund_cert_fails_forged_bid_wrong_address() fail {
  let b = bid_in(110)
  let forged = Input {
    ..b,
    output: Output {
      ..b.output,
      address: Address {
        payment_credential: Script(#"f3"),
        stake_credential: None,
      },
    },
  }
  let tx = fund_tx([110], [cert_out(110, 0, good_datum())], 1, Fund)
  issue(FundCert, Transaction { ..tx, inputs: [forged, collateral_in()] })
}

test fund_cert_fails_bid_without_token() fail {
  let b = bid_in(110)
  let tokenless = Input {
    ..b,
    output: Output { ..b.output, value: from_lovelace(lot + 2_000_000) },
  }
  let tx = fund_tx([110], [cert_out(110, 0, good_datum())], 1, Fund)
  issue(FundCert, Transaction { ..tx, inputs: [tokenless, collateral_in()] })
}

test fund_cert_fails_loan_not_settled() fail {
  let tx = fund_tx([110], [cert_out(110, 0, good_datum())], 1, Fund)
  issue(
    FundCert,
    Transaction {
      ..tx,
      reference_inputs: [
        manifest_input(),
        node_ref(),
        loan_ref_in(Revealing { histogram: [Pair(300, 1)] }),
      ],
    },
  )
}

test fund_cert_fails_commit_set() fail {
  let d = GiltCertificateDatum {
    ..good_datum(),
    commit: Some(fixtures.owner(110)),
  }
  issue(FundCert, fund_tx([110], [cert_out(110, 0, d)], 1, Fund))
}

test fund_cert_fails_step_1() fail {
  // The mint is the correct step-0 unit; only the output's name is wrong.
  issue(FundCert, fund_tx([110], [cert_out(110, 1, good_datum())], 1, Fund))
}

// ----------------------------------------------------------------- Advance

fn advance_tx(d: GiltCertificateDatum, coupon_policy: ByteArray, q: Int) {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), node_ref()],
    inputs: [cert_in(1, 110, 0, d)],
    outputs: [cert_out(110, 1, d)],
    mint: certs(0, -1)
      |> merge(certs(1, 1))
      |> merge(coupon_mint(coupon_policy, q)),
    extra_signatories: [key(110)],
  }
}

test advance_ok() {
  issue(Advance, advance_tx(good_datum(), cnt(), 1))
}

test advance_requires_coupon() fail {
  issue(Advance, advance_tx(good_datum(), cnt(), 0))
}

test advance_fails_foreign_coupon_policy() fail {
  let other = #"e9000000000000000000000000000000000000000000000000000000"
  let d = GiltCertificateDatum { ..good_datum(), cnt_policy: other }
  issue(Advance, advance_tx(d, other, 1))
}

// ------------------------------------------------------------------ Retire

fn retire_tx(d: GiltCertificateDatum) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), node_ref()],
    inputs: [cert_in(1, 110, 3, d)],
    mint: certs(3, -1) |> merge(coupon_mint(d.cnt_policy, 1)),
    extra_signatories: [key(110)],
  }
}

test retire_ok() {
  issue(Retire, retire_tx(good_datum()))
}

test retire_fails_foreign_coupon_policy() fail {
  let other = #"e9000000000000000000000000000000000000000000000000000000"
  issue(
    Retire,
    retire_tx(GiltCertificateDatum { ..good_datum(), cnt_policy: other }),
  )
}

// ------------------------------------------------------------- RecoverCert

fn recover_tx(coll: CollateralAction) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), node_ref()],
    inputs: [cert_in(1, 110, 2, good_datum()), collateral_in()],
    redeemers: [coll_act(coll)],
    mint: certs(2, -1),
    extra_signatories: [key(110)],
  }
}

test recover_cert_ok() {
  issue(RecoverCert, recover_tx(Recover))
}

test recover_cert_requires_collateral_recover() fail {
  issue(RecoverCert, recover_tx(TriggerDefault))
}

test recover_cert_fails_other_loan_collateral() fail {
  let other = fixtures.collateral_input(
    CollateralDatum {
      loan_id: loan_id(outref(2)),
      phase: Defaulted { live: 2, defaulted_at: loan_start + 1 },
    },
  )
  let tx = recover_tx(Recover)
  issue(
    RecoverCert,
    Transaction { ..tx, inputs: [cert_in(1, 110, 2, good_datum()), other] },
  )
}

test recover_cert_fails_wrong_step_burn_name() fail {
  issue(RecoverCert, Transaction { ..recover_tx(Recover), mint: certs(1, -1) })
}

test recover_cert_fails_without_holder() fail {
  issue(
    RecoverCert,
    Transaction { ..recover_tx(Recover), extra_signatories: [] },
  )
}

test recover_with_graduation_coupon_fails() fail {
  // A positive coupon mint (e.g. a graduation coupon) cannot ride along with
  // a collateral recovery.
  issue(
    RecoverCert,
    Transaction {
      ..recover_tx(Recover),
      mint: certs(2, -1) |> merge(coupon_mint(cnt(), 1)),
    },
  )
}

test recover_cert_ok_with_coupon_burn() {
  // Burning (redeeming) coupons in the same transaction stays allowed.
  issue(
    RecoverCert,
    Transaction {
      ..recover_tx(Recover),
      mint: certs(2, -1) |> merge(coupon_mint(cnt(), -1)),
    },
  )
}

// ---------------------------------------------------------------- Transfer

fn transfer_tx(d_out: GiltCertificateDatum) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [node_ref()],
    inputs: [cert_in(1, 110, 1, good_datum())],
    outputs: [cert_out(111, 1, d_out)],
  }
}

test transfer_preserves_loan_id() {
  move(transfer_tx(good_datum()))
}

test transfer_fails_loan_id_changed() fail {
  move(transfer_tx(GiltCertificateDatum { ..good_datum(), loan_id: #"00" }))
}

test transfer_fails_start_changed() fail {
  move(transfer_tx(GiltCertificateDatum { ..good_datum(), start: 1 }))
}

// ------------------------------------------------------------- Third party

fn committed() -> GiltCertificateDatum {
  GiltCertificateDatum { ..good_datum(), commit: Some(fixtures.owner(60)) }
}

fn trigger_tx(d_out: GiltCertificateDatum) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [node_ref()],
    inputs: [cert_in(1, 110, 0, committed())],
    outputs: [
      cert_out(110, 1, d_out),
      Output {
        address: addr(60),
        value: from_lovelace(2_000_000) |> merge(coupon_mint(cnt(), 1)),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: certs(0, -1) |> merge(certs(1, 1)) |> merge(coupon_mint(cnt(), 1)),
    extra_signatories: [key(50)],
  }
}

test third_party_ok() {
  trigger(trigger_tx(committed()))
}

test third_party_fails_loan_id_changed() fail {
  trigger(trigger_tx(GiltCertificateDatum { ..committed(), loan_id: #"00" }))
}

// ----------------------------------------------------------------- publish

test publish_accepts_registration_only() {
  let tx = transaction.placeholder
  gilt_bond.issuance.publish(
    manifest_policy,
    node_cs(),
    issuer(),
    Void,
    RegisterCredential { credential: Script(#"01"), deposit: Never },
    tx,
  ) && !gilt_bond.transfer.publish(
    node_cs(),
    Void,
    UnregisterCredential { credential: Script(#"01"), refund: Never },
    tx,
  )
}
