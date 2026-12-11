//// Bid multivalidator. Its hash is both the address credential of every Bid
//// UTxO and the policy of the bid token (name = `loan_id`). Parameterized only
//// by the manifest policy; everything else is read from the manifest.

use aiken/collection/dict
use aiken/collection/list
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{
  PolicyId, from_asset, lovelace_of, quantity_of, tokens, without_lovelace,
}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use contracts_library/authorization.{is_authorized}
use gilt/bids
use gilt/manifest.{read_loan, read_manifest, read_settings}
use gilt/math.{auction_name, collateral_name}
use gilt/payout
use gilt/time
use gilt/types.{
  AuctionDatum, BidAction, BidDatum, BidMint, Bidding, BurnBid, Cancelled,
  CollateralAction, CommitPreimage, CountFunding, Failed, Fund, GiltManifest,
  MintBid, RecordReveal, Refund, Reveal, Revealed, Revealing, Sealed,
  SettleUnrevealed, Settled, Terms,
}

/// Upper bound on the lovelace a Bid UTxO may hold above `lot`.
const min_ada_hint_max = 5_000_000

validator bid(manifest_policy: PolicyId) {
  mint(redeemer: BidMint, policy_id: PolicyId, self: Transaction) {
    let m = read_manifest(self, manifest_policy)
    expect m.bid == policy_id
    when redeemer is {
      MintBid -> mint_bids(self, m, policy_id)
      BurnBid -> burn_bids(self, policy_id)
    }
  }

  spend(
    datum: Option<BidDatum>,
    redeemer: BidAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(d) = datum
    let m = read_manifest(self, manifest_policy)
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    expect Script(h) = own.output.address.payment_credential
    expect m.bid == h
    expect quantity_of(own.output.value, h, d.loan_id) == 1
    when redeemer is {
      Reveal { rate_bps, salt } -> reveal(self, m, d, own, rate_bps, salt)
      Fund -> fund(self, m, d, own, h)
      Refund -> refund(self, m, d, own, h)
      SettleUnrevealed -> settle_unrevealed(self, m, d, own, h)
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ helpers

fn script_addr(h: ByteArray) -> Address {
  Address { payment_credential: Script(h), stake_credential: None }
}

fn bid_action_data(a: BidAction) -> Data {
  let x: Data = a
  x
}

fn auction_action_data(a: types.AuctionAction) -> Data {
  let x: Data = a
  x
}

fn collateral_action_data(a: CollateralAction) -> Data {
  let x: Data = a
  x
}

/// Number of inputs at the bid script holding this loan's bid token.
fn bid_inputs_of(self: Transaction, h: PolicyId, id: ByteArray) -> Int {
  list.count(
    self.inputs,
    fn(i) {
      i.output.address.payment_credential == Script(h) && quantity_of(
        i.output.value,
        h,
        id,
      ) == 1
    },
  )
}

/// Every bid input of this loan in the transaction has its token burned.
fn burned(self: Transaction, h: PolicyId, id: ByteArray) -> Bool {
  0 - quantity_of(self.mint, h, id) >= bid_inputs_of(self, h, id)
}

/// `to` receives at least `amount` lovelace, tagged with this bid's outref.
fn paid(self: Transaction, to: Address, own_ref: OutputReference) -> Int {
  payout.paid_tagged(self.outputs, to, own_ref)
}

/// Two payees at one address are one output stream: the tagged total there
/// must cover both amounts.
fn split_paid(
  self: Transaction,
  a: Address,
  amount_a: Int,
  b: Address,
  amount_b: Int,
  own_ref: OutputReference,
) -> Bool {
  if a == b {
    paid(self, a, own_ref) >= amount_a + amount_b
  } else {
    paid(self, a, own_ref) >= amount_a && paid(self, b, own_ref) >= amount_b
  }
}

// --------------------------------------------------------------------- Mint

fn bid_output_ok(o: Output, h: PolicyId, id: ByteArray, lot: Int) -> Bool {
  expect InlineDatum(raw) = o.datum
  expect bd: BidDatum = raw
  let ada = lovelace_of(o.value)
  let commitment_ok = when bd.state is {
    Sealed { commitment } -> bytearray.length(commitment) == 32
    Revealed { .. } -> False
  }
  o.address == script_addr(h) && o.reference_script == None && without_lovelace(
    o.value,
  ) == from_asset(h, id, 1) && ada >= lot && ada <= lot + min_ada_hint_max && bd.loan_id == id && commitment_ok
}

fn mint_bids(self: Transaction, m: GiltManifest, h: PolicyId) -> Bool {
  expect [Pair(id, n)] = dict.to_pairs(tokens(self.mint, h))
  expect n > 0
  let loan = read_loan(self, m, id)
  let s = read_settings(self, m)
  let t = loan.terms
  let outs = list.filter(
    self.outputs,
    fn(o) { quantity_of(o.value, h, id) > 0 },
  )
  loan.loan_id == id && loan.phase == Bidding && time.is_at_or_before(
    self.validity_range,
    t.commit_deadline,
  ) && !s.paused && list.length(outs) == n && list.all(
    outs,
    fn(o) { bid_output_ok(o, h, id, t.lot) },
  )
}

fn burn_bids(self: Transaction, h: PolicyId) -> Bool {
  let burns = dict.to_pairs(tokens(self.mint, h))
  expect [_, ..] = burns
  list.all(
    burns,
    fn(p) {
      let Pair(name, q) = p
      q < 0 && list.any(
        self.inputs,
        fn(i) {
          i.output.address.payment_credential == Script(h) && quantity_of(
            i.output.value,
            h,
            name,
          ) == 1
        },
      )
    },
  )
}

// ------------------------------------------------------------------- Reveal

fn auction_input(self: Transaction, m: GiltManifest, id: ByteArray) -> Input {
  expect Some(i) = list.find(
    self.inputs,
    fn(i) {
      i.output.address.payment_credential == Script(m.auction) && quantity_of(
        i.output.value,
        m.auction,
        auction_name(id),
      ) == 1
    },
  )
  i
}

/// Replay `math.record` over the Sealed bids in canonical order and return the
/// sequence number assigned to `own_ref`.
fn seq_of(
  self: Transaction,
  sorted: List<Input>,
  histogram: Pairs<Int, Int>,
  own_ref: OutputReference,
) -> Int {
  when sorted is {
    [] -> fail
    [i, ..rest] -> {
      let (next, s) = math.record(histogram, bids.revealed_rate(self, i))
      if i.output_reference == own_ref {
        s
      } else {
        seq_of(self, rest, next, own_ref)
      }
    }
  }
}

fn reveal(
  self: Transaction,
  m: GiltManifest,
  d: BidDatum,
  own: Input,
  rate: Int,
  salt: ByteArray,
) -> Bool {
  expect Sealed { commitment } = d.state
  let auction_in = auction_input(self, m, d.loan_id)
  expect
    bids.redeemer_of(self, auction_in.output_reference) == Some(
      auction_action_data(RecordReveal),
    )
  expect InlineDatum(raw) = auction_in.output.datum
  expect a: AuctionDatum = raw
  expect a.loan_id == d.loan_id
  let before = when a.phase is {
    Bidding -> []
    Revealing { histogram } -> histogram
    _ -> fail
  }
  let t = a.terms
  let preimage = CommitPreimage {
    loan_id: d.loan_id,
    rate_bps: rate,
    salt,
    owner: d.owner,
  }
  let seq = seq_of(
    self,
    bids.sealed_sorted(self, m, d.loan_id),
    before,
    own.output_reference,
  )
  let next = BidDatum { ..d, state: Revealed { rate_bps: rate, seq } }
  let next_data: Data = next
  bytearray.length(salt) == 32 && math.commitment(preimage) == commitment && is_authorized(
    d.owner,
    self.extra_signatories,
    self.withdrawals,
  ) && rate >= 0 && rate <= t.max_rate_bps && rate % t.tick_bps == 0 && list.any(
    self.outputs,
    fn(o) {
      o.address == own.output.address && o.datum == InlineDatum(next_data) && o.value == own.output.value && o.reference_script == None
    },
  )
}

// --------------------------------------------------------------------- Fund

fn clearing_of(phase: types.Phase) -> math.Clearing {
  expect Settled { rate_bps, accepted, take_at_rate, .. } = phase
  math.Clear { rate_bps, accepted, take_at_rate }
}

fn fund(
  self: Transaction,
  m: GiltManifest,
  d: BidDatum,
  own: Input,
  h: PolicyId,
) -> Bool {
  let loan = read_loan(self, m, d.loan_id)
  expect Settled { loan_start, .. } = loan.phase
  expect Revealed { rate_bps, seq } = d.state
  let t = loan.terms
  let f = math.fee(t.lot, t.fee_bps)
  let funders = list.count(
    self.inputs,
    fn(i) {
      i.output.address.payment_credential == Script(h) && quantity_of(
        i.output.value,
        h,
        d.loan_id,
      ) == 1 && bids.redeemer_of(self, i.output_reference) == Some(
        bid_action_data(Fund),
      )
    },
  )
  let certs = dict.values(tokens(self.mint, m.cip_policy))
  math.wins(rate_bps, seq, clearing_of(loan.phase)) && time.is_at_or_before(
    self.validity_range,
    loan_start,
  ) && split_paid(
    self,
    t.payout,
    t.lot - f,
    t.fee_address,
    f,
    own.output_reference,
  ) && burned(self, h, d.loan_id) && list.all(certs, fn(q) { q > 0 }) && list.foldl(
    certs,
    0,
    fn(q, acc) { q + acc },
  ) == funders && counts_funding(self, m, d.loan_id)
}

fn counts_funding(self: Transaction, m: GiltManifest, id: ByteArray) -> Bool {
  list.any(
    self.inputs,
    fn(i) {
      i.output.address.payment_credential == Script(m.collateral) && quantity_of(
        i.output.value,
        m.auction,
        collateral_name(id),
      ) == 1 && bids.redeemer_of(self, i.output_reference) == Some(
        collateral_action_data(CountFunding),
      )
    },
  )
}

// ------------------------------------------------------------------- Refund

fn refund(
  self: Transaction,
  m: GiltManifest,
  d: BidDatum,
  own: Input,
  h: PolicyId,
) -> Bool {
  let loan = read_loan(self, m, d.loan_id)
  let t = loan.terms
  let allowed = when loan.phase is {
    Cancelled -> True
    // A Sealed bid after the reveal deadline pays the penalty (G5).
    Failed ->
      when d.state is {
        Revealed { .. } -> True
        Sealed { .. } -> False
      }
    Settled { loan_start, .. } ->
      when d.state is {
        Revealed { rate_bps, seq } ->
          !math.wins(rate_bps, seq, clearing_of(loan.phase)) || time.is_after(
            self.validity_range,
            loan_start,
          )
        Sealed { .. } -> False
      }
    _ -> False
  }
  allowed && paid(self, d.refund, own.output_reference) >= t.lot && burned(
    self,
    h,
    d.loan_id,
  )
}

// --------------------------------------------------------- SettleUnrevealed

fn settle_unrevealed(
  self: Transaction,
  m: GiltManifest,
  d: BidDatum,
  own: Input,
  h: PolicyId,
) -> Bool {
  expect Sealed { .. } = d.state
  let loan = read_loan(self, m, d.loan_id)
  let t: Terms = loan.terms
  let pen = math.penalty(t.lot, t.penalty_bps)
  let payment_ok = when loan.phase is {
    Cancelled -> paid(self, d.refund, own.output_reference) >= t.lot
    _ ->
      split_paid(
        self,
        d.refund,
        t.lot - pen,
        t.payout,
        pen,
        own.output_reference,
      )
  }
  time.is_after(self.validity_range, t.reveal_deadline) && payment_ok && burned(
    self,
    h,
    d.loan_id,
  )
}
