//// Payout accounting. Every payout released from script-held funds carries an
//// inline `PayoutTag` naming the input it pays for.

use aiken/collection/list
use cardano/address.{Address}
use cardano/assets.{lovelace_of}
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
