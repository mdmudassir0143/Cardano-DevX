//// Coupon policy (native mint) for Gilt's forked event-triggered bond
//// (spec/gilt.md §3.7, §4.11, §4.13).
////
//// A coupon's asset name is `take(loan_id, 16) ++ decimal_ascii(amount)`. The
//// policy is parameterized only by the manifest policy: the governed
//// certificate policy, the PLB and the loan state are all read at runtime.
////
//// Positive mints come in exactly two shapes, each bound to **the certificate
//// actually spent in this transaction** (the one certificate input at the PLB
//// under `m.cip_policy`); its datum's `loan_id` is the loan, and the coupon
//// name must carry that loan's tag:
////   * a scheduled coupon for step `k_out = k_in + 1 ≤ periods`, worth
////     exactly `Settled.coupon` (including the final step), admitted from
////     `loan_start + k_out * interval_ms` and, if the loan defaulted, only for
////     steps due at or before `defaulted_at`; or
////   * the graduation coupon, worth exactly `lot`, when the step-`periods`
////     certificate is burned with no continuation and the collateral is
////     `Released`, or `Locked { funded }` with the vault showing
////     `paid ≥ due(periods)` on `funded` lots (never `Defaulted`).
//// One coupon (one certificate) per transaction. Burns are always admitted:
//// the vault ties every payout to the burned, loan-tagged value.

// Forked for Gilt from input-output-hk/contracts-library-aiken v0.2.0,
// lib/contracts_library/event_triggered/coupon.ak.
// Copyright 2026 Input Output (Hong Kong) Ltd. Apache License, Version 2.0
// (http://www.apache.org/licenses/LICENSE-2.0). Every change from upstream is
// marked with a `// gilt:` comment.

use aiken/collection/dict
use aiken/collection/list
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId, tokens}
use cardano/transaction.{Transaction}
use contracts_library/event_triggered/schedule
use gilt/bond/certificate
use gilt/manifest.{read_collateral, read_loan, read_manifest, read_vault}
use gilt/math.{decode_coupon, due}
use gilt/time
use gilt/types.{
  AuctionDatum, Defaulted, GiltCertificateDatum as CertificateDatum,
  GiltManifest, Locked, Released, Settled,
}

/// Admit this transaction's mints and burns under `own_policy`: at most one
/// positive coupon unit (scheduled or graduation), any number of burns.
///
/// > [!CAUTION]
/// > Burns are admitted unconditionally. The claimant is not authorized here:
/// > the governed certificate policy's issuance logic (`Advance` / `Retire`)
/// > checks the holder or issuer, and this policy requires that policy's
/// > exact step burn/mint.
pub fn validate(
  self: Transaction,
  own_policy: PolicyId,
  manifest_policy: PolicyId,
) -> Bool {
  let entries = dict.to_pairs(tokens(self.mint, own_policy))
  let positives = list.filter(entries, fn(entry) { entry.2nd > 0 })
  when positives is {
    [] -> !list.is_empty(entries)
    [Pair(name, 1)] ->
      validate_positive(self, name, own_policy, manifest_policy)
    _ -> False
  }
}

fn validate_positive(
  self: Transaction,
  name: AssetName,
  own_policy: PolicyId,
  manifest_policy: PolicyId,
) -> Bool {
  // gilt: everything is read from the manifest instead of baked params.
  let m = read_manifest(self, manifest_policy)
  // gilt: only certificates held at the PLB count as the spent certificate.
  let certs_in = list.filter(
    certificate.cert_inputs(self.inputs, m.cip_policy),
    fn(c) {
      let (input, _, _) = c
      input.output.address.payment_credential == Script(m.plb)
    },
  )
  let certs_out = certificate.cert_outputs(self.outputs, m.cip_policy)
  when certs_in is {
    [(_, k_in, d)] ->
      // gilt: the coupon name must carry the spent certificate's loan tag.
      when decode_coupon(d.loan_id, name) is {
        Some(amount) -> and {
            own_policy == m.coupon_policy,
            d.cnt_policy == own_policy,
            when certs_out is {
              [] -> graduation(self, m, amount, k_in, d)
              [(_, k_out, _)] -> scheduled(self, m, amount, k_in, k_out, d)
              _ -> False
            },
          }
        None -> False
      }
    _ -> False
  }
}

/// The graduation coupon (spec/gilt.md §4.13): the step-`periods` certificate
/// is burned with no continuation; the coupon is worth exactly `lot`; the
/// collateral is `Released`, or `Locked { funded }` with the vault showing
/// `paid ≥ due(periods)` on `funded` lots; never `Defaulted`.
fn graduation(
  self: Transaction,
  m: GiltManifest,
  amount: Int,
  k: Int,
  d: CertificateDatum,
) -> Bool {
  let AuctionDatum { terms, phase, .. } = read_loan(self, m, d.loan_id)
  expect Settled { coupon, .. } = phase
  let collateral = read_collateral(self, m, d.loan_id)
  and {
    k == terms.periods,
    // gilt: the principal is paid only here, never in a step coupon.
    amount == terms.lot,
    dict.to_pairs(tokens(self.mint, m.cip_policy)) == [
      Pair(schedule.step_name(k), -1),
    ],
    // gilt: graduation is gated on full repayment, not on time alone. `due`
    // counts the `funded` lots (unfunded winners were refunded). `Released`
    // already proved `paid ≥ due(periods)`; `Defaulted` freezes graduation.
    when collateral.phase is {
      Locked { funded } -> {
        let vault = read_vault(self, m, d.loan_id)
        vault.paid >= due(
          terms.periods,
          terms.periods,
          funded,
          coupon,
          terms.lot,
        )
      }
      Released -> True
      Defaulted { .. } -> False
    },
  }
}

/// A scheduled coupon (spec/gilt.md §4.11): the certificate advances
/// `k_in -> k_out = k_in + 1 ≤ periods`, the coupon is worth exactly
/// `Settled.coupon`, the step is due, and it was due no later than a default.
fn scheduled(
  self: Transaction,
  m: GiltManifest,
  amount: Int,
  k_in: Int,
  k_out: Int,
  d: CertificateDatum,
) -> Bool {
  let AuctionDatum { terms, phase, .. } = read_loan(self, m, d.loan_id)
  expect Settled { coupon, loan_start, .. } = phase
  let collateral = read_collateral(self, m, d.loan_id)
  let due_at = loan_start + k_out * terms.interval_ms
  and {
    k_out == k_in + 1,
    k_out <= terms.periods,
    // gilt: amount comes from the Loan state, not from baked amounts.
    amount == coupon,
    time.lower(self.validity_range) >= due_at,
    dict.to_pairs(tokens(self.mint, m.cip_policy)) == [
      Pair(schedule.step_name(k_in), -1),
      Pair(schedule.step_name(k_out), 1),
    ],
    // gilt: after default only steps due at or before `defaulted_at` pay.
    when collateral.phase is {
      Defaulted { defaulted_at, .. } -> due_at <= defaulted_at
      _ -> True
    },
  }
}
