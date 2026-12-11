//// Collateral escrow (spec/gilt.md §3.6, §4.7, §4.14, §4.15, §4.16).
////
//// One UTxO per loan at this script, authenticated by the collateral NFT
//// (auction policy, name `#"63" ++ loan_id`), created by the auction's Close
//// with `Locked { funded: 0 }` and holding the full collateral asset. Four
//// spend paths:
////   * `CountFunding`: `funded` grows by the number of this loan's bids spent
////     with `Fund` in the transaction;
////   * `Release`: the borrower takes the collateral back once the vault shows
////     `paid ≥ due(periods)` (computed on `funded` lots);
////   * `TriggerDefault`: permissionless, once some step is past grace and
////     underpaid; freezes `live = funded` and `defaulted_at = lower_bound`;
////   * `Recover`: a holder burns one certificate of this loan and takes
////     `share(remaining, live)`; the last holder takes the remainder.
//// Every continuation keeps the address (including stake), the NFT, the
//// `loan_id`, an exact value and no reference script.
////
//// `due` is evaluated with the Collateral's `funded` count in place of
//// `accepted`: unfunded winners were refunded, so the borrower owes nothing
//// on them.

use aiken/collection/dict
use aiken/collection/list
use cardano/address.{Script}
use cardano/assets.{
  Assets, PolicyId, add, from_asset, from_lovelace, lovelace_of, quantity_of,
  tokens,
}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use contracts_library/authorization.{is_authorized}
use contracts_library/event_triggered/schedule
use gilt/bids.{redeemer_of}
use gilt/bond/certificate
use gilt/manifest.{read_loan, read_manifest, read_vault}
use gilt/math.{collateral_name, due, share}
use gilt/payout
use gilt/time
use gilt/types.{
  AuctionDatum, CollateralAction, CollateralDatum, CollateralPhase, CountFunding,
  Defaulted, Fund, GiltManifest, Locked, Recover, Release, Released, Settled,
  TriggerDefault,
}

