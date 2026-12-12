use aiken/interval
use aiken/primitive/bytearray
use bid
use cardano/address.{Address, Script}
use cardano/assets.{Assets, add, from_asset, from_lovelace, merge}
use cardano/transaction.{
  InlineDatum, Input, Output, ScriptPurpose, Spend, Transaction,
}
use gilt/fixtures.{
  addr, bid_hash, manifest_input, manifest_policy, outref, params,
  settings_input,
}
use gilt/math.{coupon, fee, loan_id, penalty}
use gilt/types.{
  AuctionAction, AuctionDatum, BidAction, BidDatum, BidMint, Bidding, BurnBid,
  Cancelled, Close, CollateralAction, CollateralDatum, CommitPreimage,
  CountFunding, Failed, Fund, Locked, MintBid, PayoutTag, Phase, RecordReveal,
  Refund, Reveal, Revealed, Revealing, Sealed, SettleUnrevealed, Settled, Terms,
}

const commit_deadline = 10_000_000

const reveal_deadline = 20_000_000

const loan_start = 23_600_000

const lot = 100_000_000

const cip_policy = #"e2000000000000000000000000000000000000000000000000000000"

fn id() -> ByteArray {
  loan_id(outref(1))
}

fn script_addr(h: ByteArray) -> Address {
  Address { payment_credential: Script(h), stake_credential: None }
}

fn salt() -> ByteArray {
  bytearray.replicate(32, 2)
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

/// Clearing: rate 500, 4 accepted, 2 taken at the margin rate.
fn settled() -> Phase {
  Settled {
    rate_bps: 500,
    accepted: 4,
    take_at_rate: 2,
    coupon: coupon(lot, 500, 2_628_000_000),
    loan_start,
  }
}

fn base() -> Transaction {
  Transaction {
    ..transaction.placeholder,
    reference_inputs: [manifest_input(), settings_input(params())],
  }
}

// ------------------------------------------------------------ bid datums

fn commit(n: Int, rate: Int, s: ByteArray) -> ByteArray {
  math.commitment(
    CommitPreimage {
      loan_id: id(),
      rate_bps: rate,
      salt: s,
      owner: fixtures.owner(n),
    },
  )
}

fn sealed_with(n: Int, rate: Int, s: ByteArray) -> BidDatum {
  BidDatum {
    loan_id: id(),
    owner: fixtures.owner(n),
    refund: addr(n),
    state: Sealed { commitment: commit(n, rate, s) },
  }
}

fn sealed(n: Int, rate: Int) -> BidDatum {
  sealed_with(n, rate, salt())
}

fn revealed(n: Int, rate: Int, seq: Int) -> BidDatum {
  BidDatum {
    loan_id: id(),
    owner: fixtures.owner(n),
    refund: addr(n),
    state: Revealed { rate_bps: rate, seq },
  }
}

fn token(q: Int) -> Assets {
  from_asset(bid_hash, id(), q)
}

fn bid_value() -> Assets {
  from_lovelace(lot + 2_000_000) |> merge(token(1))
}

fn bid_in(n: Int, d: BidDatum) -> Input {
  Input {
    output_reference: outref(n),
    output: Output {
      address: script_addr(bid_hash),
      value: bid_value(),
      datum: InlineDatum(d),
      reference_script: None,
    },
  }
}

fn bid_out(d: BidDatum) -> Output {
  Output {
    address: script_addr(bid_hash),
    value: bid_value(),
    datum: InlineDatum(d),
    reference_script: None,
  }
}

fn act(n: Int, a: BidAction) -> Pair<ScriptPurpose, Data> {
  let r: Data = a
  Pair(Spend(outref(n)), r)
}

fn tagged(to: Address, lovelace: Int, source: Int) -> Output {
  let t: Data = PayoutTag { source: outref(source) }
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: InlineDatum(t),
    reference_script: None,
  }
}

fn loan_ref(phase: Phase) -> Input {
  fixtures.loan_input(datum(phase))
}

fn call_spend(n: Int, d: BidDatum, a: BidAction, tx: Transaction) -> Bool {
  bid.bid.spend(manifest_policy, Some(d), a, outref(n), tx)
}

fn call_mint(m: BidMint, tx: Transaction) -> Bool {
  bid.bid.mint(manifest_policy, m, bid_hash, tx)
}

// ------------------------------------------------------------------ Mint

fn mint_out(n: Int, ada: Int) -> Output {
  Output {
    address: script_addr(bid_hash),
    value: from_lovelace(ada) |> merge(token(1)),
    datum: InlineDatum(sealed(n, 500)),
    reference_script: None,
  }
}

