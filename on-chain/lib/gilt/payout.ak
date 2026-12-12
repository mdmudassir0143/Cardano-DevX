//// Payout accounting. Every payout released from script-held funds carries an
//// inline `PayoutTag` naming the input it pays for.

use aiken/collection/list
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId, lovelace_of, quantity_of}
use cardano/transaction.{InlineDatum, Output, OutputReference}
use gilt/types.{PayoutTag}

/// Lovelace in outputs to `to` whose inline datum is `PayoutTag { source }`.
pub fn paid_tagged(
  outputs: List<Output>,
  to: Address,
  source: OutputReference,
) -> Int {
  let tag: Data = PayoutTag { source }
  list.foldl(
    outputs,
    0,
    fn(o, acc) {
      if o.address == to && o.datum == InlineDatum(tag) {
        acc + lovelace_of(o.value)
      } else {
        acc
      }
    },
  )
}

/// Quantity of `(policy, name)` in outputs to `to` carrying the inline datum
/// `PayoutTag { source }`.
pub fn asset_paid_tagged(
  outputs: List<Output>,
  to: Address,
  source: OutputReference,
  policy: PolicyId,
  name: AssetName,
) -> Int {
  let tag: Data = PayoutTag { source }
  list.foldl(
    outputs,
    0,
    fn(o, acc) {
      if o.address == to && o.datum == InlineDatum(tag) {
        acc + quantity_of(o.value, policy, name)
      } else {
        acc
      }
    },
  )
}

/// Quantity of `(policy, name)` in outputs carrying the inline datum
/// `PayoutTag { source }`, at any address. Use only where the payee is
/// whoever authorizes the transaction (e.g. a certificate holder whose burn
/// requires their signature): the tag still stops one output from paying two
/// inputs.
pub fn asset_tagged(
  outputs: List<Output>,
  source: OutputReference,
  policy: PolicyId,
  name: AssetName,
) -> Int {
  let tag: Data = PayoutTag { source }
  list.foldl(
    outputs,
    0,
    fn(o, acc) {
      if o.datum == InlineDatum(tag) {
        acc + quantity_of(o.value, policy, name)
      } else {
        acc
      }
    },
  )
}
