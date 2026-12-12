//// Repay-tracking vault for Gilt's forked event-triggered bond
//// (spec/gilt.md §3.5, §4.10, §4.12, §4.16).
////
//// The vault is the ADA UTxO the borrower repays into and coupon holders
//// redeem against. It is authenticated by the vault NFT (auction policy,
//// name `#"76" ++ loan_id`) and carries `GiltVaultDatum { loan_id, paid }`.
//// Three spend paths:
////   * `Repay`: anyone adds ADA; `paid` grows by exactly the ADA added and
////     never above `due(periods)`;
////   * `Redeem { payouts }`: burn-to-pay; the vault loses exactly the value
////     of the burned coupons carrying this loan's tag, paid out with
////     `PayoutTag { source: vault input }`;
////   * `SweepLeftover`: after every certificate of a defaulted loan has
////     recovered and `sweep_delay_ms` past maturity, everything goes to
////     `payout`, tagged, and the vault NFT is burned.
//// Continuations keep the address (including stake), NFT and datum shape,
//// carry nothing but the NFT and ADA, and no reference script.

// Forked for Gilt from input-output-hk/contracts-library-aiken v0.2.0,
// lib/contracts_library/event_triggered/vault.ak.
// Copyright 2026 Input Output (Hong Kong) Ltd. Apache License, Version 2.0
// (http://www.apache.org/licenses/LICENSE-2.0). Every change from upstream is
// marked with a `// gilt:` comment.

use aiken/collection/dict
use aiken/collection/list
use cardano/address.{Address}
use cardano/assets.{
  PolicyId, from_asset, lovelace_of, quantity_of, tokens, without_lovelace,
}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}
use contracts_library/event_triggered/types.{Payout} as lib_types
use gilt/manifest.{read_collateral, read_loan, read_manifest}
use gilt/math.{decode_coupon, due, vault_name}
use gilt/payout.{paid_tagged}
use gilt/time
use gilt/types.{
  AuctionDatum, Defaulted, GiltManifest, GiltVaultAction, GiltVaultDatum, Redeem,
  Repay, Settled, SweepLeftover,
}

/// Admit a spend of the vault UTxO at `own_ref`.
///
/// > [!WARNING]
/// > **Fails the transaction** unless the spent input carries this loan's
/// > vault NFT: a UTxO at the vault address without it is not a vault.
pub fn validate(
  redeemer: GiltVaultAction,
  datum: Option<GiltVaultDatum>,
  own_ref: OutputReference,
  self: Transaction,
  manifest_policy: PolicyId,
) -> Bool {
  expect Some(d) = datum
  let m = read_manifest(self, manifest_policy)
  let vname = vault_name(d.loan_id)
  expect Some(own) = list.find(
    self.inputs,
    fn(i: Input) { i.output_reference == own_ref },
  )
  expect quantity_of(own.output.value, m.auction, vname) == 1
  when redeemer is {
    Repay -> repay(self, m, d, own.output)
    Redeem { payouts } -> redeem(self, m, d, own, payouts)
    SweepLeftover -> sweep(self, m, d, own)
  }
}

/// The single output carrying this loan's vault NFT, which must keep the
/// input's address, hold only the NFT plus ADA and carry no reference script.
fn continuation(
  self: Transaction,
  m: GiltManifest,
  d: GiltVaultDatum,
  input: Output,
) -> Output {
  let vname = vault_name(d.loan_id)
  expect [out] = list.filter(
    self.outputs,
    fn(o) { quantity_of(o.value, m.auction, vname) == 1 },
  )
  expect and {
      out.address == input.address,
      out.reference_script == None,
      without_lovelace(out.value) == from_asset(m.auction, vname, 1),
    }
  out
}

fn delta(input: Output, output: Output) -> Int {
  lovelace_of(output.value) - lovelace_of(input.value)
}