fn mint_tx(
  phase: Phase,
  outs: List<Output>,
  qty: Int,
  upper: Int,
) -> Transaction {
  Transaction {
    ..base(),
    reference_inputs: [
      manifest_input(),
      settings_input(params()),
      loan_ref(phase),
    ],
    mint: token(qty),
    outputs: outs,
    validity_range: interval.before(upper),
  }
}

fn good_mint() -> Transaction {
  mint_tx(Bidding, [mint_out(110, lot + 2_000_000)], 1, commit_deadline)
}

test mint_bid_ok() {
  call_mint(MintBid, good_mint())
}

test mint_bid_ok_two_tokens_two_outputs() {
  call_mint(
    MintBid,
    mint_tx(
      Bidding,
      [mint_out(110, lot + 2_000_000), mint_out(111, lot)],
      2,
      commit_deadline,
    ),
  )
}

test mint_bid_ok_lovelace_bounds() {
  call_mint(MintBid, mint_tx(Bidding, [mint_out(110, lot)], 1, commit_deadline)) && call_mint(
    MintBid,
    mint_tx(Bidding, [mint_out(110, lot + 5_000_000)], 1, commit_deadline),
  )
}

test mint_bid_fails_after_commit_deadline() fail {
  call_mint(
    MintBid,
    mint_tx(Bidding, [mint_out(110, lot + 2_000_000)], 1, commit_deadline + 1),
  )
}

test mint_bid_fails_when_paused() fail {
  let tx = Transaction {
    ..good_mint(),
    reference_inputs: [
      manifest_input(),
      settings_input(types.GiltParams { ..params(), paused: True }),
      loan_ref(Bidding),
    ],
  }
  call_mint(MintBid, tx)
}

test mint_bid_fails_wrong_lot_low() fail {
  call_mint(
    MintBid,
    mint_tx(Bidding, [mint_out(110, lot - 1)], 1, commit_deadline),
  )
}

test mint_bid_fails_wrong_lot_high() fail {
  call_mint(
    MintBid,
    mint_tx(Bidding, [mint_out(110, lot + 5_000_001)], 1, commit_deadline),
  )
}

test mint_bid_fails_two_tokens_one_output() fail {
  let out = Output {
    ..mint_out(110, lot + 2_000_000),
    value: from_lovelace(lot + 2_000_000) |> merge(token(2)),
  }
  call_mint(MintBid, mint_tx(Bidding, [out], 2, commit_deadline))
}

test mint_bid_fails_token_not_in_output() fail {
  call_mint(MintBid, mint_tx(Bidding, [], 1, commit_deadline))
}

test mint_bid_fails_token_to_other_address() fail {
  let out = Output { ..mint_out(110, lot + 2_000_000), address: addr(110) }
  call_mint(MintBid, mint_tx(Bidding, [out], 1, commit_deadline))
}

test mint_bid_fails_stake_credential() fail {
  let out = Output {
    ..mint_out(110, lot + 2_000_000),
    address: Address {
      payment_credential: Script(bid_hash),
      stake_credential: Some(address.Inline(fixtures.owner(110))),
    },
  }
  call_mint(MintBid, mint_tx(Bidding, [out], 1, commit_deadline))
}

