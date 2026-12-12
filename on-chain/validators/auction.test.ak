use aiken/collection/list
use aiken/interval
use aiken/primitive/bytearray
use auction
use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{Assets, add, from_asset, from_lovelace, merge}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, ScriptPurpose, Spend,
  Transaction,
}
use gilt/fixtures.{
  addr, auction_hash, bid_hash, collateral_hash, manifest_input, manifest_policy,
  outref, params, settings_input, vault_hash,
}
use gilt/math.{auction_name, collateral_name, coupon, loan_id, vault_name}
use gilt/types.{
  AuctionAction, AuctionDatum, BidDatum, Bidding, CancelAuction, Cancelled,
  Close, CollateralDatum, CreateAuction, Failed, GiltVaultAction, GiltVaultDatum,
  Locked, PayoutTag, Phase, RecordReveal, Reveal, Revealing, Sealed, Settled,
  SweepLeftover, Terms,
}

const commit_deadline = 10_000_000

const reveal_deadline = 20_000_000

fn seed() -> OutputReference {
  outref(1)
}

fn id() -> ByteArray {
  loan_id(seed())
}

fn auction_addr() -> Address {
  Address { payment_credential: Script(auction_hash), stake_credential: None }
}

fn script_addr(h: ByteArray) -> Address {
  Address { payment_credential: Script(h), stake_credential: None }
}