// gilt: Repay replaces VaultDeposit / VaultTopUp and counts `paid`.
/// Repay (§4.10): `paid' = paid + gain`, `gain > 0`, `paid' ≤ due(periods)`.
fn repay(
  self: Transaction,
  m: GiltManifest,
  d: GiltVaultDatum,
  input: Output,
) -> Bool {
  let out = continuation(self, m, d, input)
  let gain = delta(input, out)
  let paid = d.paid + gain
  let AuctionDatum { terms, phase, .. } = read_loan(self, m, d.loan_id)
  expect Settled { accepted, coupon, .. } = phase
  let next: Data = GiltVaultDatum { loan_id: d.loan_id, paid }
  and {
    gain > 0,
    out.datum == InlineDatum(next),
    paid <= due(terms.periods, terms.periods, accepted, coupon, terms.lot),
  }
}

/// Redeem (§4.12): the vault loses exactly the value of the burned coupons
/// carrying this loan's tag; the payouts total that value and each is paid,
/// tagged with the vault input's outref.
fn redeem(
  self: Transaction,
  m: GiltManifest,
  d: GiltVaultDatum,
  own: Input,
  payouts: List<Payout>,
) -> Bool {
  let out = continuation(self, m, d, own.output)
  let burned = burned_value(self, m, d.loan_id)
  and {
    // Foreign-tagged burns count zero, so a foreign-only burn fails here.
    burned > 0,
    out.datum == own.output.datum,
    delta(own.output, out) == 0 - burned,
    list.all(payouts, fn(p: Payout) { p.amount > 0 }),
    payouts_total(payouts) == burned,
    // gilt: payouts are tagged with the vault input (double-satisfaction
    // guard) and aggregated per address.
    list.all(
      payouts,
      fn(p: Payout) {
        paid_tagged(self.outputs, p.address, own.output_reference) >= payouts_to(
          payouts,
          p.address,
        )
      },
    ),
  }
}

/// Σ `decode_coupon(loan_id, name) × burned` over burned names under
/// `m.coupon_policy`; names of another loan contribute nothing.
fn burned_value(self: Transaction, m: GiltManifest, loan_id: ByteArray) -> Int {
  dict.foldl(
    tokens(self.mint, m.coupon_policy),
    0,
    fn(name, q, acc) {
      if q < 0 {
        when decode_coupon(loan_id, name) is {
          Some(amount) -> acc - q * amount
          None -> acc
        }
      } else {
        acc
      }
    },
  )
}

fn payouts_total(payouts: List<Payout>) -> Int {
  list.foldl(payouts, 0, fn(p: Payout, total) { total + p.amount })
}

fn payouts_to(payouts: List<Payout>, address: Address) -> Int {
  list.foldl(
    payouts,
    0,
    fn(p: Payout, total) {
      if p.address == address {
        total + p.amount
      } else {
        total
      }
    },
  )
}

// gilt: SweepLeftover is new.
/// SweepLeftover (§4.16): Collateral `Defaulted { live: 0 }` only, strictly
/// after `loan_start + periods * interval_ms + sweep_delay_ms`; the vault NFT
/// is burned and the whole balance goes to `payout`, tagged.
fn sweep(
  self: Transaction,
  m: GiltManifest,
  d: GiltVaultDatum,
  own: Input,
) -> Bool {
  let AuctionDatum { terms, phase, .. } = read_loan(self, m, d.loan_id)
  expect Settled { loan_start, .. } = phase
  let collateral = read_collateral(self, m, d.loan_id)
  and {
    when collateral.phase is {
      Defaulted { live: 0, .. } -> True
      _ -> False
    },
    time.is_after(
      self.validity_range,
      loan_start + terms.periods * terms.interval_ms + terms.sweep_delay_ms,
    ),
    quantity_of(self.mint, m.auction, vault_name(d.loan_id)) == -1,
    paid_tagged(self.outputs, terms.payout, own.output_reference) >= lovelace_of(
      own.output.value,
    ),
  }
}
