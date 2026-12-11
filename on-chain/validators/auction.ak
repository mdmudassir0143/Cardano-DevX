//// Auction multivalidator. Its hash is both the address credential of the
//// Auction/Loan-state UTxO and the policy of the auction, vault and collateral
//// NFTs. Parameterized only by the manifest policy; everything else is read
//// from the manifest reference input.

use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/primitive/bytearray
use aiken/primitive/int
use cardano/address.{Address, Script}
use cardano/assets.{
  Assets, PolicyId, from_asset, lovelace_of, merge, quantity_of, tokens,
  without_lovelace,
}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Spend, Transaction,
}
use contracts_library/authorization.{is_authorized}
use gilt/manifest.{read_manifest, read_settings}
use gilt/math.{auction_name, collateral_name, vault_name}
use gilt/payout
use gilt/time
use gilt/types.{
  AuctionAction, AuctionDatum, BidAction, BidDatum, Bidding, CancelAuction,
  Cancelled, Close, CollateralDatum, CreateAuction, Failed, GiltManifest,
  GiltParams, GiltVaultAction, GiltVaultDatum, Locked, RecordReveal, Reveal,
  Revealing, Sealed, Settled, SweepLeftover, Terms,
}

validator auction(manifest_policy: PolicyId) {
  mint(redeemer: AuctionAction, policy_id: PolicyId, self: Transaction) {
    let m = read_manifest(self, manifest_policy)
    expect m.auction == policy_id
    when redeemer is {
      CreateAuction { seed } -> create(self, m, policy_id, seed)
      _ -> mint_or_burn(self, m, policy_id)
    }
  }

  spend(
    datum: Option<AuctionDatum>,
    redeemer: AuctionAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(d) = datum
    let m = read_manifest(self, manifest_policy)
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    expect Script(h) = own.output.address.payment_credential
    expect m.auction == h
    expect quantity_of(own.output.value, h, auction_name(d.loan_id)) == 1
    when redeemer is {
      CancelAuction -> cancel(self, d, own, own_ref)
      RecordReveal -> record_reveal(self, m, d, own)
      Close -> close(self, m, d, own, own_ref)
      CreateAuction { .. } -> fail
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

fn redeemer_of(self: Transaction, ref: OutputReference) -> Option<Data> {
  pairs.get_first(self.redeemers, Spend(ref))
}

fn auction_data(d: AuctionDatum) -> Data {
  let x: Data = d
  x
}

fn vault_data(d: GiltVaultDatum) -> Data {
  let x: Data = d
  x
}

fn collateral_data(d: CollateralDatum) -> Data {
  let x: Data = d
  x
}

fn auction_action_data(a: AuctionAction) -> Data {
  let x: Data = a
  x
}

fn vault_action_data(a: GiltVaultAction) -> Data {
  let x: Data = a
  x
}

fn nft_of(h: PolicyId, d: AuctionDatum) -> Assets {
  from_asset(h, auction_name(d.loan_id), 1)
}

fn is_inline(o: Output, expected: Data) -> Bool {
  o.datum == InlineDatum(expected)
}

/// Output carries exactly `assets` besides lovelace, no reference script.
fn exact_assets(o: Output, assets: Assets) -> Bool {
  without_lovelace(o.value) == without_lovelace(assets) && o.reference_script == None
}

/// The single auction continuation: same address, NFT retained, datum exactly
/// `next`, lovelace unchanged, `extra` assets besides the NFT (none for loan
/// state outside the Bidding/Revealing phases).
fn continuation_ok(
  self: Transaction,
  own: Input,
  h: PolicyId,
  next: AuctionDatum,
  extra: Assets,
) -> Bool {
  let outs = list.filter(
    self.outputs,
    fn(o) {
      o.address == own.output.address && quantity_of(
        o.value,
        h,
        auction_name(next.loan_id),
      ) == 1
    },
  )
  expect [cont] = outs
  is_inline(cont, auction_data(next)) && exact_assets(
    cont,
    merge(nft_of(h, next), extra),
  ) && lovelace_of(cont.value) == lovelace_of(own.output.value)
}

fn collateral_assets(t: Terms) -> Assets {
  let (p, n, q) = t.collateral
  from_asset(p, n, q)
}

fn collateral_paid(
  self: Transaction,
  t: Terms,
  own_ref: OutputReference,
) -> Bool {
  let (p, n, q) = t.collateral
  payout.asset_paid_tagged(self.outputs, t.payout, own_ref, p, n) >= q
}

fn spend_input_matches(self: Transaction, i: Input, expected: Data) -> Bool {
  redeemer_of(self, i.output_reference) == Some(expected)
}

// ------------------------------------------------------------------- Create

fn terms_ok(
  self: Transaction,
  h: PolicyId,
  t: Terms,
  s: GiltParams,
  upper: Int,
) -> Bool {
  let (cp, _, cq) = t.collateral
  let attested = if s.require_attestation {
    expect Some((ap, an)) = t.attestation
    list.any(self.inputs, fn(i) { quantity_of(i.output.value, ap, an) >= 1 })
  } else {
    True
  }
  t.lot > 0 && cq > 0 && cp != assets.ada_policy_id && cp != h && t.min_fill_lots >= 1 && t.target_lots >= t.min_fill_lots && t.periods >= 1 && t.interval_ms > 0 && s.tick_bps > 0 && t.tick_bps == s.tick_bps && t.max_rate_bps >= 0 && t.max_rate_bps % t.tick_bps == 0 && t.max_rate_bps / t.tick_bps <= s.max_ticks && t.commit_deadline >= upper + s.min_commit_ms && t.reveal_deadline >= t.commit_deadline + s.min_reveal_ms && t.funding_window_ms >= s.min_funding_ms && t.grace_ms >= s.min_grace_ms && t.fee_bps == s.fee_bps && t.fee_address == s.fee_address && t.penalty_bps == s.penalty_bps && t.sweep_delay_ms == s.sweep_delay_ms && !s.paused && attested
}

fn create(
  self: Transaction,
  m: GiltManifest,
  h: PolicyId,
  seed: OutputReference,
) -> Bool {
  let s = read_settings(self, m)
  let id = math.loan_id(seed)
  expect Some(_) = list.find(self.inputs, fn(i) { i.output_reference == seed })
  let only_nft = dict.to_pairs(tokens(self.mint, h)) == [
    Pair(auction_name(id), 1),
  ]
  expect [out] = list.filter(
    self.outputs,
    fn(o) {
      o.address == script_addr(h) && quantity_of(o.value, h, auction_name(id)) == 1
    },
  )
  expect InlineDatum(raw) = out.datum
  expect d: AuctionDatum = raw
  only_nft && d.loan_id == id && d.phase == Bidding && exact_assets(
    out,
    merge(from_asset(h, auction_name(id), 1), collateral_assets(d.terms)),
  ) && lovelace_of(out.value) > 0 && terms_ok(
    self,
    h,
    d.terms,
    s,
    time.upper(self.validity_range),
  ) && is_authorized(d.terms.borrower, self.extra_signatories, self.withdrawals)
}

// ------------------------------------------------------------------- Cancel

fn cancel(
  self: Transaction,
  d: AuctionDatum,
  own: Input,
  own_ref: OutputReference,
) -> Bool {
  expect Script(h) = own.output.address.payment_credential
  let t = d.terms
  d.phase == Bidding && time.is_before(self.validity_range, t.commit_deadline) && is_authorized(
    t.borrower,
    self.extra_signatories,
    self.withdrawals,
  ) && continuation_ok(
    self,
    own,
    h,
    AuctionDatum { ..d, phase: Cancelled },
    assets.zero,
  ) && collateral_paid(self, t, own_ref)
}

// ------------------------------------------------------------- RecordReveal

fn outref_compare(a: OutputReference, b: OutputReference) -> Ordering {
  when bytearray.compare(a.transaction_id, b.transaction_id) is {
    Equal -> int.compare(a.output_index, b.output_index)
    other -> other
  }
}

fn is_sealed_bid_of(i: Input, m: GiltManifest, id: ByteArray) -> Bool {
  if i.output.address.payment_credential == Script(m.bid) {
    expect InlineDatum(raw) = i.output.datum
    expect bd: BidDatum = raw
    bd.loan_id == id && when bd.state is {
      Sealed { .. } -> True
      _ -> False
    }
  } else {
    False
  }
}

fn revealed_rate(self: Transaction, i: Input) -> Int {
  expect Some(raw) = redeemer_of(self, i.output_reference)
  expect action: BidAction = raw
  expect Reveal { rate_bps, .. } = action
  rate_bps
}

fn record_reveal(
  self: Transaction,
  m: GiltManifest,
  d: AuctionDatum,
  own: Input,
) -> Bool {
  expect Script(h) = own.output.address.payment_credential
  let t = d.terms
  let before = when d.phase is {
    Bidding -> []
    Revealing { histogram } -> histogram
    _ -> fail
  }
  let bids = list.filter(
    self.inputs,
    fn(i) { is_sealed_bid_of(i, m, d.loan_id) },
  )
  let sorted = list.sort(
    bids,
    fn(a, b) { outref_compare(a.output_reference, b.output_reference) },
  )
  expect [_, ..] = sorted
  let after = list.foldl(
    sorted,
    before,
    fn(i, hist) {
      let (next, _) = math.record(hist, revealed_rate(self, i))
      next
    },
  )
  time.is_after(self.validity_range, t.commit_deadline) && time.is_at_or_before(
    self.validity_range,
    t.reveal_deadline,
  ) && continuation_ok(
    self,
    own,
    h,
    AuctionDatum { ..d, phase: Revealing { histogram: after } },
    without_lovelace(own.output.value) |> assets_minus_nft(h, d),
  )
}

/// The collateral held by the Auction input, i.e. its value minus lovelace
/// and the NFT, which a non-terminal continuation must keep unchanged.
fn assets_minus_nft(v: Assets, h: PolicyId, d: AuctionDatum) -> Assets {
  assets.difference(v, nft_of(h, d))
}

// -------------------------------------------------------------------- Close

fn close(
  self: Transaction,
  m: GiltManifest,
  d: AuctionDatum,
  own: Input,
  own_ref: OutputReference,
) -> Bool {
  expect Script(h) = own.output.address.payment_credential
  let t = d.terms
  let hist = when d.phase is {
    Bidding -> []
    Revealing { histogram } -> histogram
    _ -> fail
  }
  expect time.is_after(self.validity_range, t.reveal_deadline)
  when math.clear(hist, t.target_lots, t.min_fill_lots) is {
    math.Fail ->
      dict.is_empty(tokens(self.mint, h)) && continuation_ok(
        self,
        own,
        h,
        AuctionDatum { ..d, phase: Failed },
        assets.zero,
      ) && collateral_paid(self, t, own_ref)
    math.Clear { rate_bps, accepted, take_at_rate } -> {
      let vname = vault_name(d.loan_id)
      let cname = collateral_name(d.loan_id)
      let next = AuctionDatum {
        ..d,
        phase: Settled {
          rate_bps,
          accepted,
          take_at_rate,
          coupon: math.coupon(t.lot, rate_bps, t.interval_ms),
          loan_start: t.reveal_deadline + t.funding_window_ms,
        },
      }
      let minted = tokens(self.mint, h)
      let mint_ok = dict.size(minted) == 2 && dict.get(minted, vname) == Some(1) && dict.get(
        minted,
        cname,
      ) == Some(1)
      let vault_outs = list.filter(
        self.outputs,
        fn(o) {
          o.address == script_addr(m.vault) && quantity_of(o.value, h, vname) == 1
        },
      )
      expect [vault] = vault_outs
      let coll_outs = list.filter(
        self.outputs,
        fn(o) {
          o.address == script_addr(m.collateral) && quantity_of(
            o.value,
            h,
            cname,
          ) == 1
        },
      )
      expect [coll] = coll_outs
      mint_ok && is_inline(
        vault,
        vault_data(GiltVaultDatum { loan_id: d.loan_id, paid: 0 }),
      ) && exact_assets(vault, from_asset(h, vname, 1)) && is_inline(
        coll,
        collateral_data(
          CollateralDatum { loan_id: d.loan_id, phase: Locked { funded: 0 } },
        ),
      ) && exact_assets(
        coll,
        merge(from_asset(h, cname, 1), collateral_assets(t)),
      ) && continuation_ok(self, own, h, next, assets.zero)
    }
  }
}

// ------------------------------------------------------- mint without Create

/// Admitted only (a) in a Close transaction, for exactly the vault and
/// collateral names, or (b) as -1 of a vault NFT whose vault is swept.
fn mint_or_burn(self: Transaction, m: GiltManifest, h: PolicyId) -> Bool {
  let close_action = auction_action_data(Close)
  let sweep = vault_action_data(SweepLeftover)
  when dict.to_pairs(tokens(self.mint, h)) is {
    [Pair(_, 1), Pair(_, 1)] -> {
      expect Some(input) = list.find(
        self.inputs,
        fn(i) {
          i.output.address.payment_credential == Script(h) && spend_input_matches(
            self,
            i,
            close_action,
          )
        },
      )
      expect InlineDatum(raw) = input.output.datum
      expect d: AuctionDatum = raw
      let minted = tokens(self.mint, h)
      dict.get(minted, vault_name(d.loan_id)) == Some(1) && dict.get(
        minted,
        collateral_name(d.loan_id),
      ) == Some(1)
    }
    [Pair(name, -1)] ->
      bytearray.take(name, 1) == #"76" && list.any(
        self.inputs,
        fn(i) {
          i.output.address.payment_credential == Script(m.vault) && quantity_of(
            i.output.value,
            h,
            name,
          ) == 1 && spend_input_matches(self, i, sweep)
        },
      )
    _ -> False
  }
}