fn terms() -> Terms {
  let p = params()
  Terms {
    borrower: fixtures.owner(1),
    payout: addr(1),
    lot: 100_000_000,
    target_lots: 4,
    min_fill_lots: 2,
    max_rate_bps: 2000,
    tick_bps: p.tick_bps,
    interval_ms: 2_628_000_000,
    periods: 3,
    grace_ms: 86_400_000,
    funding_window_ms: 3_600_000,
    commit_deadline,
    reveal_deadline,
    collateral: (#"f0", "c", 10),
    attestation: None,
    fee_bps: p.fee_bps,
    fee_address: p.fee_address,
    penalty_bps: p.penalty_bps,
    sweep_delay_ms: p.sweep_delay_ms,
  }
}

fn datum(phase: Phase) -> AuctionDatum {
  AuctionDatum { loan_id: id(), terms: terms(), phase }
}

fn nft() -> Assets {
  from_asset(auction_hash, auction_name(id()), 1)
}

fn coll_value() -> Assets {
  from_asset(#"f0", "c", 10)
}

fn auction_out(phase: Phase, with_coll: Bool) -> Output {
  let v = from_lovelace(2_000_000) |> merge(nft())
  Output {
    address: auction_addr(),
    value: if with_coll {
      merge(v, coll_value())
    } else {
      v
    },
    datum: InlineDatum(datum(phase)),
    reference_script: None,
  }
}

fn own_input(phase: Phase) -> Input {
  Input { output_reference: outref(102), output: auction_out(phase, True) }
}

fn payout_out(tag: Data) -> Output {
  Output {
    address: addr(1),
    value: from_lovelace(2_000_000) |> merge(coll_value()),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

fn act(a: AuctionAction) -> Pair<ScriptPurpose, Data> {
  let d: Data = a
  Pair(Spend(outref(102)), d)
}

fn tag() -> Data {
  let t: Data = PayoutTag { source: outref(102) }
  t
}

fn refs() -> List<Input> {
  [manifest_input(), settings_input(params())]
}

fn base() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: refs(),
    extra_signatories: [fixtures.key(1)],
  }
}

fn spend(d: AuctionDatum, r: AuctionAction, tx: Transaction) -> Bool {
  auction.auction.spend(manifest_policy, Some(d), r, outref(102), tx)
}

// ---------------------------------------------------------------- Create

fn create_tx(t: Terms) -> Transaction {
  let (cp, cn, cq) = t.collateral
  let coll = from_asset(cp, cn, cq)
  let out = Output {
    address: auction_addr(),
    value: from_lovelace(3_000_000) |> merge(nft()) |> merge(coll),
    datum: InlineDatum(AuctionDatum { loan_id: id(), terms: t, phase: Bidding }),
    reference_script: None,
  }
  Transaction {
    ..base(),
    inputs: [
      Input {
        output_reference: seed(),
        output: Output {
          address: addr(1),
          value: from_lovelace(10_000_000) |> merge(coll),
          datum: NoDatum,
          reference_script: None,
        },
      },
    ],
    mint: nft(),
    outputs: [out],
    validity_range: interval.before(1000),
  }
}

fn create(tx: Transaction) -> Bool {
  auction.auction.mint(
    manifest_policy,
    CreateAuction { seed: seed() },
    auction_hash,
    tx,
  )
}

test create_ok() {
  create(create_tx(terms()))
}

test create_fails_when_paused() fail {
  let p = fixtures.params()
  let tx = Transaction {
    ..create_tx(terms()),
    reference_inputs: [
      manifest_input(),
      settings_input(types.GiltParams { ..p, paused: True }),
    ],
  }
  create(tx)
}

test create_fails_wrong_tick() fail {
  let t = Terms { ..terms(), tick_bps: 10 }
  create(create_tx(t))
}

test create_fails_short_commit_window() fail {
  let t = Terms { ..terms(), commit_deadline: 2_000_000 }
  create(create_tx(t))
}

test create_fails_snapshot_mismatch_fee() fail {
  let t = Terms { ..terms(), fee_bps: 0 }
  create(create_tx(t))
}

test create_fails_missing_attestation_when_required() fail {
  let p = fixtures.params()
  let tx = Transaction {
    ..create_tx(terms()),
    reference_inputs: [
      manifest_input(),
      settings_input(types.GiltParams { ..p, require_attestation: True }),
    ],
  }
  create(tx)
}

// Attestation (Midnight add-on). The token's policy must be the Settings
// attestor's (a key attestor: the native script `sig(key)`; a script
// attestor: its hash), its name the borrower credential hash, and it must sit
// in a spent input.

/// Native script `sig(key(7))` hash (see math.test.ak golden vector).
const att_key_policy =
  #"221a4a581c3c983ee2ffe95fd47c1c468f31d40a6454f6b3b2496db8"

fn att_params(attestor: Option<Credential>) -> types.GiltParams {
  types.GiltParams { ..fixtures.params(), attestor, require_attestation: True }
}

fn att_token(policy: ByteArray, name: ByteArray) -> Input {
  Input {
    output_reference: outref(77),
    output: Output {
      address: addr(1),
      value: from_lovelace(2_000_000) |> add(policy, name, 1),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// A create with `require_attestation`, the Terms naming `(tp, tn)` and an
/// input (or, with `as_ref`, a reference input) holding `(ip, iname)`.
fn att_create(
  attestor: Option<Credential>,
  tp: ByteArray,
  tn: ByteArray,
  ip: ByteArray,
  iname: ByteArray,
  as_ref: Bool,
) -> Bool {
  let t = Terms { ..terms(), attestation: Some((tp, tn)) }
  let tx = create_tx(t)
  let tok = att_token(ip, iname)
  let tx = if as_ref {
    Transaction {
      ..tx,
      reference_inputs: [
        manifest_input(),
        settings_input(att_params(attestor)),
        tok,
      ],
    }
  } else {
    Transaction {
      ..tx,
      inputs: list.concat(tx.inputs, [tok]),
      reference_inputs: [manifest_input(), settings_input(att_params(attestor))],
    }
  }
  create(tx)
}

test create_ok_attested_by_key_attestor() {
  let k = fixtures.key(7)
  att_create(
    Some(VerificationKey(k)),
    att_key_policy,
    fixtures.key(1),
    att_key_policy,
    fixtures.key(1),
    False,
  )
}

test create_ok_attested_by_script_attestor() {
  let h = #"abcdef0123456789abcdef0123456789abcdef0123456789abcdef01"
  att_create(Some(Script(h)), h, fixtures.key(1), h, fixtures.key(1), False)
}

test create_ok_attestation_not_required_ignores_terms() {
  let t = Terms { ..terms(), attestation: Some((#"0123", "anything")) }
  create(create_tx(t))
}

test create_fails_attestation_self_minted_policy() fail {
  // The borrower mints its own "attestation" under a policy it controls.
  let k = fixtures.key(7)
  let own = #"1111111111111111111111111111111111111111111111111111111111"
  att_create(
    Some(VerificationKey(k)),
    own,
    fixtures.key(1),
    own,
    fixtures.key(1),
    False,
  )
}

test create_fails_attestation_for_another_borrower() fail {
  let k = fixtures.key(7)
  att_create(
    Some(VerificationKey(k)),
    att_key_policy,
    fixtures.key(2),
    att_key_policy,
    fixtures.key(2),
    False,
  )
}

test create_fails_attestation_only_in_reference_input() fail {
  let k = fixtures.key(7)
  att_create(
    Some(VerificationKey(k)),
    att_key_policy,
    fixtures.key(1),
    att_key_policy,
    fixtures.key(1),
    True,
  )
}

test create_fails_attestation_token_absent() fail {
  let k = fixtures.key(7)
  att_create(
    Some(VerificationKey(k)),
    att_key_policy,
    fixtures.key(1),
    att_key_policy,
    fixtures.key(2),
    False,
  )
}

test create_fails_attestation_required_without_attestor() fail {
  att_create(
    None,
    att_key_policy,
    fixtures.key(1),
    att_key_policy,
    fixtures.key(1),
    False,
  )
}

test create_fails_second_nft_name() fail {
  let tx = Transaction {
    ..create_tx(terms()),
    mint: nft() |> add(auction_hash, "extra", 1),
  }
  create(tx)
}

// ---------------------------------------------------------------- Cancel

fn cancel_tx(upper: Int, signer: ByteArray) -> Transaction {
  Transaction {
    ..base(),
    inputs: [own_input(Bidding)],
    outputs: [auction_out(Cancelled, False), payout_out(tag())],
    extra_signatories: [signer],
    validity_range: interval.before(upper),
  }
}

test cancel_ok_before_deadline() {
  spend(
    datum(Bidding),
    CancelAuction,
    cancel_tx(commit_deadline - 1, fixtures.key(1)),
  )
}

test cancel_fails_after_commit_deadline() fail {
  spend(
    datum(Bidding),
    CancelAuction,
    cancel_tx(commit_deadline, fixtures.key(1)),
  )
}

test cancel_fails_unauthorized() fail {
  spend(
    datum(Bidding),
    CancelAuction,
    cancel_tx(commit_deadline - 1, fixtures.key(9)),
  )
}

// ---------------------------------------------------------------- Reveal

fn bid(n: Int, rate: Int) -> (Input, Pair<ScriptPurpose, Data>) {
  let d = BidDatum {
    loan_id: id(),
    owner: fixtures.owner(n),
    refund: addr(n),
    state: Sealed { commitment: bytearray.replicate(32, 1) },
  }
  let r: Data = Reveal { rate_bps: rate, salt: bytearray.replicate(32, 2) }
  (
    Input {
      output_reference: outref(n),
      output: Output {
        address: script_addr(bid_hash),
        value: from_lovelace(102_000_000),
        datum: InlineDatum(d),
        reference_script: None,
      },
    },
    Pair(Spend(outref(n)), r),
  )
}

fn reveal_tx(hist: Pairs<Int, Int>, lo: Int) -> Transaction {
  let (b1, r1) = bid(110, 500)
  let (b2, r2) = bid(111, 300)
  let out = Output {
    ..auction_out(Revealing { histogram: hist }, True),
    datum: InlineDatum(datum(Revealing { histogram: hist })),
  }
  Transaction {
    ..base(),
    inputs: [own_input(Bidding), b1, b2],
    redeemers: [act(RecordReveal), r1, r2],
    outputs: [out],
    validity_range: interval.between(lo, reveal_deadline),
  }
}

test record_reveal_ok_updates_histogram() {
  spend(
    datum(Bidding),
    RecordReveal,
    reveal_tx([Pair(300, 1), Pair(500, 1)], commit_deadline + 1),
  )
}

test record_reveal_fails_before_commit_deadline() fail {
  spend(
    datum(Bidding),
    RecordReveal,
    reveal_tx([Pair(300, 1), Pair(500, 1)], commit_deadline),
  )
}

test record_reveal_fails_histogram_tampered() fail {
  spend(
    datum(Bidding),
    RecordReveal,
    reveal_tx([Pair(300, 2), Pair(500, 1)], commit_deadline + 1),
  )
}

// ----------------------------------------------------------------- Close

fn settled(rate: Int) -> Phase {
  Settled {
    rate_bps: rate,
    accepted: 4,
    take_at_rate: 2,
    coupon: coupon(100_000_000, 500, 2_628_000_000),
    loan_start: reveal_deadline + 3_600_000,
  }
}

fn hist() -> Phase {
  Revealing { histogram: [Pair(300, 2), Pair(500, 3)] }
}

fn vault_out(extra: Assets) -> Output {
  Output {
    address: script_addr(vault_hash),
    value: from_lovelace(2_000_000)
      |> merge(from_asset(auction_hash, vault_name(id()), 1))
      |> merge(extra),
    datum: InlineDatum(GiltVaultDatum { loan_id: id(), paid: 0 }),
    reference_script: None,
  }
}

fn coll_out() -> Output {
  Output {
    address: script_addr(collateral_hash),
    value: from_lovelace(2_000_000)
      |> merge(from_asset(auction_hash, collateral_name(id()), 1))
      |> merge(coll_value()),
    datum: InlineDatum(
      CollateralDatum { loan_id: id(), phase: Locked { funded: 0 } },
    ),
    reference_script: None,
  }
}

fn close_mint() -> Assets {
  from_asset(auction_hash, vault_name(id()), 1)
    |> merge(from_asset(auction_hash, collateral_name(id()), 1))
}

fn close_settled_tx(rate: Int, vault: Output) -> Transaction {
  Transaction {
    ..base(),
    inputs: [own_input(hist())],
    redeemers: [act(Close)],
    mint: close_mint(),
    outputs: [auction_out(settled(rate), False), vault, coll_out()],
    validity_range: interval.after(reveal_deadline + 1),
  }
}

test close_settled_creates_vault_and_collateral() {
  spend(
    datum(hist()),
    Close,
    close_settled_tx(500, vault_out(from_lovelace(0))),
  ) && auction.auction.mint(
    manifest_policy,
    Close,
    auction_hash,
    close_settled_tx(500, vault_out(from_lovelace(0))),
  )
}

fn close_failed_tx(payout: Output, lo: Int) -> Transaction {
  Transaction {
    ..base(),
    inputs: [own_input(Revealing { histogram: [Pair(300, 1)] })],
    redeemers: [act(Close)],
    outputs: [auction_out(Failed, False), payout],
    validity_range: interval.after(lo),
  }
}

test close_failed_returns_collateral_tagged() {
  spend(
    datum(Revealing { histogram: [Pair(300, 1)] }),
    Close,
    close_failed_tx(payout_out(tag()), reveal_deadline + 1),
  )
}

test close_fails_before_reveal_deadline() fail {
  spend(
    datum(Revealing { histogram: [Pair(300, 1)] }),
    Close,
    close_failed_tx(payout_out(tag()), reveal_deadline),
  )
}

test close_fails_wrong_rate_in_datum() fail {
  spend(
    datum(hist()),
    Close,
    close_settled_tx(600, vault_out(from_lovelace(0))),
  )
}

test close_fails_extra_asset_in_vault() fail {
  spend(
    datum(hist()),
    Close,
    close_settled_tx(500, vault_out(from_asset(#"f0", "x", 1))),
  )
}

test close_fails_collateral_untagged() fail {
  spend(
    datum(Revealing { histogram: [Pair(300, 1)] }),
    Close,
    close_failed_tx(payout_out(Void), reveal_deadline + 1),
  )
}

// ------------------------------------------------------------ Burn / mint

fn vault_in(r: GiltVaultAction) -> (Input, Pair<ScriptPurpose, Data>) {
  let rd: Data = r
  (
    Input {
      output_reference: outref(103),
      output: Output {
        address: script_addr(vault_hash),
        value: from_lovelace(2_000_000)
          |> merge(from_asset(auction_hash, vault_name(id()), 1)),
        datum: InlineDatum(GiltVaultDatum { loan_id: id(), paid: 0 }),
        reference_script: None,
      },
    },
    Pair(Spend(outref(103)), rd),
  )
}

fn burn_tx(r: GiltVaultAction) -> Transaction {
  let (i, red) = vault_in(r)
  Transaction {
    ..base(),
    inputs: [i],
    redeemers: [red],
    mint: from_asset(auction_hash, vault_name(id()), -1),
  }
}

test burn_vault_nft_only_with_sweep() {
  auction.auction.mint(
    manifest_policy,
    Close,
    auction_hash,
    burn_tx(SweepLeftover),
  )
}

test burn_vault_fails_without_sweep() fail {
  auction.auction.mint(
    manifest_policy,
    Close,
    auction_hash,
    burn_tx(types.Repay),
  )
}

test mint_vault_outside_close_fails() fail {
  let tx = Transaction {
    ..base(),
    mint: from_asset(auction_hash, vault_name(id()), 1),
  }
  auction.auction.mint(manifest_policy, Close, auction_hash, tx)
}

test create_fails_ada_collateral() fail {
  let t = Terms { ..terms(), collateral: ("", "", 10) }
  create(create_tx(t))
}

test create_fails_own_policy_collateral() fail {
  let t = Terms { ..terms(), collateral: (auction_hash, "c", 10) }
  create(create_tx(t))
}

test close_fails_vault_with_stake_credential() fail {
  let v = vault_out(from_lovelace(0))
  let v2 = Output {
    ..v,
    address: Address {
      payment_credential: Script(vault_hash),
      stake_credential: Some(address.Inline(VerificationKey(fixtures.key(5)))),
    },
  }
  spend(datum(hist()), Close, close_settled_tx(500, v2))
}

test mint_vault_collateral_without_close_fails() fail {
  let tx = Transaction { ..base(), mint: close_mint() }
  auction.auction.mint(manifest_policy, Close, auction_hash, tx)
}

fn bid_custom(
  n: Int,
  loan: ByteArray,
  state: types.BidState,
  action: types.BidAction,
) -> (Input, Pair<ScriptPurpose, Data>) {
  let d = BidDatum {
    loan_id: loan,
    owner: fixtures.owner(n),
    refund: addr(n),
    state,
  }
  let r: Data = action
  (
    Input {
      output_reference: outref(n),
      output: Output {
        address: script_addr(bid_hash),
        value: from_lovelace(102_000_000),
        datum: InlineDatum(d),
        reference_script: None,
      },
    },
    Pair(Spend(outref(n)), r),
  )
}

test record_reveal_ignores_other_loan_and_revealed_bids() {
  let tx = reveal_tx([Pair(300, 1), Pair(500, 1)], commit_deadline + 1)
  let (o1, r1) = bid_custom(
    120,
    #"99",
    Sealed { commitment: bytearray.replicate(32, 1) },
    Reveal { rate_bps: 100, salt: bytearray.replicate(32, 2) },
  )
  let (o2, r2) = bid_custom(
    121,
    id(),
    types.Revealed { rate_bps: 200, seq: 0 },
    types.Refund,
  )
  let tx2 = Transaction {
    ..tx,
    inputs: list.concat(tx.inputs, [o1, o2]),
    redeemers: list.concat(tx.redeemers, [r1, r2]),
  }
  spend(datum(Bidding), RecordReveal, tx2)
}

test record_reveal_fails_non_reveal_redeemer() fail {
  let tx = reveal_tx([Pair(300, 1)], commit_deadline + 1)
  let (b1, r1) = bid_custom(
    110,
    id(),
    Sealed { commitment: bytearray.replicate(32, 1) },
    types.Refund,
  )
  let tx2 = Transaction {
    ..tx,
    inputs: [own_input(Bidding), b1],
    redeemers: [act(RecordReveal), r1],
  }
  spend(datum(Bidding), RecordReveal, tx2)
}