validator collateral(manifest_policy: PolicyId) {
  spend(
    datum: Option<CollateralDatum>,
    redeemer: CollateralAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(d) = datum
    let m = read_manifest(self, manifest_policy)
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    // Only the NFT-carrying UTxO at this script is escrow state; the NFT is
    // minted only by Close together with a well-formed datum.
    expect own.output.address.payment_credential == Script(m.collateral)
    expect
      quantity_of(own.output.value, m.auction, collateral_name(d.loan_id)) == 1
    when redeemer is {
      CountFunding -> count_funding(self, m, d, own)
      Release -> release(self, m, d, own)
      TriggerDefault -> trigger_default(self, m, d, own)
      Recover -> recover(self, m, d, own)
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ helpers

/// The single output carrying this loan's collateral NFT keeps the input's
/// address (including stake), carries `phase` for the same `loan_id`, holds
/// exactly `value` and no reference script.
fn continues(
  self: Transaction,
  m: GiltManifest,
  d: CollateralDatum,
  own: Input,
  phase: CollateralPhase,
  value: Assets,
) -> Bool {
  let next: Data = CollateralDatum { loan_id: d.loan_id, phase }
  expect [out] = list.filter(
    self.outputs,
    fn(o) { quantity_of(o.value, m.auction, collateral_name(d.loan_id)) > 0 },
  )
  and {
    out.address == own.output.address,
    out.datum == InlineDatum(next),
    out.value == value,
    out.reference_script == None,
  }
}

// ------------------------------------------------------------ CountFunding

/// §4.7: `Locked { funded }` -> `Locked { funded + n }`, where `n ≥ 1` is the
/// number of bid inputs at `m.bid` holding this loan's bid token and spent
/// with `Fund`. The bid validator checks each Fund (winner, payout, cert
/// mint); this counter only mirrors how many happened. Value unchanged.
fn count_funding(
  self: Transaction,
  m: GiltManifest,
  d: CollateralDatum,
  own: Input,
) -> Bool {
  expect Locked { funded } = d.phase
  let fund: Data = Fund
  let n = list.count(
    self.inputs,
    fn(i) {
      and {
        i.output.address.payment_credential == Script(m.bid),
        quantity_of(i.output.value, m.bid, d.loan_id) == 1,
        redeemer_of(self, i.output_reference) == Some(fund),
      }
    },
  )
  and {
    n >= 1,
    continues(self, m, d, own, Locked { funded: funded + n }, own.output.value),
  }
}

// ----------------------------------------------------------------- Release

/// §4.16: borrower authorized; vault `paid ≥ due(periods)` on `funded` lots;
/// phase `Locked`. The full collateral asset goes to `payout`, tagged; the
/// continuation is `Released` with the NFT and the input's lovelace only.
fn release(
  self: Transaction,
  m: GiltManifest,
  d: CollateralDatum,
  own: Input,
) -> Bool {
  expect Locked { funded } = d.phase
  let AuctionDatum { terms, phase, .. } = read_loan(self, m, d.loan_id)
  expect Settled { coupon, .. } = phase
  let vault = read_vault(self, m, d.loan_id)
  let (cp, cn, _) = terms.collateral
  let cname = collateral_name(d.loan_id)
  and {
    is_authorized(terms.borrower, self.extra_signatories, self.withdrawals),
    vault.paid >= due(terms.periods, terms.periods, funded, coupon, terms.lot),
    payout.asset_paid_tagged(
      self.outputs,
      terms.payout,
      own.output_reference,
      cp,
      cn,
    ) >= quantity_of(own.output.value, cp, cn),
    continues(
      self,
      m,
      d,
      own,
      Released,
      from_lovelace(lovelace_of(own.output.value))
        |> assets.merge(from_asset(m.auction, cname, 1)),
    ),
  }
}

// ---------------------------------------------------------- TriggerDefault

/// §4.14: phase `Locked { funded }`; some `k ≤ periods` has
/// `lower_bound ≥ loan_start + k * interval_ms + grace_ms` and the vault
/// shows `paid < due(k)` on `funded` lots. The continuation is
/// `Defaulted { live: funded, defaulted_at: lower_bound }` with an unchanged
/// value. The lower bound must be finite.
fn trigger_default(
  self: Transaction,
  m: GiltManifest,
  d: CollateralDatum,
  own: Input,
) -> Bool {
  expect Locked { funded } = d.phase
  let AuctionDatum { terms, phase, .. } = read_loan(self, m, d.loan_id)
  expect Settled { coupon, loan_start, .. } = phase
  let vault = read_vault(self, m, d.loan_id)
  let lower = time.lower(self.validity_range)
  let missed = fn(k) {
    vault.paid < due(k, terms.periods, funded, coupon, terms.lot)
  }
  and {
    overdue(
      1,
      terms.periods,
      lower - loan_start - terms.grace_ms,
      terms.interval_ms,
      missed,
    ),
    continues(
      self,
      m,
      d,
      own,
      Defaulted { live: funded, defaulted_at: lower },
      own.output.value,
    ),
  }
}

/// Is some step in `[k, periods]` past its deadline (`k * interval ≤
/// elapsed`) and `missed`? Deadlines grow with `k`, so the search stops at the
/// first step not yet due.
fn overdue(
  k: Int,
  periods: Int,
  elapsed: Int,
  interval: Int,
  missed: fn(Int) -> Bool,
) -> Bool {
  if k > periods || k * interval > elapsed {
    False
  } else if missed(k) {
    True
  } else {
    overdue(k + 1, periods, elapsed, interval, missed)
  }
}

// ----------------------------------------------------------------- Recover

/// §4.15: phase `Defaulted { live ≥ 1 }`; exactly one certificate input at
/// the PLB under `m.cip_policy`, of this loan; the governed mint is exactly
/// that step name at -1 (no Advance), and nothing is minted under
/// `m.coupon_policy`. Outputs tagged with this input's outref receive at least
/// `share(remaining, live)` of the collateral asset; the continuation keeps
/// `defaulted_at`, has `live - 1` and exactly that much less collateral.
///
/// The payee is not fixed: the certificate burn (`RecoverCert`) requires the
/// holder's authorization, so the holder controls every output of the
/// transaction. The tag still stops one output from paying two inputs.
fn recover(
  self: Transaction,
  m: GiltManifest,
  d: CollateralDatum,
  own: Input,
) -> Bool {
  expect Defaulted { live, defaulted_at } = d.phase
  expect live >= 1
  let AuctionDatum { terms, .. } = read_loan(self, m, d.loan_id)
  let (cp, cn, _) = terms.collateral
  let certs_in = list.filter(
    certificate.cert_inputs(self.inputs, m.cip_policy),
    fn(c) {
      let (input, _, _) = c
      input.output.address.payment_credential == Script(m.plb)
    },
  )
  expect [(_, k, cert)] = certs_in
  let remaining = quantity_of(own.output.value, cp, cn)
  let s = share(remaining, live)
  and {
    cert.loan_id == d.loan_id,
    // Exactly this certificate's burn under the governed policy: an Advance
    // (-1 step k, +1 step k+1) would keep a live certificate and recover
    // again.
    dict.to_pairs(tokens(self.mint, m.cip_policy)) == [
      Pair(schedule.step_name(k), -1),
    ],
    // No coupon is minted alongside a recovery (defence in depth; RecoverCert
    // refuses it too). Coupon burns stay allowed.
    list.all(dict.values(tokens(self.mint, m.coupon_policy)), fn(q) { q < 0 }),
    payout.asset_tagged(self.outputs, own.output_reference, cp, cn) >= s,
    continues(
      self,
      m,
      d,
      own,
      Defaulted { live: live - 1, defaulted_at },
      add(own.output.value, cp, cn, -s),
    ),
  }
}