test mint_bid_fails_reference_script() fail {
  let out = Output {
    ..mint_out(110, lot + 2_000_000),
    reference_script: Some(#"aa"),
  }
  call_mint(MintBid, mint_tx(Bidding, [out], 1, commit_deadline))
}

test mint_bid_fails_extra_asset() fail {
  let out = Output {
    ..mint_out(110, lot + 2_000_000),
    value: from_lovelace(lot + 2_000_000)
      |> merge(token(1))
      |> add(#"f0", "c", 1),
  }
  call_mint(MintBid, mint_tx(Bidding, [out], 1, commit_deadline))
}

test mint_bid_fails_short_commitment() fail {
  let d = BidDatum {
    ..sealed(110, 500),
    state: Sealed { commitment: bytearray.replicate(31, 1) },
  }
  let out = Output { ..mint_out(110, lot + 2_000_000), datum: InlineDatum(d) }
  call_mint(MintBid, mint_tx(Bidding, [out], 1, commit_deadline))
}

test mint_bid_fails_revealed_datum() fail {
  let out = Output {
    ..mint_out(110, lot + 2_000_000),
    datum: InlineDatum(revealed(110, 500, 0)),
  }
  call_mint(MintBid, mint_tx(Bidding, [out], 1, commit_deadline))
}

test mint_bid_fails_phase_revealing() fail {
  call_mint(
    MintBid,
    mint_tx(
      Revealing { histogram: [] },
      [mint_out(110, lot + 2_000_000)],
      1,
      commit_deadline,
    ),
  )
}

test mint_bid_fails_wrong_loan_in_datum() fail {
  let d = BidDatum { ..sealed(110, 500), loan_id: #"00" }
  let out = Output { ..mint_out(110, lot + 2_000_000), datum: InlineDatum(d) }
  call_mint(MintBid, mint_tx(Bidding, [out], 1, commit_deadline))
}

test mint_bid_fails_without_auction_reference() fail {
  let tx = Transaction {
    ..good_mint(),
    reference_inputs: [manifest_input(), settings_input(params())],
  }
  call_mint(MintBid, tx)
}

// ------------------------------------------------------------------ Burn

fn burn_tx(qty: Int) -> Transaction {
  Transaction {
    ..base(),
    inputs: [bid_in(110, sealed(110, 500))],
    mint: token(qty),
  }
}

test burn_bid_ok() {
  call_mint(BurnBid, burn_tx(-1))
}

test burn_bid_fails_positive() fail {
  call_mint(BurnBid, burn_tx(1))
}

test burn_bid_fails_without_bid_spend() fail {
  call_mint(BurnBid, Transaction { ..burn_tx(-1), inputs: [] })
}

// ---------------------------------------------------------------- Reveal

fn auction_spent(phase: Phase) -> Input {
  loan_ref(phase)
}

fn auction_act(a: AuctionAction) -> Pair<ScriptPurpose, Data> {
  let r: Data = a
  Pair(Spend(outref(102)), r)
}

fn rev(_n: Int, rate: Int) -> BidAction {
  Reveal { rate_bps: rate, salt: salt() }
}

fn reveal_tx(
  bids: List<Input>,
  acts: List<Pair<ScriptPurpose, Data>>,
  outs: List<Output>,
  phase: Phase,
  signer: Int,
  auction_action: AuctionAction,
) -> Transaction {
  Transaction {
    ..base(),
    inputs: [auction_spent(phase), ..bids],
    redeemers: [auction_act(auction_action), ..acts],
    outputs: outs,
    extra_signatories: [fixtures.key(signer)],
    validity_range: interval.between(commit_deadline + 1, reveal_deadline),
  }
}

/// A single bid n revealing `rate` as `seq`, everything else valid.
fn single(n: Int, rate: Int, seq: Int) -> Transaction {
  reveal_tx(
    [bid_in(n, sealed(n, rate))],
    [act(n, rev(n, rate))],
    [bid_out(revealed(n, rate, seq))],
    Bidding,
    n,
    RecordReveal,
  )
}

fn reveal_one(n: Int, rate: Int, tx: Transaction) -> Bool {
  call_spend(n, sealed(n, rate), rev(n, rate), tx)
}

test reveal_ok() {
  reveal_one(110, 500, single(110, 500, 0))
}

test reveal_fails_wrong_salt() fail {
  let other = bytearray.replicate(32, 3)
  let a = Reveal { rate_bps: 500, salt: other }
  let tx = reveal_tx(
    [bid_in(110, sealed(110, 500))],
    [act(110, a)],
    [bid_out(revealed(110, 500, 0))],
    Bidding,
    110,
    RecordReveal,
  )
  call_spend(110, sealed(110, 500), a, tx)
}

test reveal_fails_short_salt() fail {
  let s = bytearray.replicate(31, 2)
  let d = sealed_with(110, 500, s)
  let a = Reveal { rate_bps: 500, salt: s }
  let tx = reveal_tx(
    [bid_in(110, d)],
    [act(110, a)],
    [bid_out(revealed(110, 500, 0))],
    Bidding,
    110,
    RecordReveal,
  )
  call_spend(110, d, a, tx)
}

test reveal_ok_salt_length_control() {
  // Same shape as the short-salt test, with a 32-byte salt: passes.
  let s = bytearray.replicate(32, 4)
  let d = sealed_with(110, 500, s)
  let a = Reveal { rate_bps: 500, salt: s }
  let tx = reveal_tx(
    [bid_in(110, d)],
    [act(110, a)],
    [bid_out(revealed(110, 500, 0))],
    Bidding,
    110,
    RecordReveal,
  )
  call_spend(110, d, a, tx)
}

test reveal_fails_other_owner_signs() fail {
  let tx = reveal_tx(
    [bid_in(110, sealed(110, 500))],
    [act(110, rev(110, 500))],
    [bid_out(revealed(110, 500, 0))],
    Bidding,
    9,
    RecordReveal,
  )
  reveal_one(110, 500, tx)
}

test reveal_ok_rate_at_max() {
  reveal_one(110, 2000, single(110, 2000, 0))
}

test reveal_fails_rate_above_max() fail {
  reveal_one(110, 2025, single(110, 2025, 0))
}

test reveal_fails_off_tick() fail {
  reveal_one(110, 510, single(110, 510, 0))
}

test reveal_fails_negative_rate() fail {
  reveal_one(110, -25, single(110, -25, 0))
}

test reveal_fails_without_auction_record() fail {
  let tx = Transaction {
    ..single(110, 500, 0),
    redeemers: [act(110, rev(110, 500))],
  }
  reveal_one(110, 500, tx)
}

test reveal_fails_auction_spent_with_close() fail {
  let tx = reveal_tx(
    [bid_in(110, sealed(110, 500))],
    [act(110, rev(110, 500))],
    [bid_out(revealed(110, 500, 0))],
    Bidding,
    110,
    Close,
  )
  reveal_one(110, 500, tx)
}

test reveal_fails_auction_only_referenced() fail {
  let tx = Transaction {
    ..single(110, 500, 0),
    inputs: [bid_in(110, sealed(110, 500))],
    reference_inputs: [
      manifest_input(),
      settings_input(params()),
      loan_ref(Bidding),
    ],
  }
  reveal_one(110, 500, tx)
}

fn batch(order: List<Int>, outs: List<Output>) -> Transaction {
  Transaction {
    ..reveal_tx(
      list_inputs(order),
      [act(110, rev(110, 500)), act(111, rev(111, 500))],
      outs,
      Bidding,
      110,
      RecordReveal,
    ),
    extra_signatories: [fixtures.key(110), fixtures.key(111)],
  }
}

fn list_inputs(order: List<Int>) -> List<Input> {
  when order is {
    [] -> []
    [n, ..rest] -> [bid_in(n, sealed(n, 500)), ..list_inputs(rest)]
  }
}

fn batch_outs(seq110: Int, seq111: Int) -> List<Output> {
  [bid_out(revealed(110, 500, seq110)), bid_out(revealed(111, 500, seq111))]
}

test reveal_batch_two_bids_same_rate_assigns_seq_0_and_1() {
  let tx = batch([111, 110], batch_outs(0, 1))
  reveal_one(110, 500, tx) && reveal_one(111, 500, tx)
}

test reveal_batch_fails_lower_outref_claims_seq_1() fail {
  reveal_one(110, 500, batch([110, 111], batch_outs(1, 0)))
}

test reveal_batch_fails_higher_outref_claims_seq_0() fail {
  reveal_one(111, 500, batch([110, 111], batch_outs(0, 0)))
}

test reveal_fails_wrong_seq() fail {
  reveal_one(110, 500, single(110, 500, 1))
}

test reveal_seq_continues_from_input_histogram() {
  let tx = reveal_tx(
    [bid_in(110, sealed(110, 500))],
    [act(110, rev(110, 500))],
    [bid_out(revealed(110, 500, 1))],
    Revealing { histogram: [Pair(300, 1), Pair(500, 1)] },
    110,
    RecordReveal,
  )
  reveal_one(110, 500, tx)
}

test reveal_fails_seq_ignores_input_histogram() fail {
  let tx = reveal_tx(
    [bid_in(110, sealed(110, 500))],
    [act(110, rev(110, 500))],
    [bid_out(revealed(110, 500, 0))],
    Revealing { histogram: [Pair(300, 1), Pair(500, 1)] },
    110,
    RecordReveal,
  )
  reveal_one(110, 500, tx)
}

test reveal_fails_continuation_value_changed() fail {
  let out = Output {
    ..bid_out(revealed(110, 500, 0)),
    value: from_lovelace(lot + 1_999_999) |> merge(token(1)),
  }
  let tx = Transaction { ..single(110, 500, 0), outputs: [out] }
  reveal_one(110, 500, tx)
}

test reveal_fails_continuation_extra_asset() fail {
  let out = Output {
    ..bid_out(revealed(110, 500, 0)),
    value: bid_value() |> add(#"f0", "c", 1),
  }
  let tx = Transaction { ..single(110, 500, 0), outputs: [out] }
  reveal_one(110, 500, tx)
}

test reveal_fails_continuation_stake_credential() fail {
  let out = Output {
    ..bid_out(revealed(110, 500, 0)),
    address: Address {
      payment_credential: Script(bid_hash),
      stake_credential: Some(address.Inline(fixtures.owner(110))),
    },
  }
  let tx = Transaction { ..single(110, 500, 0), outputs: [out] }
  reveal_one(110, 500, tx)
}

test reveal_fails_continuation_other_owner() fail {
  let d = BidDatum { ..revealed(110, 500, 0), owner: fixtures.owner(9) }
  let tx = Transaction { ..single(110, 500, 0), outputs: [bid_out(d)] }
  reveal_one(110, 500, tx)
}

test reveal_fails_continuation_other_refund() fail {
  let d = BidDatum { ..revealed(110, 500, 0), refund: addr(9) }
  let tx = Transaction { ..single(110, 500, 0), outputs: [bid_out(d)] }
  reveal_one(110, 500, tx)
}

test reveal_fails_continuation_still_sealed() fail {
  let tx = Transaction {
    ..single(110, 500, 0),
    outputs: [bid_out(sealed(110, 500))],
  }
  reveal_one(110, 500, tx)
}

test reveal_fails_continuation_reference_script() fail {
  let out = Output {
    ..bid_out(revealed(110, 500, 0)),
    reference_script: Some(#"aa"),
  }
  let tx = Transaction { ..single(110, 500, 0), outputs: [out] }
  reveal_one(110, 500, tx)
}

test reveal_fails_continuation_missing() fail {
  let tx = Transaction { ..single(110, 500, 0), outputs: [] }
  reveal_one(110, 500, tx)
}

// ------------------------------------------------------------------ Fund

fn collateral_in() -> Input {
  fixtures.collateral_input(
    CollateralDatum { loan_id: id(), phase: Locked { funded: 0 } },
  )
}

fn coll_act(a: CollateralAction) -> Pair<ScriptPurpose, Data> {
  let r: Data = a
  Pair(Spend(outref(104)), r)
}

fn fund_fee() -> Int {
  fee(lot, 25)
}

fn fund_tx(
  d: BidDatum,
  payout_paid: Int,
  fee_paid: Int,
  upper: Int,
  mint: Assets,
  coll_redeemers: List<Pair<ScriptPurpose, Data>>,
) -> Transaction {
  Transaction {
    ..base(),
    reference_inputs: [
      manifest_input(),
      settings_input(params()),
      loan_ref(settled()),
    ],
    inputs: [bid_in(110, d), collateral_in()],
    redeemers: [act(110, Fund), ..coll_redeemers],
    mint,
    outputs: [
      tagged(addr(1), payout_paid, 110),
      tagged(addr(200), fee_paid, 110),
    ],
    validity_range: interval.before(upper),
  }
}

fn fund_mint() -> Assets {
  merge(token(-1), from_asset(cip_policy, "step0", 1))
}

fn good_fund(d: BidDatum) -> Transaction {
  fund_tx(
    d,
    lot - fund_fee(),
    fund_fee(),
    loan_start,
    fund_mint(),
    [coll_act(CountFunding)],
  )
}

fn do_fund(d: BidDatum, tx: Transaction) -> Bool {
  call_spend(110, d, Fund, tx)
}

test fund_ok_winner() {
  let d = revealed(110, 300, 0)
  do_fund(d, good_fund(d))
}

test fund_ok_marginal_winner_below_take() {
  let d = revealed(110, 500, 1)
  do_fund(d, good_fund(d))
}

test fund_fails_loser() fail {
  let d = revealed(110, 700, 0)
  do_fund(d, good_fund(d))
}

test fund_fails_marginal_seq_over_take() fail {
  let d = revealed(110, 500, 2)
  do_fund(d, good_fund(d))
}

test fund_fails_sealed_bid() fail {
  let d = sealed(110, 300)
  do_fund(d, good_fund(d))
}

test fund_fails_after_loan_start() fail {
  let d = revealed(110, 300, 0)
  let tx = fund_tx(
    d,
    lot - fund_fee(),
    fund_fee(),
    loan_start + 1,
    fund_mint(),
    [coll_act(CountFunding)],
  )
  do_fund(d, tx)
}

test fund_fails_payout_short_by_1() fail {
  let d = revealed(110, 300, 0)
  let tx = fund_tx(
    d,
    lot - fund_fee() - 1,
    fund_fee(),
    loan_start,
    fund_mint(),
    [coll_act(CountFunding)],
  )
  do_fund(d, tx)
}

test fund_fails_fee_short_by_1() fail {
  let d = revealed(110, 300, 0)
  let tx = fund_tx(
    d,
    lot - fund_fee(),
    fund_fee() - 1,
    loan_start,
    fund_mint(),
    [coll_act(CountFunding)],
  )
  do_fund(d, tx)
}

test fund_fails_payout_untagged() fail {
  let d = revealed(110, 300, 0)
  let tx = Transaction {
    ..good_fund(d),
    outputs: [
      plain(addr(1), lot - fund_fee()),
      tagged(addr(200), fund_fee(), 110),
    ],
  }
  do_fund(d, tx)
}

fn plain(to: Address, lovelace: Int) -> Output {
  fixtures.plain_output(to, lovelace)
}

test fund_fails_payout_tagged_for_other_bid() fail {
  let d = revealed(110, 300, 0)
  let tx = Transaction {
    ..good_fund(d),
    outputs: [
      tagged(addr(1), lot - fund_fee(), 111),
      tagged(addr(200), fund_fee(), 110),
    ],
  }
  do_fund(d, tx)
}

test fund_fails_without_cert_mint() fail {
  let d = revealed(110, 300, 0)
  let tx = fund_tx(
    d,
    lot - fund_fee(),
    fund_fee(),
    loan_start,
    token(-1),
    [coll_act(CountFunding)],
  )
  do_fund(d, tx)
}

test fund_fails_two_certs() fail {
  let d = revealed(110, 300, 0)
  let tx = fund_tx(
    d,
    lot - fund_fee(),
    fund_fee(),
    loan_start,
    merge(token(-1), from_asset(cip_policy, "step0", 2)),
    [coll_act(CountFunding)],
  )
  do_fund(d, tx)
}

test fund_fails_without_burn() fail {
  let d = revealed(110, 300, 0)
  let tx = fund_tx(
    d,
    lot - fund_fee(),
    fund_fee(),
    loan_start,
    from_asset(cip_policy, "step0", 1),
    [coll_act(CountFunding)],
  )
  do_fund(d, tx)
}

test fund_fails_collateral_not_counting() fail {
  let d = revealed(110, 300, 0)
  let other: Data = types.Release
  let tx = fund_tx(
    d,
    lot - fund_fee(),
    fund_fee(),
    loan_start,
    fund_mint(),
    [Pair(Spend(outref(104)), other)],
  )
  do_fund(d, tx)
}

test fund_fails_collateral_not_spent() fail {
  let d = revealed(110, 300, 0)
  let tx = Transaction { ..good_fund(d), inputs: [bid_in(110, d)] }
  do_fund(d, tx)
}

test fund_fails_loan_not_settled() fail {
  let d = revealed(110, 300, 0)
  let tx = Transaction {
    ..good_fund(d),
    reference_inputs: [
      manifest_input(),
      settings_input(params()),
      loan_ref(Failed),
    ],
  }
  do_fund(d, tx)
}

// ---------------------------------------------------------------- Refund

fn refund_tx(
  d: BidDatum,
  phase: Phase,
  lower: Int,
  paid: Int,
  mint: Assets,
) -> Transaction {
  Transaction {
    ..base(),
    reference_inputs: [
      manifest_input(),
      settings_input(params()),
      loan_ref(phase),
    ],
    inputs: [bid_in(110, d)],
    redeemers: [act(110, Refund)],
    mint,
    outputs: [tagged(d.refund, paid, 110)],
    validity_range: interval.after(lower),
  }
}

fn good_refund(d: BidDatum, phase: Phase, lower: Int) -> Transaction {
  refund_tx(d, phase, lower, lot, token(-1))
}

fn do_refund(d: BidDatum, tx: Transaction) -> Bool {
  call_spend(110, d, Refund, tx)
}

test refund_ok_loser() {
  let d = revealed(110, 700, 0)
  do_refund(d, good_refund(d, settled(), reveal_deadline + 1))
}

test refund_ok_loser_marginal_seq() {
  let d = revealed(110, 500, 2)
  do_refund(d, good_refund(d, settled(), reveal_deadline + 1))
}

test refund_ok_cancelled_sealed() {
  let d = sealed(110, 500)
  do_refund(d, good_refund(d, Cancelled, commit_deadline))
}

test refund_ok_failed_revealed() {
  let d = revealed(110, 300, 0)
  do_refund(d, good_refund(d, Failed, reveal_deadline + 1))
}

test refund_fails_failed_sealed_must_take_penalty() fail {
  let d = sealed(110, 500)
  do_refund(d, good_refund(d, Failed, reveal_deadline + 1))
}

test refund_ok_unfunded_winner_after_start() {
  let d = revealed(110, 300, 0)
  do_refund(d, good_refund(d, settled(), loan_start + 1))
}

test refund_fails_winner_before_start() fail {
  let d = revealed(110, 300, 0)
  do_refund(d, good_refund(d, settled(), loan_start))
}

test refund_fails_sealed_when_settled() fail {
  let d = sealed(110, 500)
  do_refund(d, good_refund(d, settled(), loan_start + 1))
}

test refund_fails_while_bidding() fail {
  let d = revealed(110, 700, 0)
  do_refund(d, good_refund(d, Bidding, reveal_deadline + 1))
}

test refund_fails_short_by_1() fail {
  let d = revealed(110, 700, 0)
  do_refund(d, refund_tx(d, settled(), reveal_deadline + 1, lot - 1, token(-1)))
}

test refund_fails_without_burn() fail {
  let d = revealed(110, 700, 0)
  do_refund(
    d,
    refund_tx(d, settled(), reveal_deadline + 1, lot, from_lovelace(0)),
  )
}

test refund_fails_to_wrong_address() fail {
  let d = revealed(110, 700, 0)
  let tx = Transaction {
    ..good_refund(d, settled(), reveal_deadline + 1),
    outputs: [tagged(addr(9), lot, 110)],
  }
  do_refund(d, tx)
}

fn two_refund_tx(second: Output) -> Transaction {
  let shared = addr(50)
  let d1 = BidDatum { ..revealed(110, 700, 0), refund: shared }
  let d2 = BidDatum { ..revealed(111, 700, 0), refund: shared }
  Transaction {
    ..base(),
    reference_inputs: [
      manifest_input(),
      settings_input(params()),
      loan_ref(settled()),
    ],
    inputs: [bid_in(110, d1), bid_in(111, d2)],
    redeemers: [act(110, Refund), act(111, Refund)],
    mint: token(-2),
    outputs: [tagged(shared, lot, 110), second],
    validity_range: interval.after(reveal_deadline + 1),
  }
}

fn shared_bid(n: Int) -> BidDatum {
  BidDatum { ..revealed(n, 700, 0), refund: addr(50) }
}

test refund_two_bids_two_tagged_outputs_ok() {
  let tx = two_refund_tx(tagged(addr(50), lot, 111))
  call_spend(110, shared_bid(110), Refund, tx) && call_spend(
    111,
    shared_bid(111),
    Refund,
    tx,
  )
}

test refund_two_bids_one_untagged_output_fails() fail {
  let tx = two_refund_tx(plain(addr(50), lot))
  call_spend(111, shared_bid(111), Refund, tx)
}

test refund_two_bids_one_output_serving_first_only_ok() {
  // The first bid is satisfied by its own tagged output even when the second
  // bid's payment is missing; the second validator is what rejects.
  let tx = two_refund_tx(plain(addr(50), lot))
  call_spend(110, shared_bid(110), Refund, tx)
}

// -------------------------------------------------------- SettleUnrevealed

fn settle_tx(
  phase: Phase,
  lower: Int,
  outs: List<Output>,
  mint: Assets,
) -> Transaction {
  Transaction {
    ..base(),
    reference_inputs: [
      manifest_input(),
      settings_input(params()),
      loan_ref(phase),
    ],
    inputs: [bid_in(110, sealed(110, 500))],
    redeemers: [act(110, SettleUnrevealed)],
    mint,
    outputs: outs,
    validity_range: interval.after(lower),
  }
}

fn pen() -> Int {
  penalty(lot, 1000)
}

fn split_outs() -> List<Output> {
  [tagged(addr(110), lot - pen(), 110), tagged(addr(1), pen(), 110)]
}

fn do_settle(d: BidDatum, tx: Transaction) -> Bool {
  call_spend(110, d, SettleUnrevealed, tx)
}

test settle_unrevealed_penalty_split() {
  do_settle(
    sealed(110, 500),
    settle_tx(Failed, reveal_deadline + 1, split_outs(), token(-1)),
  ) && do_settle(
    sealed(110, 500),
    settle_tx(settled(), reveal_deadline + 1, split_outs(), token(-1)),
  )
}

test settle_unrevealed_no_penalty_when_cancelled() {
  do_settle(
    sealed(110, 500),
    settle_tx(
      Cancelled,
      reveal_deadline + 1,
      [tagged(addr(110), lot, 110)],
      token(-1),
    ),
  )
}

test settle_unrevealed_fails_before_reveal_deadline() fail {
  do_settle(
    sealed(110, 500),
    settle_tx(Failed, reveal_deadline, split_outs(), token(-1)),
  )
}

test settle_unrevealed_fails_cancelled_with_penalty_deducted() fail {
  do_settle(
    sealed(110, 500),
    settle_tx(Cancelled, reveal_deadline + 1, split_outs(), token(-1)),
  )
}

test settle_unrevealed_fails_penalty_short_by_1() fail {
  do_settle(
    sealed(110, 500),
    settle_tx(
      Failed,
      reveal_deadline + 1,
      [tagged(addr(110), lot - pen(), 110), tagged(addr(1), pen() - 1, 110)],
      token(-1),
    ),
  )
}

test settle_unrevealed_fails_refund_short_by_1() fail {
  do_settle(
    sealed(110, 500),
    settle_tx(
      Failed,
      reveal_deadline + 1,
      [tagged(addr(110), lot - pen() - 1, 110), tagged(addr(1), pen(), 110)],
      token(-1),
    ),
  )
}

test settle_unrevealed_fails_penalty_untagged() fail {
  do_settle(
    sealed(110, 500),
    settle_tx(
      Failed,
      reveal_deadline + 1,
      [tagged(addr(110), lot - pen(), 110), plain(addr(1), pen())],
      token(-1),
    ),
  )
}

test settle_unrevealed_fails_without_burn() fail {
  do_settle(
    sealed(110, 500),
    settle_tx(Failed, reveal_deadline + 1, split_outs(), from_lovelace(0)),
  )
}

test settle_unrevealed_fails_for_revealed_bid() fail {
  let d = revealed(110, 500, 0)
  let tx = Transaction {
    ..settle_tx(Failed, reveal_deadline + 1, split_outs(), token(-1)),
    inputs: [bid_in(110, d)],
  }
  do_settle(d, tx)
}

// ------------------------------------------------------- follow-up round

test fund_fails_negative_cert_alongside_positive() fail {
  let d = revealed(110, 300, 0)
  let mint = token(-1)
    |> merge(from_asset(cip_policy, "step0", 2))
    |> merge(from_asset(cip_policy, "other", -1))
  let tx = fund_tx(
    d,
    lot - fund_fee(),
    fund_fee(),
    loan_start,
    mint,
    [coll_act(CountFunding)],
  )
  do_fund(d, tx)
}

test fund_fails_extra_cert_minted() fail {
  let d = revealed(110, 300, 0)
  let mint = fund_mint() |> merge(from_asset(cip_policy, "step0b", 1))
  let tx = fund_tx(
    d,
    lot - fund_fee(),
    fund_fee(),
    loan_start,
    mint,
    [coll_act(CountFunding)],
  )
  do_fund(d, tx)
}

test fund_ok_batch_two_bids() {
  let d1 = revealed(110, 300, 0)
  let d2 = revealed(111, 300, 1)
  let tx = Transaction {
    ..good_fund(d1),
    inputs: [bid_in(110, d1), bid_in(111, d2), collateral_in()],
    redeemers: [act(110, Fund), act(111, Fund), coll_act(CountFunding)],
    mint: token(-2)
      |> merge(from_asset(cip_policy, "step0a", 1))
      |> merge(from_asset(cip_policy, "step0b", 1)),
    outputs: [
      tagged(addr(1), lot - fund_fee(), 110),
      tagged(addr(200), fund_fee(), 110),
      tagged(addr(1), lot - fund_fee(), 111),
      tagged(addr(200), fund_fee(), 111),
    ],
  }
  call_spend(110, d1, Fund, tx) && call_spend(111, d2, Fund, tx)
}

test fund_batch_fails_second_bid_untagged_payout() fail {
  let d1 = revealed(110, 300, 0)
  let d2 = revealed(111, 300, 1)
  let tx = Transaction {
    ..good_fund(d1),
    inputs: [bid_in(110, d1), bid_in(111, d2), collateral_in()],
    redeemers: [act(110, Fund), act(111, Fund), coll_act(CountFunding)],
    mint: token(-2)
      |> merge(from_asset(cip_policy, "step0a", 1))
      |> merge(from_asset(cip_policy, "step0b", 1)),
    outputs: [
      tagged(addr(1), lot - fund_fee(), 110),
      tagged(addr(200), fund_fee(), 110),
    ],
  }
  call_spend(111, d2, Fund, tx)
}

test reveal_seq_ignores_other_loan_sealed_bid() {
  let other_id = #"99"
  let other = BidDatum { ..sealed(105, 500), loan_id: other_id }
  let other_in = Input {
    output_reference: outref(105),
    output: Output {
      address: script_addr(bid_hash),
      value: from_lovelace(lot + 2_000_000)
        |> merge(from_asset(bid_hash, other_id, 1)),
      datum: InlineDatum(other),
      reference_script: None,
    },
  }
  let base_tx = single(110, 500, 0)
  let tx = Transaction {
    ..base_tx,
    inputs: [other_in, ..base_tx.inputs],
    redeemers: [act(105, rev(105, 500)), ..base_tx.redeemers],
  }
  reveal_one(110, 500, tx)
}

test fund_ok_at_upper_eq_loan_start() {
  let d = revealed(110, 300, 0)
  do_fund(
    d,
    fund_tx(
      d,
      lot - fund_fee(),
      fund_fee(),
      loan_start,
      fund_mint(),
      [coll_act(CountFunding)],
    ),
  )
}

test refund_winner_fails_at_lower_eq_loan_start() fail {
  let d = revealed(110, 300, 0)
  do_refund(d, good_refund(d, settled(), loan_start))
}

test settle_unrevealed_failed_phase_pays_penalty() {
  do_settle(
    sealed(110, 500),
    settle_tx(Failed, reveal_deadline + 1, split_outs(), token(-1)),
  )
}

test settle_unrevealed_failed_phase_fails_without_penalty() fail {
  do_settle(
    sealed(110, 500),
    settle_tx(
      Failed,
      reveal_deadline + 1,
      [tagged(addr(110), lot, 110)],
      token(-1),
    ),
  )
}
